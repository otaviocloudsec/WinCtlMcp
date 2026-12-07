import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Regressão de codificação: o Windows PowerShell 5.1 lê scripts sem BOM como ANSI e estraga os acentos
// (os acentos viram caracteres sem sentido). Estes testes impedem que isso volte, em qualquer um dos dois runtimes.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const IS_WIN = process.platform === 'win32';
const SKIP_DIRS = new Set(['node_modules', 'logs', 'backups', '.git']);
const MOJIBAKE = /\u00c3[\u0080-\u00bf]|\u00e2\u20ac|\ufffd/;

function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, exts, out);
    else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(full);
  }
  return out;
}

const rel = (f) => path.relative(ROOT, f).replaceAll('\\', '/');
const ps1Files = walk(ROOT, ['.ps1']);

test('existem scripts .ps1 no projeto', () => {
  assert.ok(ps1Files.length >= 10, `encontrados ${ps1Files.length}`);
});

test('todo .ps1 começa com BOM UTF8 (exigido pelo Windows PowerShell 5.1)', () => {
  const sem = ps1Files.filter((f) => {
    const b = fs.readFileSync(f);
    return !(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf);
  });
  assert.deepEqual(sem.map(rel), [], 'arquivos .ps1 sem BOM');
});

test('arquivos de texto do projeto são UTF8 válido e sem texto corrompido', () => {
  const files = walk(ROOT, ['.js', '.mjs', '.json', '.md', '.ps1']);
  const dec = new TextDecoder('utf-8', { fatal: true });
  const ruins = [];
  for (const f of files) {
    try {
      const text = dec.decode(fs.readFileSync(f));
      if (MOJIBAKE.test(text.replace(/^\ufeff/, ''))) ruins.push(`${rel(f)} (texto corrompido)`);
    } catch {
      ruins.push(`${rel(f)} (UTF8 inválido)`);
    }
  }
  assert.deepEqual(ruins, []);
});

const CHECK_PS = [
  'param([string]$List)',
  '$files = @(Get-Content -LiteralPath $List)',
  '$rx = [regex]::new("[\\u00C3][\\u0080-\\u00BF]|\\u00E2\\u20AC")',
  'foreach ($f in $files) {',
  '  $t = $null; $e = $null',
  '  $null = [System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$t, [ref]$e)',
  '  $bad = 0; $acc = 0',
  '  foreach ($tok in $t) {',
  '    $k = [string]$tok.Kind',
  "    if ($k -in 'StringLiteral','StringExpandable','HereStringLiteral','HereStringExpandable') {",
  '      $v = [string]$tok.Value',
  '      if ($rx.IsMatch($v)) { $bad++ }',
  '      if ($v -cmatch "[\\u00E0-\\u00FC]") { $acc++ }',
  '    }',
  '  }',
  '  [Console]::Out.WriteLine(("{0}|{1}|{2}|{3}" -f $f, $e.Count, $bad, $acc))',
  '}',
].join('\r\n');

function findRuntimes() {
  const sysroot = process.env.SystemRoot || 'C:\\Windows';
  const la = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const v51 = path.join(sysroot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const pwshCandidates = [
    path.join(pf, 'PowerShell', '7', 'pwsh.exe'),
    la && path.join(la, 'Microsoft', 'WindowsApps', 'Microsoft.PowerShell_8wekyb3d8bbwe', 'pwsh.exe'),
    la && path.join(la, 'Microsoft', 'WindowsApps', 'pwsh.exe'),
  ].filter(Boolean);
  // O alias do pwsh instalado pela loja (WindowsApps) não passa em stat, só em lstat.
  const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
  return { v51: exists(v51) ? v51 : null, pwsh: pwshCandidates.find(exists) ?? null };
}
const RT = IS_WIN ? findRuntimes() : { v51: null, pwsh: null };

function checkWith(exe) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-enc-'));
  try {
    const script = path.join(tmp, 'check.ps1');
    fs.writeFileSync(script, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CHECK_PS, 'utf8')]));
    const list = path.join(tmp, 'lista.txt');
    fs.writeFileSync(list, ps1Files.join('\r\n'), 'utf8');
    const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-NoLogo', '-File', script, list], { encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.equal(r.status, 0, `código ${r.status}: ${r.stderr}`);
    return r.stdout.split(/\r?\n/).filter(Boolean).map((l) => {
      const [f, erros, ruins, acentos] = l.split('|');
      return { f: rel(f), erros: Number(erros), ruins: Number(ruins), acentos: Number(acentos) };
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

for (const [label, key] of [['Windows PowerShell 5.1', 'v51'], ['PowerShell 7', 'pwsh']]) {
  test(`${label} lê os .ps1 sem erro de sintaxe e sem acento corrompido`, { skip: !RT[key] && `${label} não encontrado neste computador` }, () => {
    const rows = checkWith(RT[key]);
    assert.equal(rows.length, ps1Files.length);
    assert.deepEqual(rows.filter((r) => r.erros > 0), [], 'erros de sintaxe');
    assert.deepEqual(rows.filter((r) => r.ruins > 0), [], 'texto corrompido (mojibake)');
    assert.ok(rows.some((r) => r.acentos > 0), 'nenhum texto acentuado foi examinado');
  });
}
test('childEnv remove PSModulePath (qualquer caixa) e preserva o resto', async () => {
  const { childEnv } = await import('../../src/utils/childEnv.js');
  process.env.PSModulePath = 'C:\\x';
  const e = childEnv({ A: '1' });
  assert.equal(Object.keys(e).some((k) => k.toLowerCase() === 'psmodulepath'), false);
  assert.equal(e.A, '1');
  assert.ok(e.PATH || e.Path);
  delete process.env.PSModulePath;
});
