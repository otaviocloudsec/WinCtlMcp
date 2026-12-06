import { z } from '../server/schemas.js';
import { AsyncMutex } from '../utils/mutex.js';
import {
  AbortedError,
  PolicyError,
  ValidationError,
  WorkerCrashedError,
  WorkerTimeoutError,
  WinCtlError,
  describeError,
} from '../utils/errors.js';
import { capText } from '../utils/format.js';

const MAX_TIMEOUT_MS = 120000;
const SLACK_MS = 2000;

/** Resume os argumentos para o log: nunca grava texto digitado, conteúdo de área de transferência ou argumentos de programas. */
export function summarizeArgs(args, redact = []) {
  const out = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (redact.includes(k)) {
      out[k] = typeof v === 'string' ? `<${v.length} caracteres>` : '<omitido>';
    } else if (typeof v === 'string') {
      out[k] = v.length > 120 ? `${v.slice(0, 117)}...` : v;
    } else if (Array.isArray(v)) {
      out[k] = `<lista de ${v.length}>`;
    } else if (v && typeof v === 'object') {
      out[k] = JSON.stringify(v).slice(0, 120);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Cada ferramenta passa por aqui, o que garante, em um único lugar:
 *  - prazo individual (padrão por domínio, ajustável por chamada com timeout_ms);
 *  - cancelamento pelo cliente;
 *  - trava de interação: duas operações de mouse, teclado ou ação de interface nunca se misturam;
 *  - modo somente leitura;
 *  - log com horário, ferramenta, duração e resultado;
 *  - erro de uma ferramenta vira resultado isError, sem afetar as demais.
 */
export function createToolRuntime({ server, config, logger, workers, state }) {
  const interaction = new AsyncMutex();
  const metrics = new Map();
  const registry = [];

  function record(name, ms, ok) {
    const m = metrics.get(name) ?? { calls: 0, errors: 0, totalMs: 0, maxMs: 0, lastMs: 0, lastError: null };
    m.calls++;
    if (!ok) m.errors++;
    m.totalMs += ms;
    m.maxMs = Math.max(m.maxMs, ms);
    m.lastMs = ms;
    metrics.set(name, m);
    return m;
  }

  async function releaseInputs() {
    try {
      const r = await workers.input.call('input.release_all', {}, { timeoutMs: 3000 });
      logger.info('entradas liberadas após falha', { liberadas: r?.released ?? [] });
    } catch (e) {
      logger.warn('não foi possível liberar entradas após falha', { erro: String(e?.message ?? e).slice(0, 200) });
    }
  }

  function normalize(out) {
    if (typeof out === 'string') return { content: [{ type: 'text', text: capText(out) }] };
    if (out?.content) {
      return { ...out, content: out.content.map((c) => (c.type === 'text' ? { ...c, text: capText(c.text) } : c)) };
    }
    throw new Error('A ferramenta retornou um resultado inválido.');
  }

  /**
   * @param spec {name,title,description,shape,annotations,timeout,mutating,exclusive,redact,releaseOnFailure,estimate}
   * @param handler async ({args, call, deadline, timeoutMs, signal, remaining, config}) => string | {content}
   */
  function define(spec, handler) {
    const {
      name, title, description, shape = {}, annotations, timeout,
      mutating = false, exclusive = mutating, redact = [], releaseOnFailure = false, estimate, waitTool = false,
    } = spec;
    if (config.timeouts[timeout] === undefined) throw new Error(`Chave de timeout desconhecida: ${timeout} (${name})`);
    // Ferramentas desativadas (disabledTools / WINCTL_DISABLE_TOOLS) não são enviadas ao modelo: menos tokens por conversa.
    if (config.disabledTools.includes(name)) return;

    const baseTimeout = waitTool ? config.timeouts.wait : config.timeouts[timeout];
    const maxTimeout = waitTool ? config.limits.waitMaxMs : MAX_TIMEOUT_MS;
    const inputSchema = z.strictObject({
      ...shape,
      timeout_ms: z
        .number()
        .int()
        .min(500)
        .max(maxTimeout)
        .optional()
        .describe(`Prazo em ms (padrão ${baseTimeout}, máx. ${maxTimeout})`),
    });
    registry.push({ name, title, mutating, exclusive, timeout, defaultTimeoutMs: baseTimeout });

    server.registerTool(name, { title, description, inputSchema, annotations }, async (args, ctx) => {
      const started = Date.now();
      const signal = ctx?.mcpReq?.signal;
      let release = null;
      try {
        if (mutating && config.readOnly) {
          throw new PolicyError('O servidor está em modo somente leitura.', 'Esta ferramenta altera o estado do computador. Para habilitá-la, remova WINCTL_READONLY da configuração do servidor.');
        }
        let timeoutMs = args.timeout_ms ?? baseTimeout;
        if (estimate) {
          const need = Math.ceil(estimate(args)) + SLACK_MS;
          if (args.timeout_ms === undefined) timeoutMs = Math.min(maxTimeout, Math.max(timeoutMs, need));
          if (need > timeoutMs) {
            throw new ValidationError(
              `A operação levaria cerca de ${need} ms, mais que o prazo de ${timeoutMs} ms.`,
              'Reduza o tamanho da operação ou aumente timeout_ms (máximo 120000).',
            );
          }
        }
        const deadline = started + timeoutMs;
        if (exclusive) release = await interaction.acquire({ deadline, signal, label: name, name: 'interação' });

        const call = (worker, cmd, a = {}, { max } = {}) => {
          const left = deadline - Date.now();
          if (left < 250) throw new WorkerTimeoutError(worker, cmd, timeoutMs);
          return workers[worker].call(cmd, a, { timeoutMs: Math.min(left, max ?? left), signal });
        };
        const out = await handler({ args, call, deadline, timeoutMs, signal, remaining: () => deadline - Date.now(), config });
        const result = normalize(out);
        const ms = Date.now() - started;
        record(name, ms, true);
        logger.info('ferramenta', { tool: name, ms, ok: true, args: summarizeArgs(args, redact) });
        return result;
      } catch (e) {
        const ms = Date.now() - started;
        const m = record(name, ms, false);
        const message = describeError(e);
        m.lastError = message.slice(0, 300);
        const code = e instanceof WinCtlError ? e.code : 'ERRO_INESPERADO';
        logger.warn('ferramenta', { tool: name, ms, ok: false, codigo: code, erro: message.slice(0, 300), args: summarizeArgs(args, redact) });
        if (releaseOnFailure && (e instanceof WorkerTimeoutError || e instanceof WorkerCrashedError || e instanceof AbortedError)) {
          await releaseInputs();
        }
        return { isError: true, content: [{ type: 'text', text: message }] };
      } finally {
        release?.();
      }
    });
  }

  function snapshot() {
    const tools = {};
    for (const [name, m] of metrics) {
      tools[name] = { calls: m.calls, errors: m.errors, avg_ms: Math.round(m.totalMs / m.calls), max_ms: m.maxMs, last_ms: m.lastMs, last_error: m.lastError };
    }
    return tools;
  }

  return { define, registry, snapshot, config, workers, logger, state, interaction };
}
