// Registra (ou remove) o servidor winctl na configuração do Claude Desktop, de forma reversível.
//
//   node scripts/claude_desktop_config.mjs status
//   node scripts/claude_desktop_config.mjs install   [--dry-run]
//   node scripts/claude_desktop_config.mjs uninstall [--dry-run]
//   node scripts/claude_desktop_config.mjs restore   --yes        (volta ao backup mais recente)
//
// Opções: --config <arquivo> (usar outro claude_desktop_config.json) e --name <nome> (padrão: winctl).
//
// Regras: nunca altera outros servidores (o CursorTouch "windows-mcp" fica intacto), sempre faz backup antes,
// só grava JSON validado, grava UTF-8 sem BOM e confere depois da gravação que nada mais mudou.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cmd = args[0] ?? 'status';
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const NAME = opt('name') ?? 'winctl';
const DRY = flag('dry-run');

const die = (msg, code = 1) => {
  console.error(`ERRO: ${msg}`);
  process.exit(code);
};

/**
 * Onde o Claude Desktop guarda claude_desktop_config.json. Neste computador (Claude 18.x em MSIX) o app lê e reescreve a
 * configuração em %LOCALAPPDATA%\Claude-Data\<pacote>\ (confirmado pelo log mcp.log: só os servidores desse arquivo sobem).
 * Os caminhos antigos (AppData\Roaming e a pasta do pacote) continuam existindo, mas são resto de versões anteriores e o app não os lê.
 * A ordem da lista é a ordem de preferência.
 */
