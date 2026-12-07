// Verifica que as dependências instaladas NÃO trazem código nativo nem executáveis de terceiros.
// O Smart App Control bloqueia binários sem reputação; este projeto só pode depender de JavaScript puro.
//   node scripts/check_native.mjs          -> relatório legível; código de saída 1 se achar algo
//   node scripts/check_native.mjs --json   -> relatório em JSON
//   node scripts/check_native.mjs --root=PASTA -> examina o node_modules de outra pasta (usado ao empacotar o .mcpb)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootArg = process.argv.find((a) => a.startsWith('--root='));
const root = rootArg
  ? path.resolve(rootArg.slice('--root='.length))
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(root, 'node_modules');
const asJson = process.argv.includes('--json');

const NATIVE_EXT = new Set(['.node', '.dll', '.exe', '.pyd', '.so', '.dylib', '.sys', '.ocx', '.msi', '.msix', '.appx', '.scr', '.cpl', '.com', '.lib', '.a', '.wasm']);
const SHIM_EXT = new Set(['.cmd', '.bat', '.ps1']);

const findings = { native_by_extension: [], native_by_header: [], shims: [], install_scripts: [], packages: [] };
let files = 0;

function isPE(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(2);
    const n = fs.readSync(fd, b, 0, 2, 0);
    return n === 2 && b[0] === 0x4d && b[1] === 0x5a; // "MZ"
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(full);
    } else if (e.isFile()) {
      files++;
      const ext = path.extname(e.name).toLowerCase();
      const rel = path.relative(root, full);
      if (NATIVE_EXT.has(ext)) findings.native_by_extension.push(rel);
      else if (SHIM_EXT.has(ext) && rel.includes(`${path.sep}.bin${path.sep}`)) findings.shims.push(rel);
      else if (isPE(full)) findings.native_by_header.push(rel);
    }
  }
}

if (!fs.existsSync(nm)) {
  console.error('node_modules não existe. Rode "npm ci" primeiro.');
  process.exit(2);
}
walk(nm);

// Pacotes instalados e scripts de instalação (preinstall/install/postinstall podem baixar binários)
const lockPath = path.join(root, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  for (const [p, meta] of Object.entries(lock.packages ?? {})) {
    if (!p) continue;
    findings.packages.push(`${p.replace(/^node_modules\//, '')}@${meta.version}`);
    if (meta.hasInstallScript) findings.install_scripts.push(p);
  }
}

const bad = findings.native_by_extension.length + findings.native_by_header.length + findings.install_scripts.length;
const report = {
  ok: bad === 0,
  files_scanned: files,
  packages: findings.packages.length,
  native_by_extension: findings.native_by_extension,
  native_by_header: findings.native_by_header,
  install_scripts: findings.install_scripts,
  npm_shims_ignored: findings.shims.length,
};

if (asJson) {
  console.log(JSON.stringify({ ...report, package_list: findings.packages }, null, 2));
} else {
  console.log(`Arquivos examinados em node_modules: ${files}`);
  console.log(`Pacotes no package-lock.json: ${findings.packages.length}`);
  console.log(`Binários por extensão (.node .dll .exe .pyd .so .wasm ...): ${findings.native_by_extension.length}`);
  console.log(`Executáveis do Windows por cabeçalho (MZ) com outra extensão: ${findings.native_by_header.length}`);
  console.log(`Pacotes com script de instalação: ${findings.install_scripts.length}`);
  console.log(`Atalhos .cmd/.ps1 do npm em node_modules/.bin (não são carregados pelo servidor): ${findings.shims.length}`);
  for (const f of [...findings.native_by_extension, ...findings.native_by_header].slice(0, 30)) console.log(`  ENCONTRADO: ${f}`);
  for (const f of findings.install_scripts) console.log(`  SCRIPT DE INSTALAÇÃO: ${f}`);
  console.log(report.ok ? 'RESULTADO: OK, somente JavaScript e dados.' : 'RESULTADO: FALHOU, há código nativo ou scripts de instalação.');
}
process.exit(report.ok ? 0 : 1);
