#!/usr/bin/env node
// Entrada do servidor MCP winctl. Só usa módulos internos do Node, para que uma falha na partida
// (dependências ausentes, Node antigo, erro ao carregar um módulo) sempre deixe uma mensagem clara
// em stderr e em logs/startup-error.log, em vez de o processo sumir sem explicação.
// IMPORTANTE: nada aqui escreve em stdout, que pertence ao protocolo MCP.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message, detail) {
  const text = `[winctl] ERRO NA PARTIDA: ${message}${detail ? `\n${detail}` : ''}\n`;
  try {
    process.stderr.write(text);
  } catch {
    /* stderr indisponível */
  }
  try {
    const dir = process.env.WINCTL_LOG_DIR || path.join(ROOT, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'startup-error.log'), `${new Date().toISOString()} node ${process.version} (${process.execPath})\n${text}\n`);
  } catch {
    /* pasta sem permissão de escrita */
  }
  process.exitCode = 1;
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 3)) {
  fail(`Node.js ${process.version} é antigo demais; o winctl precisa do Node 20.3 ou mais novo.`, `Executável: ${process.execPath}`);
} else {
  try {
    await import(pathToFileURL(path.join(ROOT, 'src', 'main.js')).href);
  } catch (e) {
    const missing = e?.code === 'ERR_MODULE_NOT_FOUND' && /@modelcontextprotocol|zod/.test(String(e?.message));
    if (missing) {
      fail(
        `As dependências não estão instaladas (${String(e.message).split('\n')[0].slice(0, 300)}).`,
        `Abra o PowerShell na pasta ${ROOT} e rode "npm ci" (ou "npm install"). Depois reinicie o Claude Desktop.`,
      );
    } else {
      fail('não foi possível carregar o servidor.', String(e?.stack ?? e).slice(0, 2000));
    }
  }
}