function candidates() {
  const list = [];
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const data = path.join(local, 'Claude-Data');
    try {
      for (const d of fs.readdirSync(data)) {
        const f = path.join(data, d, 'claude_desktop_config.json');
        if (fs.existsSync(f)) list.push({ kind: 'Claude-Data (o que o app lê hoje)', file: f });
      }
    } catch {
      /* sem pasta Claude-Data */
    }
    const pk = path.join(local, 'Packages');
    try {
      for (const d of fs.readdirSync(pk)) {
        if (/^Claude_/i.test(d)) list.push({ kind: 'MSIX (pacote, local antigo)', file: path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json') });
      }
    } catch {
      /* sem pasta Packages */
    }
  }
  if (process.env.APPDATA) list.push({ kind: 'AppData\\Roaming (local antigo)', file: path.join(process.env.APPDATA, 'Claude', 'claude_desktop_config.json') });
  return list;
}

function pickConfig() {
  const forced = opt('config');
  if (forced) return { kind: 'informado por --config', file: path.resolve(forced) };
  const found = candidates().find((c) => fs.existsSync(c.file));
  if (!found) die('Não encontrei claude_desktop_config.json. Abra o Claude Desktop uma vez, ou informe o caminho com --config.');
  return found;
}

function load(file) {
  const buf = fs.readFileSync(file);
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const text = buf.toString('utf8').replace(/^﻿/, '');
  let data;
  try {
    data = text.trim() === '' ? {} : JSON.parse(text);
  } catch (e) {
    die(`O arquivo ${file} não é um JSON válido (${e.message}). Nada foi alterado. Corrija ou restaure um backup antes de continuar.`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) die('A configuração precisa ser um objeto JSON.');
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
  return { data, text, hasBom, indent, trailingNewline: /\n$/.test(text) };
}

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/** Identifica o arquivo de configuração de origem, para que o restore de um arquivo nunca use backup de outro. */
function tagOf(file) {
  let real = path.resolve(file);
  try {
    real = fs.realpathSync.native(file);
  } catch {
    /* arquivo ainda não existe */
  }
  return crypto.createHash('sha1').update(real.toLowerCase()).digest('hex').slice(0, 8);
}

function keepDirOf(file) {
  const dir = path.join(ROOT, 'backups', tagOf(file));
  fs.mkdirSync(dir, { recursive: true });
  const note = path.join(dir, 'ORIGEM.txt');
  if (!fs.existsSync(note)) fs.writeFileSync(note, `Backups de: ${path.resolve(file)}\n`, 'utf8');
  return dir;
}

// kind 'backup' = estado ORIGINAL, sem o winctl (é o que o restore usa por padrão). kind 'prev' = cópia de segurança de qualquer outro estado.
function backup(file, kind = 'backup') {
  const keepDir = keepDirOf(file);
  for (let i = 0; i < 20; i++) {
    const name = `${path.basename(file)}.winctl-${kind}-${stamp()}${i ? `-${i}` : ''}`;
    const beside = path.join(path.dirname(file), name);
    const kept = path.join(keepDir, name);
    if (fs.existsSync(beside) || fs.existsSync(kept)) continue; // mesmo instante: tenta outro nome
    fs.copyFileSync(file, beside, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(file, kept, fs.constants.COPYFILE_EXCL);
    return { beside, kept };
  }
  die('Não consegui escolher um nome único para o backup.');
}

function listBackups(file, kinds = ['backup']) {
  const prefixes = kinds.map((k) => `${path.basename(file)}.winctl-${k}-`);
  const dirs = [path.dirname(file), path.join(ROOT, 'backups', tagOf(file))];
  const out = [];
  for (const d of dirs) {
    try {
      for (const n of fs.readdirSync(d)) if (prefixes.some((p) => n.startsWith(p))) out.push({ name: n, file: path.join(d, n), mtime: fs.statSync(path.join(d, n)).mtimeMs });
    } catch {
      /* pasta ausente */
    }
  }
  return out.sort((a, b) => b.name.localeCompare(a.name) || b.mtime - a.mtime);
}

function write(file, data, meta) {
  const body = JSON.stringify(data, null, meta.indent) + (meta.trailingNewline ? '\n' : '');
  const tmp = `${file}.winctl-tmp`;
  fs.writeFileSync(tmp, body, 'utf8'); // UTF-8 sem BOM
  JSON.parse(fs.readFileSync(tmp, 'utf8')); // valida antes de substituir
  fs.renameSync(tmp, file);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function describeServers(data) {
  const s = data.mcpServers ?? {};
  const names = Object.keys(s);
  if (!names.length) return ['  (nenhum servidor MCP configurado)'];
  return names.map((n) => {
    const v = s[n] ?? {};
    const envKeys = v.env ? Object.keys(v.env).join(',') : '';
    return `  ${n}: command=${v.command ?? '?'} | ${Array.isArray(v.args) ? v.args.length : 0} argumento(s)${envKeys ? ` | env: ${envKeys}` : ''}`;
  });
}

function entry() {
  const entryFile = path.join(ROOT, 'src', 'index.js');
  if (!fs.existsSync(entryFile)) die(`Não achei ${entryFile}.`);
  // Sem node_modules o servidor fecha logo após o initialize e o Claude Desktop só mostra "Server disconnected".
  if (!fs.existsSync(path.join(ROOT, 'node_modules', '@modelcontextprotocol', 'server', 'package.json'))) {
    die(`As dependências não estão instaladas. Rode "npm ci" em ${ROOT} e depois repita o install.`);
  }
  return { command: process.execPath, args: [entryFile] };
}

const target = pickConfig();
console.log(`Arquivo de configuração: ${target.file}\nTipo: ${target.kind}`);
if (!fs.existsSync(target.file) && cmd !== 'install') die('O arquivo não existe.');

if (cmd === 'status') {
  const cfg = load(target.file);
  console.log('Servidores MCP configurados:');
  console.log(describeServers(cfg.data).join('\n'));
  console.log(`BOM no arquivo: ${cfg.hasBom ? 'sim' : 'não'}`);
  console.log(`Servidor "${NAME}": ${cfg.data.mcpServers?.[NAME] ? 'REGISTRADO' : 'não registrado'}`);
  const bks = listBackups(target.file, ['backup', 'prev']);
  console.log(`Backups: ${bks.length ? bks.slice(0, 6).map((b) => b.file).join('\n         ') : 'nenhum'}`);
  const real = (f) => {
    try {
      return fs.realpathSync.native(f).toLowerCase();
    } catch {
      return f.toLowerCase();
    }
  };
  const other = candidates().filter((c) => c.file !== target.file && fs.existsSync(c.file));
  for (const o of other) {
    const link = real(o.file) === real(target.file) || fs.statSync(o.file).ino === fs.statSync(target.file).ino && fs.statSync(o.file).ino !== 0;
    console.log(link ? `Caminho equivalente (o MSIX redireciona para o mesmo arquivo): ${o.file}` : `Outro arquivo, independente (não alterado por este script): ${o.file} [${o.kind}]`);
  }
} else if (cmd === 'install') {
  const cfg = fs.existsSync(target.file) ? load(target.file) : { data: {}, indent: '  ', trailingNewline: true };
  const before = structuredClone(cfg.data);
  cfg.data.mcpServers = cfg.data.mcpServers ?? {};
  const want = entry();
  if (cfg.data.mcpServers[NAME] && same(cfg.data.mcpServers[NAME], want)) {
    console.log(`"${NAME}" já está registrado com os mesmos caminhos. Nada a fazer.`);
    process.exit(0);
  }
  const replacing = Boolean(cfg.data.mcpServers[NAME]);
  cfg.data.mcpServers[NAME] = want;
  console.log(`${replacing ? 'Atualizaria' : 'Adicionaria'} mcpServers.${NAME}:\n${JSON.stringify(want, null, 2)}`);
  if (DRY) {
    console.log('(--dry-run: nada foi gravado)');
    process.exit(0);
  }
  let bk = null;
  if (fs.existsSync(target.file)) {
    bk = backup(target.file, replacing ? 'prev' : 'backup');
    console.log(`Backup criado:\n  ${bk.beside}\n  ${bk.kept}`);
  }
  write(target.file, cfg.data, cfg);
  const after = load(target.file).data;
  const othersBefore = { ...before, mcpServers: Object.fromEntries(Object.entries(before.mcpServers ?? {}).filter(([k]) => k !== NAME)) };
  const othersAfter = { ...after, mcpServers: Object.fromEntries(Object.entries(after.mcpServers ?? {}).filter(([k]) => k !== NAME)) };
  if (!same(othersBefore, othersAfter) || !same(after.mcpServers[NAME], want)) {
    if (bk) fs.copyFileSync(bk.kept, target.file);
    die('A conferência pós-gravação falhou; o backup foi restaurado automaticamente.');
  }
  console.log(`OK: "${NAME}" registrado. Os demais servidores e chaves permaneceram idênticos (conferido).`);
  console.log('Falta reiniciar o Claude Desktop (feche pela bandeja do sistema e abra de novo) para ele carregar o servidor.');
} else if (cmd === 'uninstall') {
  const cfg = load(target.file);
  if (!cfg.data.mcpServers?.[NAME]) {
    console.log(`"${NAME}" não está registrado. Nada a fazer.`);
    process.exit(0);
  }
  if (DRY) {
    console.log(`Removeria somente mcpServers.${NAME}. (--dry-run: nada foi gravado)`);
    process.exit(0);
  }
  const bk = backup(target.file, 'prev');
  console.log(`Backup criado:\n  ${bk.beside}\n  ${bk.kept}`);
  delete cfg.data.mcpServers[NAME];
  write(target.file, cfg.data, cfg);
  console.log(`OK: "${NAME}" removido; os demais servidores foram mantidos. Reinicie o Claude Desktop.`);
} else if (cmd === 'restore') {
  const bks = listBackups(target.file, ['backup', 'prev']);
  const originals = bks.filter((b) => b.name.includes('.winctl-backup-'));
  if (!bks.length) die('Nenhum backup encontrado.');
  const pick = opt('from') ? bks.find((b) => b.file === path.resolve(opt('from')) || b.name === opt('from')) : originals[0];
  if (!pick && !opt('from')) die('Não há backup do estado original (winctl-backup). Use --from para escolher outro.');
  if (!pick) die('Backup informado em --from não encontrado.');
  console.log(`Restauraria: ${pick.file}`);
  if (!flag('yes')) {
    console.log('Acrescente --yes para confirmar. (O estado atual também será salvo antes.)');
    process.exit(0);
  }
  JSON.parse(fs.readFileSync(pick.file, 'utf8').replace(/^﻿/, ''));
  const bk = backup(target.file, 'prev');
  console.log(`Estado atual salvo em: ${bk.kept}`);
  fs.copyFileSync(pick.file, target.file);
  console.log('OK: configuração restaurada. Reinicie o Claude Desktop.');
} else {
  die(`Comando desconhecido: ${cmd}. Use status, install, uninstall ou restore.`);
}
