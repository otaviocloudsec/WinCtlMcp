import { spawn } from 'node:child_process';
import path from 'node:path';
import { AsyncMutex } from '../utils/mutex.js';
import { childEnv } from '../utils/childEnv.js';
import {
  AbortedError,
  RemoteError,
  WorkerCrashedError,
  WorkerStartError,
  WorkerTimeoutError,
} from '../utils/errors.js';

const MARK = '@@WCTL@@';
const MAX_LINE_BYTES = 64 * 1024 * 1024;

/** Caminho absoluto do Windows PowerShell 5.1 (assinado pela Microsoft); nunca resolvido pelo PATH. */
export const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** JSON puramente ASCII: evita qualquer problema de codificação no stdin do PowerShell. */
export function toAsciiJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

/**
 * Processo PowerShell persistente e isolado, com uma chamada por vez.
 * Garantias:
 *  - cada chamada tem prazo; ao estourar, o processo é morto e reiniciado sob demanda;
 *  - um worker travado nunca bloqueia os outros (cada domínio tem o seu);
 *  - cancelamento do cliente também encerra a chamada em andamento;
 *  - ocioso por muito tempo, o processo é encerrado sozinho.
 */
export class WorkerClient {
  constructor({ name, script, logger, idleMs = 300000, startTimeoutMs = 20000, env = {}, apartment = 'Sta' }) {
    this.name = name;
    this.script = script;
    this.logger = logger;
    this.idleMs = idleMs;
    this.startTimeoutMs = startTimeoutMs;
    this.extraEnv = env;
    this.apartment = apartment === 'Mta' ? '-Mta' : '-Sta';

    this.mutex = new AsyncMutex();
    this.child = null;
    this.ready = false;
    this.readyInfo = null;
    this.pending = new Map();
    this.seq = 0;
    this.partial = [];
    this.partialLen = 0;
    this.stderrTail = [];
    this.idleTimer = null;
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    this.stats = { calls: 0, errors: 0, timeouts: 0, starts: 0, restarts: 0, lastUsed: null, lastError: null, lastMs: null };
  }

  info() {
    return {
      name: this.name,
      running: Boolean(this.child),
      ready: this.ready,
      pid: this.child?.pid ?? null,
      language: this.readyInfo?.language ?? null,
      dpiAware: this.readyInfo?.dpi_aware ?? null,
      busy: this.mutex.locked,
      stats: { ...this.stats },
    };
  }

  async call(cmd, args = {}, { timeoutMs = 10000, signal } = {}) {
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    this.stats.calls++;
    let release;
    try {
      release = await this.mutex.acquire({ deadline, signal, label: cmd, name: this.name });
    } catch (e) {
      this.#noteError(e);
      throw e;
    }
    try {
      this.#clearIdle();
      await this.#ensureReady(deadline, signal);
      const result = await this.#roundTrip(cmd, args, deadline, timeoutMs, signal);
      this.stats.lastMs = Date.now() - startedAt;
      return result;
    } catch (e) {
      this.#noteError(e);
      throw e;
    } finally {
      this.stats.lastUsed = Date.now();
      release();
      this.#armIdle();
    }
  }

