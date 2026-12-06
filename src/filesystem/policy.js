import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PolicyError, ValidationError, NotFoundError } from '../utils/errors.js';

/**
 * Política das ferramentas de arquivos:
 *  - só age dentro das pastas permitidas (fsRoots; padrão: a pasta do usuário);
 *  - o caminho real é conferido (links simbólicos, junções, nomes 8.3), então um link não leva para fora;
 *  - nunca escreve nas pastas do sistema (Windows, Program Files, ProgramData), mesmo que fsRoots as inclua;
 *  - pastas com credenciais (.ssh, perfis de navegador, cofres do Windows) ficam de fora, salvo allowSensitivePaths;
 *  - caminhos de rede (UNC), fluxos alternativos (a.txt:x) e nomes terminados em ponto/espaço são recusados;
 *  - a raiz permitida em si nunca é apagada, movida nem renomeada.
 */

const SENSITIVE_PARTS = [
  ['.ssh'], ['.gnupg'], ['.aws'], ['.azure'], ['.kube'], ['.docker'],
  ['appdata', 'roaming', 'microsoft', 'credentials'],
  ['appdata', 'local', 'microsoft', 'credentials'],
  ['appdata', 'roaming', 'microsoft', 'protect'],
  ['appdata', 'local', 'microsoft', 'vault'],
  ['appdata', 'local', 'google', 'chrome', 'user data'],
  ['appdata', 'local', 'microsoft', 'edge', 'user data'],
  ['appdata', 'local', 'bravesoftware'],
  ['appdata', 'roaming', 'mozilla', 'firefox', 'profiles'],
  ['appdata', 'roaming', 'opera software'],
];

const lower = (p) => p.toLowerCase();
const isUnc = (p) => p.startsWith('\\\\') || p.startsWith('//');
const hasControlChars = (s) => /[\u0000-\u001f\u007f]/.test(s);

function realPathLoose(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  }
}

/** Caminho real mesmo que o arquivo ainda não exista: resolve o ancestral existente mais próximo. */
export function realPathOfTarget(full) {
  const direct = realPathLoose(full);
  if (direct) return direct;
  const rest = [];
  let cur = full;
  for (;;) {
    const parent = path.dirname(cur);
    rest.unshift(path.basename(cur));
    if (parent === cur) return full;
    const r = realPathLoose(parent);
    if (r) return path.join(r, ...rest);
    cur = parent;
  }
}

export function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function allowedRoots(config, env = process.env) {
  const list = config.fsRoots?.length ? config.fsRoots : [env.USERPROFILE || os.homedir()];
  return list.filter(Boolean).map((r) => realPathLoose(path.resolve(r)) ?? path.resolve(r));
}

function systemRoots(env = process.env) {
  return [env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData]
    .filter(Boolean)
    .map((r) => realPathLoose(path.resolve(r)) ?? path.resolve(r));
}

export function sensitiveReason(full, roots) {
  // Compara a partir da raiz permitida que contém o caminho (ex.: C:\Users\voce\.ssh -> [".ssh"]).
  for (const root of roots) {
    if (!isInside(full, root)) continue;
    const parts = path.relative(root, full).split(/[\\/]+/).filter(Boolean).map(lower);
    for (const sens of SENSITIVE_PARTS) {
      for (let i = 0; i + sens.length <= parts.length; i++) {
        if (sens.every((s, j) => parts[i + j] === s)) return sens.join('\\');
      }
    }
  }
  return null;
}

/**
 * Valida e resolve um caminho para as ferramentas de arquivos.
 * @param {'read'|'write'|'delete'} access
 * @returns {string} caminho real, absoluto
 */
export function resolveFsPath(raw, config, { access = 'read', mustExist = false, label = 'path' } = {}, env = process.env) {
  if (typeof raw !== 'string' || !raw.trim()) throw new ValidationError(`Informe ${label}.`);
  const target = raw.trim();
  if (target.length > 1000 || hasControlChars(target)) throw new ValidationError(`${label} é longo demais ou contém caracteres de controle.`);
  if (isUnc(target)) throw new PolicyError('Caminhos de rede (UNC) não são aceitos.');
  if (!path.isAbsolute(target)) throw new ValidationError(`${label} deve ser um caminho absoluto (ex.: C:\\Users\\voce\\Documents\\a.txt).`);
  if (target.indexOf(':', 2) !== -1) throw new PolicyError('O caminho contém ":" fora da letra da unidade (fluxo alternativo de arquivo).');
  if (/[. ]$/.test(target.replace(/[\\/]+$/, '')) && !/(^|[\\/])\.\.?$/.test(target)) {
    throw new PolicyError('O caminho termina com ponto ou espaço, o que o Windows ignora e pode disfarçar o nome real.');
  }
  const full = realPathOfTarget(path.resolve(target));
  if (mustExist && !fs.existsSync(full)) throw new NotFoundError(`Não existe: ${full}`);

  const roots = allowedRoots(config, env);
  const root = roots.find((r) => isInside(full, r));
  if (!root) {
    throw new PolicyError(`${full} está fora das pastas permitidas.`, `Pastas permitidas: ${roots.join('; ')}. Para mudar, defina fsRoots no winctl.config.json ou WINCTL_FS_ROOTS (separadas por ";").`);
  }
  if (!config.allowSensitivePaths) {
    const why = sensitiveReason(full, roots);
    if (why) throw new PolicyError(`O caminho está em uma pasta de credenciais (${why}) e não é acessado por segurança.`, 'Para liberar, defina allowSensitivePaths=true (WINCTL_ALLOW_SENSITIVE_PATHS=1).');
  }
  if (access !== 'read') {
    const sys = systemRoots(env).find((r) => isInside(full, r));
    if (sys) throw new PolicyError(`Alterações em pastas do sistema não são permitidas: ${full}`);
    if (access === 'delete' && roots.some((r) => path.relative(r, full) === '')) {
      throw new PolicyError('A própria pasta raiz permitida não pode ser apagada, movida ou renomeada.');
    }
  }
  return full;
}

/** "*.txt", "relatorio-??.pdf", "**" -> RegExp sem diferenciar maiúsculas, aplicada ao nome do arquivo. */
export function globToRegExp(glob) {
  if (!glob) return null;
  if (glob.length > 200) throw new ValidationError('pattern excede 200 caracteres.');
  const src = glob
    .split('')
    .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${src}$`, 'i');
}
