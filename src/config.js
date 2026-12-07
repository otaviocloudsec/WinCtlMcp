import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
export const VERSION = pkg.version;
export const SERVER_NAME = 'winctl';

/** Limites iniciais (milissegundos). Todos podem ser trocados por winctl.config.json ou variáveis de ambiente. */
const DEFAULTS = {
  logLevel: 'info',
  logDir: path.join(ROOT, 'logs'),
  readOnly: false,
  allowDestructive: false,
  allowUnrestrictedLaunch: false,
  testTools: false,
  workerIdleMs: 5 * 60 * 1000,
  workerStartTimeoutMs: 20000,
  prewarm: [],
  disabledTools: [],
  // PowerShell executa qualquer comando: desligado por padrão, só liga com WINCTL_ENABLE_POWERSHELL=1 ou enablePowerShell.
  enablePowerShell: false,
  // Pastas onde as ferramentas de arquivos podem agir. Vazio = a pasta do usuário (%USERPROFILE%).
  fsRoots: [],
  // Pastas com credenciais (.ssh, perfis de navegador, cofres do Windows) ficam fora das ferramentas de arquivos.
  allowSensitivePaths: false,
  timeouts: {
    screen: 10000,
    windows: 5000,
    window_action: 5000,
    accessibility: 10000,
    ui_action: 5000,
    input: 5000,
    clipboard: 5000,
    apps: 5000,
    wait: 10000,
    app_launch: 10000,
    diagnostics: 15000,
    snapshot: 25000,
    files: 15000,
    system: 15000,
    powershell: 60000,
  },
  limits: {
    treeDefaultDepth: 3,
    treeMaxDepth: 8,
    treeDefaultNodes: 100,
    treeMaxNodes: 600,
    findDefaultResults: 20,
    findMaxResults: 100,
    findScanNodes: 4000,
    typeMaxChars: 5000,
    typeCharDelayMaxMs: 200,
    clipboardMaxChars: 1_000_000,
    sequenceMaxSteps: 100,
    sequenceMaxTotalMs: 30000,
    imageMaxBytes: 2_000_000,
    windowListLimit: 200,
    appListLimit: 200,
    logTailMax: 500,
    waitMaxMs: 60000,
    screenshotDefaultMax: 1280,
    fsListMax: 1000,
    fsSearchMax: 200,
    fsReadDefaultLines: 400,
    fsReadMaxBytes: 2_000_000,
    fsWriteMaxChars: 2_000_000,
    fsBatchMaxOps: 50,
    zipMaxBytes: 4_000_000_000,
    psMaxCommands: 20,
    psMaxScriptChars: 100_000,
    psOutputMaxChars: 30000,
  },
};

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

const flag = (v) => v === '1' || v === 'true' || v === 'sim';
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/**
 * Lê a configuração do ambiente, do arquivo JSON e das opções do manifesto MCPB.
 * As pastas escolhidas na extensão chegam como argumentos posicionais.
 */