  #noteError(e) {
    this.stats.errors++;
    this.stats.lastError = String(e?.message ?? e).slice(0, 300);
  }

  // ---------------------------------------------------------------- ciclo de vida

  #spawn() {
    const args = ['-NoProfile', '-NonInteractive', '-NoLogo', this.apartment, '-File', this.script];
    const child = spawn(POWERSHELL, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv(this.extraEnv),
    });
    this.child = child;
    this.ready = false;
    this.readyInfo = null;
    this.partial = [];
    this.partialLen = 0;
    this.stderrTail = [];
    this.stats.starts++;
    if (this.stats.starts > 1) this.stats.restarts++;
    this.readyPromise = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.readyPromise.catch(() => {});

    child.stdout.on('data', (chunk) => this.#onStdout(child, chunk));
    child.stderr.on('data', (chunk) => this.#onStderr(child, chunk));
    child.stdin.on('error', (err) => this.logger.debug('stdin do worker', { worker: this.name, erro: err.message }));
    child.on('error', (err) => {
      if (this.child !== child) return;
      this.logger.error('falha ao criar o processo do worker', { worker: this.name, erro: err.message });
      this.#kill(`erro ao criar o processo: ${err.message}`, child);
    });
    child.on('exit', (code, signal) => this.#onExit(child, code, signal));
    this.logger.info('worker iniciado', { worker: this.name, pid: child.pid });
  }

  async #ensureReady(deadline, signal) {
    if (this.child && this.ready) return;
    if (!this.child) this.#spawn();
    const child = this.child;
    const remaining = Math.max(1, Math.min(deadline - Date.now(), this.startTimeoutMs));
    let timer;
    let onAbort;
    try {
      await Promise.race([
        this.readyPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            this.#kill('a inicialização excedeu o prazo', child, { silent: true });
            reject(new WorkerStartError(this.name, `a inicialização excedeu ${remaining} ms`, this.#stderrText(), this.#startHint()));
          }, remaining);
        }),
        new Promise((_, reject) => {
          if (!signal) return;
          onAbort = () => {
            this.#kill('chamada cancelada durante a inicialização', child, { silent: true });
            reject(new AbortedError());
          };
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  #startHint() {
    const text = this.#stderrText();
    if (/execution policy|ExecutionPolicy|política de execução|não pode ser carregado|cannot be loaded/i.test(text)) {
      return 'A política de execução do PowerShell bloqueou os scripts locais. Sem alterar nenhuma política, remova a marca de download com: Get-ChildItem -Recurse <pasta do projeto> -Filter *.ps1 | Unblock-File';
    }
    return 'Consulte o log do servidor (pasta logs) e a saída de erro acima.';
  }

  #stderrText() {
    return this.stderrTail.join(' | ').slice(0, 600);
  }

  #onStderr(child, chunk) {
    if (this.child !== child) return;
    const text = chunk.toString('utf8').trim();
    if (!text) return;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      this.stderrTail.push(line.trim().slice(0, 300));
      if (this.stderrTail.length > 12) this.stderrTail.shift();
      this.logger.warn('stderr do worker', { worker: this.name, linha: line.trim().slice(0, 300) });
    }
  }

  #onStdout(child, chunk) {
    if (this.child !== child) return;
    let start = 0;
    for (;;) {
      const idx = chunk.indexOf(10, start);
      if (idx === -1) {
        const rest = chunk.subarray(start);
        if (rest.length) {
          this.partial.push(rest);
          this.partialLen += rest.length;
          if (this.partialLen > MAX_LINE_BYTES) this.#kill('resposta maior que o limite permitido', child);
        }
        return;
      }
      this.partial.push(chunk.subarray(start, idx));
      const line = Buffer.concat(this.partial).toString('utf8').trim();
      this.partial = [];
      this.partialLen = 0;
      this.#onLine(line);
      start = idx + 1;
    }
  }

  #onLine(line) {
    if (!line) return;
    if (!line.startsWith(MARK)) {
      this.logger.debug('saída avulsa do worker', { worker: this.name, linha: line.slice(0, 200) });
      return;
    }
    let msg;
    try {
      msg = JSON.parse(line.slice(MARK.length));
    } catch (e) {
      this.logger.warn('resposta inválida do worker', { worker: this.name, erro: e.message });
      return;
    }
    if (msg.event === 'ready') {
      this.ready = true;
      this.readyInfo = msg;
      this.readyResolve?.(msg);
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    p.settle(msg);
  }

  #onExit(child, code, signal) {
    if (this.child !== child) return;
    const reason = `o processo terminou (código ${code ?? 'n/d'}${signal ? `, sinal ${signal}` : ''})`;
    this.logger.warn('worker terminou', { worker: this.name, code, signal });
    this.child = null;
    this.ready = false;
    this.readyReject?.(new WorkerStartError(this.name, reason, this.#stderrText(), this.#startHint()));
    this.#failPending(new WorkerCrashedError(this.name, reason, this.#stderrText()));
  }

  #failPending(err) {
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.fail(err);
    }
  }

  #kill(reason, child = this.child, { silent = false } = {}) {
    if (!child) return;
    if (this.child === child) {
      this.child = null;
      this.ready = false;
      this.partial = [];
      this.partialLen = 0;
    }
    try {
      child.stdin.destroy();
    } catch {
      /* ignorado */
    }
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignorado */
    }
    if (!silent) this.logger.warn('worker encerrado à força', { worker: this.name, motivo: reason });
    this.readyReject?.(new WorkerCrashedError(this.name, reason));
    this.#failPending(new WorkerCrashedError(this.name, reason));
  }

  // ---------------------------------------------------------------- chamada

  #roundTrip(cmd, args, deadline, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      const child = this.child;
      if (!child) return reject(new WorkerCrashedError(this.name, 'o processo não está em execução'));
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        this.stats.timeouts++;
        return reject(new WorkerTimeoutError(this.name, cmd, timeoutMs));
      }
      const id = ++this.seq;
      let finished = false;
      let timer;
      let onAbort;

      const finish = (fn) => (value) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (onAbort) signal?.removeEventListener('abort', onAbort);
        this.pending.delete(id);
        fn(value);
      };

      timer = setTimeout(() => {
        this.stats.timeouts++;
        finish(reject)(new WorkerTimeoutError(this.name, cmd, timeoutMs));
        this.#kill(`a operação ${cmd} excedeu ${timeoutMs} ms`, child);
      }, remaining);

      if (signal) {
        onAbort = () => {
          finish(reject)(new AbortedError(`A operação ${cmd}`));
          this.#kill(`a operação ${cmd} foi cancelada pelo cliente`, child);
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(id, {
        settle: (msg) => {
          if (msg.ok) finish(resolve)(msg.result);
          else finish(reject)(new RemoteError(this.name, cmd, msg.error));
        },
        fail: (err) => finish(reject)(err),
      });

      try {
        child.stdin.write(toAsciiJson({ id, cmd, args }) + '\n');
      } catch (e) {
        finish(reject)(new WorkerCrashedError(this.name, `falha ao enviar a requisição: ${e.message}`));
      }
    });
  }

  // ---------------------------------------------------------------- ociosidade e encerramento

  #clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  #armIdle() {
    this.#clearIdle();
    if (!this.idleMs || !this.child) return;
    this.idleTimer = setTimeout(() => {
      if (this.mutex.locked) return this.#armIdle();
      this.logger.info('worker encerrado por ociosidade', { worker: this.name });
      this.#graceful();
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  #graceful() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    this.ready = false;
    try {
      child.stdin.write(toAsciiJson({ id: 0, cmd: 'exit', args: {} }) + '\n');
    } catch {
      /* ignorado */
    }
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignorado */
      }
    }, 1500);
    t.unref?.();
  }

  forceKill() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    this.ready = false;
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignorado */
    }
  }

  async shutdown() {
    this.#clearIdle();
    const child = this.child;
    if (!child) return;
    this.#graceful();
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 1600);
      child.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignorado */
    }
  }
}
