import { WorkerBusyError, AbortedError } from './errors.js';

/**
 * Exclusão mútua assíncrona com prazo e cancelamento.
 * Usada para (1) serializar chamadas a um mesmo worker e (2) impedir que duas
 * operações de interação (mouse, teclado, ações de UI) se misturem.
 */
export class AsyncMutex {
  #holder = null;
  #locked = false;
  #queue = [];

  get locked() {
    return this.#locked;
  }

  get holder() {
    return this.#holder;
  }

  get waiting() {
    return this.#queue.length;
  }

  /**
   * @param {{deadline?: number, signal?: AbortSignal, label?: string, name?: string}} opts
   * @returns {Promise<() => void>} função de liberação
   */
  acquire({ deadline = Infinity, signal, label = '', name = 'recurso' } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new AbortedError());
      const startedAt = Date.now();
      let released = false;

      const release = () => {
        if (released) return;
        released = true;
        this.#holder = null;
        this.#locked = false;
        const next = this.#queue.shift();
        if (next) next.grant();
      };

      const grant = () => {
        this.#locked = true;
        this.#holder = label;
        resolve(release);
      };

      if (!this.#locked) return grant();

      const entry = { grant: null, timer: null, onAbort: null };
      const cleanup = () => {
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.onAbort) signal?.removeEventListener('abort', entry.onAbort);
        const i = this.#queue.indexOf(entry);
        if (i >= 0) this.#queue.splice(i, 1);
      };
      entry.grant = () => {
        cleanup();
        grant();
      };
      if (Number.isFinite(deadline)) {
        const remaining = Math.max(1, deadline - Date.now());
        entry.timer = setTimeout(() => {
          cleanup();
          reject(new WorkerBusyError(name, this.#holder, Date.now() - startedAt));
        }, remaining);
      }
      if (signal) {
        entry.onAbort = () => {
          cleanup();
          reject(new AbortedError());
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.#queue.push(entry);
    });
  }
}