export function loadConfig(env = process.env, argv = env === process.env ? process.argv.slice(2) : []) {
  // Opções MCPB sem valor podem chegar como "${user_config.x}"; elas não devem
  // virar valores literais de configuração.
  env = Object.fromEntries(Object.entries(env).filter(([, value]) => !(typeof value === 'string' && value.startsWith('${'))));
  let cfg = structuredClone(DEFAULTS);

  const file = env.WINCTL_CONFIG ?? path.join(ROOT, 'winctl.config.json');
  if (fs.existsSync(file)) {
    try {
      cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (e) {
      process.stderr.write(`[winctl] winctl.config.json inválido (${e.message}); usando os padrões.\n`);
    }
  }

  if (env.WINCTL_LOG_LEVEL) cfg.logLevel = env.WINCTL_LOG_LEVEL;
  if (env.WINCTL_LOG_DIR) cfg.logDir = env.WINCTL_LOG_DIR;
  if (env.WINCTL_READONLY) cfg.readOnly = flag(env.WINCTL_READONLY);
  if (env.WINCTL_ALLOW_DESTRUCTIVE) cfg.allowDestructive = flag(env.WINCTL_ALLOW_DESTRUCTIVE);
  if (env.WINCTL_ALLOW_UNRESTRICTED_LAUNCH) cfg.allowUnrestrictedLaunch = flag(env.WINCTL_ALLOW_UNRESTRICTED_LAUNCH);
  if (env.WINCTL_TEST_TOOLS) cfg.testTools = flag(env.WINCTL_TEST_TOOLS);
  if (env.WINCTL_IDLE_MS) cfg.workerIdleMs = Number(env.WINCTL_IDLE_MS);
  if (env.WINCTL_DISABLE_TOOLS) cfg.disabledTools = env.WINCTL_DISABLE_TOOLS.split(',').map((s) => s.trim()).filter(Boolean);
  if (!Array.isArray(cfg.disabledTools)) cfg.disabledTools = [];
  if (env.WINCTL_ENABLE_POWERSHELL) cfg.enablePowerShell = flag(env.WINCTL_ENABLE_POWERSHELL);
  if (env.WINCTL_ALLOW_SENSITIVE_PATHS) cfg.allowSensitivePaths = flag(env.WINCTL_ALLOW_SENSITIVE_PATHS);
  if (env.WINCTL_FS_ROOTS) cfg.fsRoots = env.WINCTL_FS_ROOTS.split(';').map((s) => s.trim()).filter(Boolean);
  if (!Array.isArray(cfg.fsRoots)) cfg.fsRoots = [];
  const argRoots = argv
    .filter((arg) => typeof arg === 'string' && arg.trim() && !arg.startsWith('${') && !arg.startsWith('-') && path.isAbsolute(arg.trim()))
    .map((arg) => arg.trim());
  if (argRoots.length && !env.WINCTL_FS_ROOTS) cfg.fsRoots = argRoots;
  if (env.WINCTL_SCREENSHOT_MAX_DIMENSION) cfg.limits.screenshotDefaultMax = Math.round(Number(env.WINCTL_SCREENSHOT_MAX_DIMENSION));
  cfg.enablePowerShell = cfg.enablePowerShell === true;
  cfg.allowSensitivePaths = cfg.allowSensitivePaths === true;
  if (env.WINCTL_PREWARM) cfg.prewarm = env.WINCTL_PREWARM.split(',').map((s) => s.trim()).filter(Boolean);
  for (const key of Object.keys(cfg.timeouts)) {
    const v = env[`WINCTL_TIMEOUT_${key.toUpperCase()}_MS`];
    if (v) cfg.timeouts[key] = Number(v);
  }

  for (const key of Object.keys(cfg.timeouts)) {
    const n = Number(cfg.timeouts[key]);
    cfg.timeouts[key] = Number.isFinite(n) ? clamp(Math.round(n), 500, 120000) : DEFAULTS.timeouts[key];
  }
  // Limites vindos do arquivo de configuração: um valor que não seja número inteiro positivo quebraria os esquemas das ferramentas na partida.
  for (const key of Object.keys(DEFAULTS.limits)) {
    const n = Number(cfg.limits[key]);
    cfg.limits[key] = Number.isInteger(n) && n > 0 ? n : DEFAULTS.limits[key];
  }
  cfg.limits.screenshotDefaultMax = clamp(cfg.limits.screenshotDefaultMax, 100, 8000);
  if (!['debug', 'info', 'warn', 'error'].includes(cfg.logLevel)) cfg.logLevel = 'info';
  if (cfg.limits.treeDefaultDepth > cfg.limits.treeMaxDepth) cfg.limits.treeDefaultDepth = cfg.limits.treeMaxDepth;
  if (cfg.limits.treeDefaultNodes > cfg.limits.treeMaxNodes) cfg.limits.treeDefaultNodes = cfg.limits.treeMaxNodes;
  if (cfg.limits.findDefaultResults > cfg.limits.findMaxResults) cfg.limits.findDefaultResults = cfg.limits.findMaxResults;
  cfg.workerIdleMs = Number.isFinite(cfg.workerIdleMs) ? clamp(cfg.workerIdleMs, 0, 24 * 3600 * 1000) : DEFAULTS.workerIdleMs;
  return cfg;
}
