// Gera o pacote autocontido para o Claude Desktop (arraste e solte na aba Extensões).
//   node scripts/build_mcpb.mjs [--out=release] [--skip-verify]
// O pacote leva o código, as dependências de produção já instaladas (somente JavaScript) e o ícone.
// Quem instala não precisa de npm, git nem de terminal.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeZip } from './lib/zip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;
const outDir = path.resolve(root, arg('out', 'release'));
const skipVerify = process.argv.includes('--skip-verify');
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (manifest.version !== pkg.version) throw new Error(`Versões diferentes: manifest ${manifest.version} e package ${pkg.version}.`);
// O ícone é versionado em base64 (assets/icon.png.b64) e vira PNG dentro do pacote.
const iconB64 = path.join(root, `${manifest.icon}.b64`);
if (!manifest.icon || !(fs.existsSync(path.join(root, manifest.icon)) || fs.existsSync(iconB64))) throw new Error('manifest.json precisa de "icon" apontando para um PNG ou PNG.b64 existente.');

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-mcpb-'));
const cleanup = () => fs.rmSync(stage, { recursive: true, force: true });
try {
  const copy = (rel) => {
    const from = path.join(root, rel);
    const to = path.join(stage, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
  };
  for (const rel of ['manifest.json', 'package.json', 'package-lock.json', 'LICENSE', 'README.md', 'src']) {
    if (fs.existsSync(path.join(root, rel))) copy(rel);
  }

  const iconOut = path.join(stage, manifest.icon);
  fs.mkdirSync(path.dirname(iconOut), { recursive: true });
  if (fs.existsSync(path.join(root, manifest.icon))) fs.copyFileSync(path.join(root, manifest.icon), iconOut);
  else fs.writeFileSync(iconOut, Buffer.from(fs.readFileSync(iconB64, 'utf8').trim(), 'base64'));
  if (fs.readFileSync(iconOut).subarray(1, 4).toString() !== 'PNG') throw new Error('Ícone inválido: não é PNG.');

  // Dependências de produção, sem scripts de instalação e sem devDependencies.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const ci = spawnSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: stage, encoding: 'utf8', shell: process.platform === 'win32',
  });
  if (ci.status !== 0) throw new Error(`npm ci falhou:\n${ci.stdout}\n${ci.stderr}`);
  fs.rmSync(path.join(stage, 'node_modules', '.bin'), { recursive: true, force: true });
  fs.rmSync(path.join(stage, 'node_modules', '.package-lock.json'), { force: true });

  const chk = spawnSync(process.execPath, [path.join(root, 'scripts', 'check_native.mjs'), `--root=${stage}`], { encoding: 'utf8' });
  process.stdout.write(chk.stdout);
  if (chk.status !== 0) throw new Error('check_native reprovou o conteúdo do pacote.');

  // Coleta de arquivos. Os .ps1 recebem BOM UTF-8: o Windows PowerShell 5.1 lê sem BOM como ANSI e corrompe acentos.
  const entries = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        const name = path.relative(stage, full).split(path.sep).join('/');
        let data = fs.readFileSync(full);
        if (name.endsWith('.ps1') && !(data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf)) data = Buffer.concat([BOM, data]);
        entries.push({ name, data });
      }
    }
  };
  walk(stage);
  if (!entries.some((e) => e.name === 'manifest.json')) throw new Error('manifest.json ausente na raiz do pacote.');

  fs.mkdirSync(outDir, { recursive: true });
  const base = `winctlmcp-v${manifest.version}-win32`;
  const zip = writeZip(entries);
  const mcpb = path.join(outDir, `${base}.mcpb`);
  const dxt = path.join(outDir, `${base}.dxt`);
  fs.writeFileSync(mcpb, zip);
  fs.writeFileSync(dxt, zip);
  const sha = crypto.createHash('sha256').update(zip).digest('hex');
  fs.writeFileSync(path.join(outDir, 'sha256sums.txt'), `${sha}  ${base}.mcpb\n${sha}  ${base}.dxt\n`);
  console.log(`\nPacote: ${mcpb}`);
  console.log(`Tamanho: ${(zip.length / 1048576).toFixed(2)} MiB, ${entries.length} arquivos`);
  console.log(`SHA-256: ${sha}`);

  if (!skipVerify) {
    const v = spawnSync(process.execPath, [path.join(root, 'scripts', 'verify_mcpb.mjs'), mcpb], { stdio: 'inherit' });
    if (v.status !== 0) throw new Error('verify_mcpb reprovou o pacote.');
  }
} finally {
  cleanup();
}
