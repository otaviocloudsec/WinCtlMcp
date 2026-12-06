import fs from 'node:fs';
import path from 'node:path';
import { PolicyError, ValidationError, NotFoundError } from '../utils/errors.js';

/**
 * Política de abertura de aplicativos. Por padrão NÃO há execução irrestrita:
 *  - nomes curtos só valem se estiverem na lista de apelidos seguros;
 *  - executáveis precisam estar em pastas de programas instalados (Program Files, Windows, WindowsApps...);
 *  - documentos só abrem se a extensão for de dados (nunca scripts nem instaladores);
 *  - interpretadores e ferramentas de linha de comando nunca são abertos, mesmo por caminho completo;
 *  - URLs: apenas http, https, mailto e ms-settings.
 *  - argumentos que executariam outro programa (flags de lançador, scripts, caminhos UNC) são recusados;
 *  - o caminho real é verificado (links simbólicos, junções, nomes 8.3, fluxos alternativos e pontos finais).
 * WINCTL_ALLOW_UNRESTRICTED_LAUNCH=1 relaxa as regras de pasta e extensão, mas mantém as listas de bloqueio.
 */
export const ALIASES = {
  notepad: 'notepad.exe',
  bloco_de_notas: 'notepad.exe',
  calc: 'calc.exe',
  calculadora: 'calc.exe',
  calculator: 'calc.exe',
  paint: 'mspaint.exe',
  mspaint: 'mspaint.exe',
  explorer: 'explorer.exe',
  explorador: 'explorer.exe',
  snippingtool: 'snippingtool.exe',
  recortes: 'snippingtool.exe',
  charmap: 'charmap.exe',
  magnify: 'magnify.exe',
  taskmgr: 'taskmgr.exe',
  gerenciador_de_tarefas: 'taskmgr.exe',
};

/** Nunca abertos, a menos que a configuração libere (e nem assim: ver BLOCKED_ALWAYS). */
const BLOCKED_ALWAYS = new Set([
  'cmd.exe', 'powershell.exe', 'powershell_ise.exe', 'pwsh.exe', 'wscript.exe', 'cscript.exe', 'mshta.exe',
  'regsvr32.exe', 'rundll32.exe', 'msiexec.exe', 'reg.exe', 'regedit.exe', 'certutil.exe', 'bitsadmin.exe',
  'wmic.exe', 'schtasks.exe', 'sc.exe', 'net.exe', 'net1.exe', 'netsh.exe', 'bcdedit.exe', 'diskpart.exe',
  'format.com', 'takeown.exe', 'icacls.exe', 'cipher.exe', 'vssadmin.exe', 'wevtutil.exe', 'forfiles.exe',
  'installutil.exe', 'msbuild.exe', 'cmstp.exe', 'odbcconf.exe', 'regasm.exe', 'regsvcs.exe', 'mmc.exe',
  'bash.exe', 'wsl.exe', 'curl.exe', 'tar.exe', 'ssh.exe', 'scp.exe', 'ftp.exe', 'telnet.exe', 'at.exe',
  'powershell', 'cmd',
  // Interpretadores e hosts de script que costumam ficar em Program Files e executam código vindo dos argumentos
  'node.exe', 'py.exe', 'pyw.exe', 'python.exe', 'pythonw.exe', 'java.exe', 'javaw.exe', 'ruby.exe', 'rubyw.exe',
  'perl.exe', 'php.exe', 'deno.exe', 'bun.exe', 'dotnet.exe', 'csi.exe', 'csc.exe', 'vbc.exe', 'jsc.exe', 'r.exe', 'rscript.exe',
  'git.exe', 'git-bash.exe', 'git-cmd.exe', 'sh.exe', 'zsh.exe', 'mintty.exe', 'conhost.exe', 'wt.exe', 'windowsterminal.exe',
  'openconsole.exe', 'msdt.exe', 'hh.exe', 'presentationhost.exe', 'ieexec.exe', 'control.exe', 'runas.exe', 'winrs.exe',
  'mavinject.exe', 'pcalua.exe', 'scriptrunner.exe', 'syncappvpublishingserver.exe', 'appvlp.exe', 'msxsl.exe',
  'psexec.exe', 'psexec64.exe', 'sudo.exe',
]);

/** Variações com versão no nome (python3.exe, python3.12.exe, pythonw3.exe, node18.exe...). */
const BLOCKED_PATTERNS = [/^pythonw?\d[\d.]*\.exe$/, /^(node|ruby|perl|php|java)\d[\d.]*\.exe$/];

const isBlockedName = (base) => BLOCKED_ALWAYS.has(base) || BLOCKED_PATTERNS.some((re) => re.test(base));

