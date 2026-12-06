import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { resolveLaunchTarget, validateArguments, validateWorkingDir } from '../../src/applications/policy.js';
import { PolicyError, ValidationError, NotFoundError } from '../../src/utils/errors.js';

const strict = { allowUnrestrictedLaunch: false };
const loose = { allowUnrestrictedLaunch: true };
const sysroot = process.env.SystemRoot || 'C:\\Windows';

test('apelidos seguros resolvem para o executável', () => {
  assert.equal(resolveLaunchTarget('notepad', strict).target, 'notepad.exe');
  assert.equal(resolveLaunchTarget('Calculadora', strict).kind, 'alias');
  assert.equal(resolveLaunchTarget('bloco-de-notas', strict).target, 'notepad.exe');
});

test('nome curto fora da lista é recusado', () => {
  assert.throws(() => resolveLaunchTarget('cmd', strict), PolicyError);
  assert.throws(() => resolveLaunchTarget('powershell', strict), PolicyError);
  assert.throws(() => resolveLaunchTarget('qualquercoisa', strict), PolicyError);
});

test('URLs: http, https, mailto e ms-settings passam', () => {
  for (const u of ['https://exemplo.com', 'http://localhost:3000/x', 'mailto:a@b.com', 'ms-settings:display']) {
    assert.equal(resolveLaunchTarget(u, strict).kind, 'url', u);
  }
});

test('URLs: esquemas perigosos são recusados', () => {
  for (const u of ['file:///C:/Windows/System32/cmd.exe', 'javascript:alert(1)', 'ms-msdt:/id', 'ftp://x', 'data:text/html,x']) {
    assert.throws(() => resolveLaunchTarget(u, strict), PolicyError, u);
  }
});

test('caminho de unidade (C:\\...) não é confundido com esquema de URL', () => {
  assert.throws(() => resolveLaunchTarget('C:\\caminho\\que\\nao\\existe.exe', strict), NotFoundError);
});

test('caminhos UNC e relativos são recusados', () => {
  assert.throws(() => resolveLaunchTarget('\\\\servidor\\pasta\\a.exe', strict), PolicyError);
  assert.throws(() => resolveLaunchTarget('pasta\\a.exe', strict), ValidationError);
});

test('interpretadores são recusados mesmo com caminho completo e mesmo no modo irrestrito', () => {
  const cmd = path.join(sysroot, 'System32', 'cmd.exe');
  if (!fs.existsSync(cmd)) return;
  assert.throws(() => resolveLaunchTarget(cmd, strict), PolicyError);
  assert.throws(() => resolveLaunchTarget(cmd, loose), PolicyError);
  const ps = path.join(sysroot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(ps)) assert.throws(() => resolveLaunchTarget(ps, loose), PolicyError);
});

test('executável instalado em pasta de programas é aceito', () => {
  const notepad = path.join(sysroot, 'System32', 'notepad.exe');
  if (!fs.existsSync(notepad)) return;
  const r = resolveLaunchTarget(notepad, strict);
  assert.equal(r.kind, 'executable');
  assert.equal(r.processName.toLowerCase(), 'notepad');
});

