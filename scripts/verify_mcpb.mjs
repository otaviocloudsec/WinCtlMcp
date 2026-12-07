// Confere que um .mcpb/.dxt é autocontido: extrai numa pasta limpa, sem node_modules do repositório,
// inicia o servidor e faz initialize e tools/list por STDIO.
//   node scripts/verify_mcpb.mjs release/winctlmcp-vX.Y.Z-win32.mcpb
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readZip } from './lib/zip.mjs';

const file = process.argv[2];
if (!file) { console.error('Uso: node scripts/verify_mcpb.mjs <arquivo.mcpb>'); process.exit(2); }

const problems = [];
const ok = (msg) => console.log(`  ok  ${msg}`);
const fail = (msg) => { problems.push(msg); console.log(`  ERRO ${msg}`); };

const entries = readZip(fs.readFileSync(file));
const names = new Set(entries.map((e) => e.name));
console.log(`Verificando ${path.basename(file)} (${entries.length} arquivos)`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-verify-'));
try {
  for (const e of entries) {
    const target = path.resolve(dir, e.name);
    if (!target.startsWith(dir + path.sep)) { fail(`caminho suspeito no zip: ${e.name}`); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data);
  }

  names.has('manifest.json') ? ok('manifest.json na raiz') : fail('manifest.json ausente na raiz');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  names.has(manifest.icon) ? ok(`ícone ${manifest.icon}`) : fail('ícone declarado não está no pacote');
  names.has(manifest.server.entry_point) ? ok(`entry_point ${manifest.server.entry_point}`) : fail('entry_point ausente');
  for (const dep of ['@modelcontextprotocol/server', 'zod']) {
    names.has(`node_modules/${dep}/package.json`) ? ok(`dependência ${dep} incluída`) : fail(`dependência ${dep} ausente`);
  }
  [...names].some((n) => n.includes('node_modules/.bin/')) ? fail('node_modules/.bin presente') : ok('sem node_modules/.bin');
  const nativeExt = /\.(node|dll|exe|so|dylib|wasm|msi)$/i;
  const nativos = [...names].filter((n) => nativeExt.test(n));
  nativos.length ? fail(`binários no pacote: ${nativos.slice(0, 5).join(', ')}`) : ok('sem binários nativos');
  const semBom = entries.filter((e) => e.name.endsWith('.ps1') && !(e.data[0] === 0xef && e.data[1] === 0xbb && e.data[2] === 0xbf));
  semBom.length ? fail(`.ps1 sem BOM UTF-8: ${semBom.map((e) => e.name).join(', ')}`) : ok('todos os .ps1 com BOM UTF-8');
  const vazou = [...names].filter((n) => /(^|\/)(\.env|winctl\.config\.json|logs\/)/.test(n) && !n.startsWith('node_modules/'));
  vazou.length ? fail(`arquivos locais no pacote: ${vazou.join(', ')}`) : ok('sem .env, winctl.config.json ou logs');

  // Handshake real, sem herdar NODE_PATH e com a pasta de trabalho fora do repositório.
  const env = { ...process.env };
  delete env.NODE_PATH;
  const entry = path.join(dir, manifest.server.entry_point);
  const child = spawn(process.execPath, [entry], { cwd: os.tmpdir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '0' } } });
  const waitFor = (id, ms) => new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      const line = out.split('\n').find((l) => l.includes(`"id":${id}`));
      if (line) return resolve(JSON.parse(line));
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 50);
    };
    tick();
  });
  const init = await waitFor(1, 15000);
  if (!init?.result) fail(`initialize sem resposta. stderr: ${err.slice(0, 300)}`);
  else {
    ok(`initialize: ${init.result.serverInfo?.name} ${init.result.serverInfo?.version}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const list = await waitFor(2, 15000);
    const n = list?.result?.tools?.length ?? 0;
    n > 0 ? ok(`tools/list: ${n} ferramentas`) : fail('tools/list vazio ou sem resposta');
  }
  child.kill();
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

if (problems.length) { console.log(`\nFALHOU: ${problems.length} problema(s).`); process.exit(1); }
console.log('\nRESULTADO: pacote autocontido e funcional.');