/** Extensões que nunca são abertas, nem no modo irrestrito. */
const BLOCKED_EXTENSIONS = new Set([
  '.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.msi', '.msp', '.mst', '.reg',
  '.scr', '.hta', '.cpl', '.lnk', '.url', '.dll', '.sys', '.com', '.pif', '.jar', '.appx', '.msix', '.appxbundle',
  '.msixbundle', '.appinstaller', '.application', '.gadget', '.inf', '.scf', '.settingcontent-ms', '.library-ms',
  '.searchconnector-ms', '.diagcab', '.chm', '.xbap', '.py', '.pyw', '.rb', '.pl', '.php',
]);

/**
 * Executáveis que interpretam o próprio argumento como algo a executar: nunca recebem argumentos.
 * (explorer.exe "C:\x.bat" executa o script.)
 */
const NO_ARGUMENTS = new Set(['explorer.exe']);

/**
 * Argumentos que transformam um programa comum em lançador de comandos ou de scripts:
 *  - flags do Chromium/Electron que executam um comando externo (--renderer-cmd-prefix, --gpu-launcher...);
 *  - desligar o sandbox ou carregar extensões/módulos externos;
 *  - caminhos UNC e arquivos executáveis/de script citados nos argumentos.
 */
const DANGEROUS_ARGUMENT_PATTERNS = [
  /--[a-z-]*(cmd-prefix|launcher)\b/i,
  /--no-sandbox\b/i,
  /--(load-extension|disable-web-security|remote-debugging-(port|pipe)|inspect(-brk)?)\b/i,
  /--(utility|renderer|gpu|browser)-(subprocess-path|startup-dialog)\b/i,
  /(^|[\s"'=])\\\\[^\\\s]/,
  /\.(exe|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|scr|cpl|msi|reg|dll|pif|jar|py|pyw)(?=$|[\s"',;])/i,
];

const DOCUMENT_EXTENSIONS = new Set([
  '.txt', '.md', '.log', '.csv', '.json', '.xml', '.yaml', '.yml', '.ini', '.pdf', '.rtf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp',
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico',
  '.mp3', '.wav', '.flac', '.mp4', '.mkv', '.avi', '.mov', '.webm',
  '.html', '.htm',
]);

const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'ms-settings:']);

function programRoots(env = process.env) {
  const roots = [
    env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.SystemRoot,
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps'),
  ].filter(Boolean);
  return roots.map((r) => path.resolve(r).toLowerCase() + path.sep);
}

const isUnc = (p) => p.startsWith('\\\\') || p.startsWith('//');
const hasControlChars = (s) => /[\u0000-\u001f\u007f]/.test(s);

/**
 * Valida os argumentos. Com `resolved` (resultado de resolveLaunchTarget), também aplica a política de segurança:
 * programas que executam o próprio argumento não recebem argumentos, e flags que abrem comandos externos são recusadas.
 * A política vale inclusive no modo irrestrito.
 */
export function validateArguments(args, resolved) {
  if (args == null || args === '') return '';
  if (typeof args !== 'string') throw new ValidationError('arguments deve ser texto.');
  if (args.length > 1000) throw new ValidationError('arguments excede 1000 caracteres.');
  if (hasControlChars(args)) throw new ValidationError('arguments contém caracteres de controle.');
  if (resolved) {
    const exe = path.basename(resolved.target).toLowerCase();
    if (NO_ARGUMENTS.has(exe)) {
      throw new PolicyError(`"${exe}" não aceita argumentos neste servidor, porque executaria o que for passado.`, 'Para abrir uma pasta, informe a pasta diretamente em target.');
    }
    const bad = DANGEROUS_ARGUMENT_PATTERNS.find((re) => re.test(args));
    if (bad) {
      throw new PolicyError('Os argumentos foram recusados por segurança: eles executariam outro programa ou script, desligariam o sandbox ou apontariam para um caminho de rede.', 'Abra o programa sem esses argumentos e use as ferramentas de interface (teclado, mouse, UI Automation).');
    }
  }
  return args;
}

/** Caminho real (resolve links simbólicos, junções, nomes curtos 8.3 e pontos/espaços finais no Windows). */
function realPath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return fs.realpathSync(p);
  }
}

export function validateWorkingDir(dir) {
  if (!dir) return '';
  if (hasControlChars(dir) || isUnc(dir) || !path.isAbsolute(dir)) throw new ValidationError('working_dir deve ser um caminho absoluto local (ex.: C:\\Users\\voce\\Documentos).');
  let st;
  try {
    st = fs.statSync(dir);
  } catch {
    throw new NotFoundError(`working_dir não existe: ${dir}`);
  }
  if (!st.isDirectory()) throw new ValidationError('working_dir não é uma pasta.');
  return path.resolve(dir);
}

/**
 * Resolve o alvo pedido em algo que o worker pode abrir.
 * @returns {{target: string, kind: 'alias'|'url'|'executable'|'document'|'folder', processName: string}}
 */