test('executável fora das pastas de programas é recusado, salvo configuração explícita', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-pol-'));
  try {
    const exe = path.join(tmp, 'app.exe');
    fs.writeFileSync(exe, '');
    assert.throws(() => resolveLaunchTarget(exe, strict, { SystemRoot: sysroot, ProgramFiles: 'C:\\Program Files' }), PolicyError);
    assert.equal(resolveLaunchTarget(exe, loose, {}).kind, 'executable');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('documentos comuns abrem; scripts e instaladores nunca', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-pol-'));
  try {
    const mk = (n) => {
      const p = path.join(tmp, n);
      fs.writeFileSync(p, '');
      return p;
    };
    assert.equal(resolveLaunchTarget(mk('a.txt'), strict).kind, 'document');
    assert.equal(resolveLaunchTarget(mk('a.pdf'), strict).kind, 'document');
    for (const n of ['a.bat', 'a.ps1', 'a.vbs', 'a.msi', 'a.js', 'a.lnk', 'a.dll']) {
      assert.throws(() => resolveLaunchTarget(mk(n), strict), PolicyError, n);
      assert.throws(() => resolveLaunchTarget(mk(n), loose), PolicyError, `${n} (irrestrito)`);
    }
    assert.throws(() => resolveLaunchTarget(mk('a.xyz'), strict), PolicyError);
    assert.equal(resolveLaunchTarget(mk('b.xyz'), loose).kind, 'document');
    assert.equal(resolveLaunchTarget(tmp, strict).kind, 'folder');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('alvo vazio, longo ou com caracteres de controle', () => {
  assert.throws(() => resolveLaunchTarget('', strict), ValidationError);
  assert.throws(() => resolveLaunchTarget('   ', strict), ValidationError);
  assert.throws(() => resolveLaunchTarget('x'.repeat(501), strict), ValidationError);
  assert.throws(() => resolveLaunchTarget('notepad\u0000', strict), ValidationError);
});

test('validateArguments', () => {
  assert.equal(validateArguments(undefined), '');
  assert.equal(validateArguments('--novo'), '--novo');
  assert.throws(() => validateArguments('a\nb'), ValidationError);
  assert.throws(() => validateArguments('x'.repeat(1001)), ValidationError);
  assert.throws(() => validateArguments(42), ValidationError);
});

test('interpretadores comuns em Program Files são recusados, inclusive com versão no nome', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-pol-'));
  try {
    const env = { ProgramFiles: fs.realpathSync.native(tmp) }; // o servidor compara pelo caminho real
    for (const n of ['node.exe', 'python.exe', 'python3.12.exe', 'pythonw.exe', 'git.exe', 'wt.exe', 'java.exe']) {
      const p = path.join(tmp, n);
      fs.writeFileSync(p, '');
      assert.throws(() => resolveLaunchTarget(p, strict, env), PolicyError, n);
      assert.throws(() => resolveLaunchTarget(p, loose, env), PolicyError, `${n} (irrestrito)`);
    }
    const ok = path.join(tmp, 'editor.exe');
    fs.writeFileSync(ok, '');
    assert.equal(resolveLaunchTarget(ok, strict, env).kind, 'executable');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('fluxos alternativos e pontos/espaços finais são recusados', () => {
  assert.throws(() => resolveLaunchTarget('C:\\pasta\\a.txt:oculto', strict), PolicyError);
  assert.throws(() => resolveLaunchTarget(path.join(sysroot, 'System32', 'cmd.exe.'), loose), PolicyError);
  assert.throws(() => resolveLaunchTarget('C:\\pasta\\a.txt ', loose), PolicyError);
});

test('link com nome de documento apontando para script é recusado', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-pol-'));
  try {
    const real = path.join(tmp, 'x.bat');
    fs.writeFileSync(real, '');
    const link = path.join(tmp, 'leia.txt');
    try {
      fs.symlinkSync(real, link);
    } catch {
      return; // sem permissão para criar links neste sistema
    }
    assert.throws(() => resolveLaunchTarget(link, strict), PolicyError);
    assert.throws(() => resolveLaunchTarget(link, loose), PolicyError);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validateArguments com alvo: explorer não recebe argumentos', () => {
  const explorer = resolveLaunchTarget('explorer', strict);
  assert.throws(() => validateArguments('C:\\x.bat', explorer), PolicyError);
  assert.throws(() => validateArguments('C:\\Users', explorer), PolicyError);
  assert.equal(validateArguments('', explorer), '');
});

test('validateArguments com alvo: flags e caminhos que executam outro programa são recusados', () => {
  const app = { target: 'C:\\Program Files\\App\\app.exe', kind: 'executable' };
  for (const a of [
    '--renderer-cmd-prefix="cmd /c calc"', '--gpu-launcher=x', '--utility-cmd-prefix=x', '--no-sandbox',
    '--remote-debugging-port=9222', '--load-extension=C:\\x', '--inspect', 'C:\\temp\\x.ps1', '"C:\\a b\\run.bat"',
    'C:\\tools\\evil.exe --flag', '\\\\servidor\\share\\a.txt',
  ]) {
    assert.throws(() => validateArguments(a, app), PolicyError, a);
  }
  for (const a of ['--novo', 'https://exemplo.com', 'C:\\Users\\voce\\notas.txt', '--config app.json', '-n 5']) {
    assert.equal(validateArguments(a, app), a, a);
  }
});

test('validateWorkingDir', () => {
  assert.equal(validateWorkingDir(''), '');
  assert.equal(validateWorkingDir(os.tmpdir()), path.resolve(os.tmpdir()));
  assert.throws(() => validateWorkingDir('relativa'), ValidationError);
  assert.throws(() => validateWorkingDir('\\\\servidor\\x'), ValidationError);
  assert.throws(() => validateWorkingDir(path.join(os.tmpdir(), 'nao-existe-winctl-xyz')), NotFoundError);
});
