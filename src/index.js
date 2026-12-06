#!/usr/bin/env node
// Ponto de entrada do servidor MCP winctl (transporte STDIO).
// IMPORTANTE: nada aqui escreve em stdout, que pertence ao protocolo MCP. Logs vão para arquivo e stderr.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { loadConfig, VERSION } from './config.js';
import { createLogger } from './utils/logger.js';
import { createWorkers } from './server/workers.js';
import { createServer } from './server/createServer.js';

const config = loadConfig();
const logger = createLogger({ dir: config.logDir, level: config.logLevel });
const workers = createWorkers({ config, logger });
const state = { startedAt: Date.now() };

logger.info('servidor iniciando', { versao: VERSION, node: process.version, pid: process.pid, somenteLeitura: config.readOnly });

// Use o transporte STDIO direto para manter compatibilidade com clientes que
// não completam a sondagem moderna server/discover antes do initialize legado.
// O serveStdio do SDK 2.x faz essa sondagem automaticamente e pode fazer
// clientes antigos encerrarem o processo antes de concluir o handshake.
const transport = new StdioServerTransport();
transport.onerror = (e) => logger.warn('erro do protocolo MCP', { erro: String(e?.message ?? e).slice(0, 300) });
const server = createServer({ config, logger, workers, state });
await server.connect(transport);
const handle = { close: () => server.close() };

// Aquecimento opcional (WINCTL_PREWARM=screen,uia): inicia os processos auxiliares em segundo plano para a primeira chamada ser rápida.
for (const name of config.prewarm) {
  if (workers[name]) workers[name].call('core.ping', {}, { timeoutMs: config.workerStartTimeoutMs }).catch((e) => logger.warn('aquecimento falhou', { worker: name, erro: String(e?.message ?? e).slice(0, 200) }));
}

let closing = false;
async function shutdown(reason, code = 0) {
  if (closing) return;
  closing = true;
  logger.info('encerrando', { motivo: reason });
  const guard = setTimeout(() => process.exit(code), 4000);
  guard.unref?.();
  try {
    await handle.close();
  } catch {
    /* ignorado */
  }
  await Promise.allSettled(Object.values(workers).map((w) => w.shutdown()));
  logger.info('encerrado');
  process.exit(code);
}

// O cliente fechou a conexão (stdin chegou ao fim): encerra de forma limpa, sem deixar PowerShell órfão.
process.stdin.on('end', () => void shutdown('stdin encerrado pelo cliente'));
process.stdin.on('close', () => void shutdown('stdin fechado'));
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  try {
    process.on(sig, () => void shutdown(`sinal ${sig}`));
  } catch {
    /* sinal inexistente nesta plataforma */
  }
}

// Uma falha inesperada em uma chamada não pode derrubar as demais ferramentas: registra e segue.
process.on('uncaughtException', (e) => logger.error('exceção não tratada', { erro: String(e?.stack ?? e).slice(0, 800) }));
process.on('unhandledRejection', (e) => logger.error('promessa rejeitada sem tratamento', { erro: String(e?.stack ?? e).slice(0, 800) }));

// Último recurso: se o processo sair por qualquer caminho, os PowerShell filhos são encerrados.
process.on('exit', () => {
  for (const w of Object.values(workers)) w.forceKill();
});
