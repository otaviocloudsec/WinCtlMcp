import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../config.js';
import { z, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, clip } from '../utils/format.js';
import { ValidationError, NotFoundError, WorkerTimeoutError, AbortedError } from '../utils/errors.js';
import { POWERSHELL, toAsciiJson } from '../server/WorkerClient.js';
import { validateWorkingDir } from '../applications/policy.js';
import { childEnv } from '../utils/childEnv.js';

const RUNNER = path.join(ROOT, 'src', 'powershell', 'runner.ps1');
const MARK = '@@WCTLPS@@';
const MAX_STDOUT = 8 * 1024 * 1024;

const present = (p) => {
  try {
    fs.lstatSync(p); // lstat: o atalho de execução da Microsoft Store é um ponto de nova análise
    return true;
  } catch {
    return false;
  }
};

/** "7" -> 7, "7-preview" -> 6.9 (versões estáveis primeiro). */
const rankOf = (dirName) => {
  const m = /^(\d+)(?:\.(\d+))?/.exec(dirName);
  if (!m) return 0;
  return Number(m[1]) + Number(m[2] ?? 0) / 100 - (/preview|rc|beta/i.test(dirName) ? 0.1 : 0);
};

/**
 * PowerShells instalados, do preferido para o último: PowerShell 7.x (pwsh, a versão mais nova; 7.7 quando houver)
 * e, por fim, o Windows PowerShell 5.1 que vem com o Windows. Só caminhos absolutos conhecidos; nunca o PATH.
 */
export function findPowerShells(env = process.env, exists = present, readdir = fs.readdirSync) {
  const list = [];
  for (const base of new Set([env.ProgramFiles, env.ProgramW6432].filter(Boolean))) {
    const dir = path.join(base, 'PowerShell');
    let names = [];
    try {
      names = readdir(dir);
    } catch {
      /* não instalado */
    }
    for (const n of names) {
      const exe = path.join(dir, n, 'pwsh.exe');
      if (exists(exe) && !list.some((x) => x.path.toLowerCase() === exe.toLowerCase())) list.push({ path: exe, kind: 'pwsh', label: `PowerShell ${n}`, rank: rankOf(n) });
    }
  }
  if (env.LOCALAPPDATA) {
    const store = path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe');
    if (exists(store)) list.push({ path: store, kind: 'pwsh', label: 'PowerShell (Microsoft Store)', rank: 6.95 });
  }
  list.sort((a, b) => b.rank - a.rank);
  const winPs = env.SystemRoot ? path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : POWERSHELL;
  list.push({ path: winPs, kind: 'powershell', label: 'Windows PowerShell 5.1', rank: 5.1 });
  return list;
}

export function pickPowerShell(shell, env = process.env, exists = present, readdir = fs.readdirSync) {
  const all = findPowerShells(env, exists, readdir);
  if (shell === 'powershell') return all[all.length - 1];
  if (shell === 'pwsh') {
    const p = all.find((x) => x.kind === 'pwsh');
    if (!p) throw new NotFoundError('O PowerShell 7 (pwsh) não está instalado.', 'Use shell="auto" ou "powershell" (Windows PowerShell 5.1), ou instale o PowerShell 7.');
    return p;
  }
  return all[0];
}

/** Encerra o processo e todos os filhos (taskkill /T), para nada continuar rodando depois do prazo. */
function killTree(child) {
  if (!child?.pid) return;
  try {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill('SIGKILL'));
  } catch {
    child.kill('SIGKILL');
  }
}

function runPowerShell(exe, request, { timeoutMs, signal, cwd }) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', RUNNER], {
      cwd: cwd || undefined,
      env: childEnv(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out = [];
    let outLen = 0;
    let err = '';
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(v);
    };
    const timer = setTimeout(() => {
      killTree(child);
      finish(reject, new WorkerTimeoutError('powershell', 'powershell', timeoutMs));
    }, timeoutMs);
    const onAbort = () => {
      killTree(child);
      finish(reject, new AbortedError('O comando PowerShell'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (c) => {
      if (outLen < MAX_STDOUT) {
        out.push(c);
        outLen += c.length;
      }
    });
    child.stderr.on('data', (c) => {
      if (err.length < 65536) err += c.toString('utf8');
    });
    child.on('error', (e) => finish(reject, new ValidationError(`Não foi possível iniciar ${exe}: ${e.message}`)));
    child.on('close', (code) => finish(resolve, { code, stdout: Buffer.concat(out).toString('utf8'), stderr: err }));
    child.stdin.on('error', () => {});
    child.stdin.end(toAsciiJson(request));
  });
}

