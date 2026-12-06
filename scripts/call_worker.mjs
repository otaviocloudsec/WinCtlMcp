// Ferramenta de desenvolvimento: chama um comando de worker diretamente (sem MCP).
// Uso: node scripts/call_worker.mjs <worker> <comando> [json dos argumentos] [timeout em ms]
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/utils/logger.js';
import { createWorkers } from '../src/server/workers.js';

const [worker, cmd, rawArgs = '{}', rawTimeout = '15000'] = process.argv.slice(2);
if (!worker || !cmd) {
  console.error('Uso: node scripts/call_worker.mjs <screen|windows|input|uia> <comando> [json] [timeoutMs]');
  process.exit(2);
}
const config = loadConfig();
const logger = createLogger({ dir: config.logDir, level: 'debug', toStderr: true });
const workers = createWorkers({ config, logger });
const w = workers[worker];
if (!w) {
  console.error(`Worker desconhecido: ${worker}`);
  process.exit(2);
}
const t0 = Date.now();
try {
  let parsed;
  try { parsed = JSON.parse(rawArgs); } catch { parsed = JSON.parse(rawArgs.replace(/'/g, '"')); }
  const res = await w.call(cmd, parsed, { timeoutMs: Number(rawTimeout) });
  const text = JSON.stringify(res, (k, v) => (k === 'data' && typeof v === 'string' && v.length > 120 ? `<base64 ${v.length} chars>` : v), 2);
  console.log(text.length > 6000 ? text.slice(0, 6000) + '\n...[cortado]' : text);
  console.log(`(${Date.now() - t0} ms no total)`);
} catch (e) {
  console.error(`ERRO ${e.name}: ${e.message} ${e.hint ?? ''}`);
  process.exitCode = 1;
} finally {
  await Promise.all(Object.values(workers).map((x) => x.shutdown()));
}
