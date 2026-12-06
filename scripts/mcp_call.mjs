// Ferramenta de desenvolvimento: sobe o servidor por STDIO como um cliente MCP real e executa chamadas.
// Uso:  node scripts/mcp_call.mjs list
//       node scripts/mcp_call.mjs call <ferramenta> [json] [timeoutMs]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [mode = 'list', tool, rawArgs, rawTimeout] = process.argv.slice(2);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'src', 'index.js')],
  cwd: root,
  stderr: 'pipe',
});
const errChunks = [];
transport.stderr?.on('data', (d) => errChunks.push(String(d)));

const client = new Client({ name: 'winctl-dev-client', version: '0.0.1' });
const t0 = Date.now();
try {
  await client.connect(transport);
  console.log(`conectado em ${Date.now() - t0} ms; servidor:`, JSON.stringify(client.getServerVersion?.()));
  if (mode === 'list') {
    const { tools } = await client.listTools();
    console.log(`${tools.length} ferramentas:`);
    for (const t of tools) console.log(`- ${t.name} | ${Object.keys(t.inputSchema?.properties ?? {}).join(', ')}`);
  } else {
    let args = {};
    if (rawArgs) {
      try { args = JSON.parse(rawArgs); } catch { args = JSON.parse(rawArgs.replace(/'/g, '"')); }
    }
    const t1 = Date.now();
    const res = await client.callTool({ name: tool, arguments: args }, { timeout: Number(rawTimeout ?? 60000) });
    console.log(`resposta em ${Date.now() - t1} ms; isError=${Boolean(res.isError)}`);
    for (const c of res.content ?? []) {
      if (c.type === 'text') console.log(c.text);
      else console.log(`[${c.type}] ${c.mimeType ?? ''} ${c.data ? `${c.data.length} chars base64` : ''}`);
    }
  }
} catch (e) {
  console.log('FALHA:', e?.stack ?? e);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
  if (errChunks.length) console.log('--- stderr do servidor ---\n' + errChunks.join('').slice(-3000));
}