export function registerPowerShellTools({ define, config, logger }) {
  // Desligado por padrão: PowerShell executa qualquer coisa. Desligado, a ferramenta nem é enviada ao modelo.
  if (!config.enablePowerShell) return;
  const L = config.limits;

  define(
    {
      name: 'winctl_powershell',
      title: 'Executar PowerShell',
      description: `Executa comandos PowerShell e devolve saída, erros e código de saída de cada um. Vários comandos em commands rodam em sequência na mesma sessão (variáveis passam de um para o outro). shell: auto (PowerShell 7 se instalado, senão 5.1), pwsh ou powershell. Sem perguntas interativas.`,
      shape: {
        commands: z.array(z.string().min(1)).min(1).max(L.psMaxCommands).describe('Comandos ou scripts, executados em ordem'),
        shell: z.enum(['auto', 'pwsh', 'powershell']).default('auto'),
        cwd: z.string().max(500).optional().describe('Pasta de trabalho (caminho absoluto)'),
        stop_on_error: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      timeout: 'powershell',
      mutating: true,
      exclusive: false,
    },
    async ({ args, remaining, signal }) => {
      const total = args.commands.reduce((n, c) => n + c.length, 0);
      if (total > L.psMaxScriptChars) throw new ValidationError(`Os comandos somam ${total} caracteres, acima do limite de ${L.psMaxScriptChars}.`);
      const cwd = validateWorkingDir(args.cwd);
      const ps = pickPowerShell(args.shell);
      logger.info('powershell', { shell: ps.label, cwd: cwd || null, comandos: args.commands.map((c) => clip(c, 300)) });
      const timeoutMs = Math.max(500, remaining() - 300);
      const r = await runPowerShell(ps.path, { commands: args.commands, cwd, stop_on_error: args.stop_on_error, max_chars: L.psOutputMaxChars }, { timeoutMs, signal, cwd });

      const idx = r.stdout.lastIndexOf(MARK);
      if (idx < 0) {
        // O script terminou sem devolver o resultado (ex.: um comando chamou exit): mostra o que houver.
        return {
          isError: r.code !== 0,
          content: [{ type: 'text', text: `${ps.label}: terminou com código ${r.code} sem relatório (um comando pode ter chamado exit).\n${r.stdout.slice(0, L.psOutputMaxChars)}${r.stderr ? `\nstderr: ${r.stderr.slice(0, 4000)}` : ''}`.trim() }],
        };
      }
      const res = JSON.parse(r.stdout.slice(idx + MARK.length));
      const direct = r.stdout.slice(0, idx).trim();
      const lines = [`${ps.label} ${res.ps_version} (${res.edition}, ${res.language_mode}) em ${res.cwd}`];
      res.results.forEach((x, i) => {
        lines.push(`[${i + 1}] ${x.ok ? 'OK' : 'ERRO'}${x.exit_code !== null && x.exit_code !== undefined ? ` código ${x.exit_code}` : ''} (${x.ms} ms): ${clip(args.commands[i], 80)}`);
        if (x.output) lines.push(x.output);
        if (x.stderr) lines.push(`stderr:\n${x.stderr}`);
        for (const e of x.errors ?? []) lines.push(`erro: ${e}`);
      });
      if (res.results.length < args.commands.length) lines.push(`Parado após erro: ${args.commands.length - res.results.length} comando(s) não executado(s).`);
      if (direct) lines.push(`saída direta no console:\n${direct}`);
      const failed = res.results.some((x) => !x.ok);
      const body = lines.join('\n');
      const capped = body.length > L.psOutputMaxChars ? `${body.slice(0, L.psOutputMaxChars)}\n[resposta cortada em ${L.psOutputMaxChars} caracteres]` : body;
      return { isError: failed, content: [{ type: 'text', text: capped }] };
    },
  );
}