export function resolveLaunchTarget(rawTarget, config, env = process.env) {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) throw new ValidationError('Informe o aplicativo, documento ou endereço a abrir.');
  const originalTarget = rawTarget;
  const target = rawTarget.trim();
  if (target.length > 500 || hasControlChars(target)) throw new ValidationError('O alvo é longo demais ou contém caracteres de controle.');
  const unrestricted = Boolean(config.allowUnrestrictedLaunch);

  // 1) URL ou esquema
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(target);
  if (scheme && scheme[1].length > 1) {
    const sch = `${scheme[1].toLowerCase()}:`;
    if (!ALLOWED_SCHEMES.has(sch)) {
      throw new PolicyError(`O esquema "${sch}" não é permitido.`, 'Esquemas aceitos: http, https, mailto e ms-settings. Esquemas como file:, javascript: e ms-msdt: são bloqueados por segurança.');
    }
    return { target, kind: 'url', processName: '' };
  }

  // 2) Apelido seguro (sem caminho)
  if (!/[\\/]/.test(target)) {
    const key = target.toLowerCase().replace(/\.exe$/, '').replace(/[ -]/g, '_');
    if (ALIASES[key]) return { target: ALIASES[key], kind: 'alias', processName: path.basename(ALIASES[key], '.exe') };
    const list = Object.keys(ALIASES).join(', ');
    throw new PolicyError(`"${target}" não é um aplicativo da lista segura.`, `Use um destes nomes (${list}) ou o caminho completo de um programa instalado, por exemplo "C:\\Program Files\\...\\app.exe".`);
  }

  // 3) Caminho local
  if (isUnc(target)) throw new PolicyError('Caminhos de rede (UNC) não são abertos por segurança.', 'Copie o arquivo para uma pasta local primeiro.');
  if (!path.isAbsolute(target)) throw new ValidationError('Use um caminho absoluto (ex.: C:\\Program Files\\...).');
  // Fluxos alternativos (a.txt:x) e pontos/espaços finais (cmd.exe.) enganam a checagem de extensão.
  if (target.indexOf(':', 2) !== -1) throw new PolicyError('O caminho contém ":" fora da letra da unidade (fluxo alternativo de arquivo).');
  if (/[. ]$/.test(originalTarget)) throw new PolicyError('O caminho termina com ponto ou espaço, o que o Windows ignora e pode disfarçar a extensão real.');
  let full = path.resolve(target);
  let st;
  try {
    st = fs.statSync(full);
  } catch {
    throw new NotFoundError(`O caminho não existe: ${full}`);
  }
  try {
    full = realPath(full);
    st = fs.statSync(full);
  } catch {
    // Alguns pontos de nova análise (ex.: aliases de execução da Microsoft Store em WindowsApps) não resolvem;
    // nesse caso segue com o caminho pedido, que continua passando por todas as checagens abaixo.
  }
  const base = path.basename(full).toLowerCase();
  const ext = path.extname(full).toLowerCase();
  // Checa também o nome pedido, caso o caminho real não pudesse ser resolvido por completo.
  const askedBase = path.basename(target).toLowerCase();
  const askedExt = path.extname(target).toLowerCase();

  if (st.isDirectory()) return { target: full, kind: 'folder', processName: 'explorer' };

  if (BLOCKED_EXTENSIONS.has(ext) || BLOCKED_EXTENSIONS.has(askedExt)) {
    throw new PolicyError(`Arquivos "${BLOCKED_EXTENSIONS.has(ext) ? ext : askedExt}" são executáveis, scripts ou instaladores e não são abertos por este servidor.`);
  }
  if (isBlockedName(base) || isBlockedName(askedBase)) {
    throw new PolicyError(`"${base}" é um interpretador ou ferramenta de sistema e nunca é aberto por este servidor.`, 'Este servidor não executa comandos arbitrários. Use as ferramentas de interface (teclado, mouse, UI Automation) no aplicativo desejado.');
  }
  if (ext === '.exe') {
    const lower = full.toLowerCase();
    const ok = programRoots(env).some((root) => lower.startsWith(root));
    if (!ok && !unrestricted) {
      throw new PolicyError(`O executável está fora das pastas de programas instalados: ${full}`, 'Só são abertos executáveis em Program Files, Windows, WindowsApps e %LOCALAPPDATA%\\Programs. Para liberar outras pastas, defina WINCTL_ALLOW_UNRESTRICTED_LAUNCH=1.');
    }
    return { target: full, kind: 'executable', processName: path.basename(full, '.exe') };
  }
  if (askedExt === '.exe') {
    // Pedido como .exe, mas o caminho real tem outra extensão: link disfarçado.
    throw new PolicyError(`O caminho aponta para outro arquivo (${full}), não para um executável.`);
  }
  if (DOCUMENT_EXTENSIONS.has(ext) || unrestricted) {
    return { target: full, kind: 'document', processName: '' };
  }
  throw new PolicyError(`A extensão "${ext || '(nenhuma)'}" não está na lista de documentos permitidos.`, 'Extensões permitidas: texto, PDF, Office, imagens, áudio, vídeo e HTML. Para outras, defina WINCTL_ALLOW_UNRESTRICTED_LAUNCH=1.');
}
