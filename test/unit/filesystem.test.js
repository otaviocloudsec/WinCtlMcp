import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { resolveFsPath, globToRegExp, isInside } from '../../src/filesystem/policy.js';
import { PolicyError, ValidationError, NotFoundError } from '../../src/utils/errors.js';

// Cada teste usa uma pasta temporária como única raiz permitida.
function sandbox() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-fs-')));
  const config = { fsRoots: [root], allowSensitivePaths: false };
  return { root, config, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('caminhos dentro da raiz são aceitos, inclusive arquivos que ainda não existem', () => {
  const s = sandbox();
  try {
    fs.writeFileSync(path.join(s.root, 'a.txt'), 'x');
    assert.equal(resolveFsPath(path.join(s.root, 'a.txt'), s.config, { mustExist: true }), path.join(s.root, 'a.txt'));
    assert.equal(resolveFsPath(path.join(s.root, 'nova', 'b.txt'), s.config, { access: 'write' }), path.join(s.root, 'nova', 'b.txt'));
  } finally {
    s.done();
  }
});

test('fora da raiz, relativo, UNC e fluxo alternativo são recusados', () => {
  const s = sandbox();
  try {
    assert.throws(() => resolveFsPath(path.join(s.root, '..', 'fora.txt'), s.config), PolicyError);
    assert.throws(() => resolveFsPath('relativo\\a.txt', s.config), ValidationError);
    assert.throws(() => resolveFsPath('\\\\servidor\\share\\a.txt', s.config), PolicyError);
    assert.throws(() => resolveFsPath(path.join(s.root, 'a.txt') + ':oculto', s.config), PolicyError);
    assert.throws(() => resolveFsPath(path.join(s.root, 'a.txt.'), s.config), PolicyError);
    assert.throws(() => resolveFsPath(path.join(s.root, 'nao-existe.txt'), s.config, { mustExist: true }), NotFoundError);
  } finally {
    s.done();
  }
});

test('pastas de credenciais ficam de fora, salvo allowSensitivePaths', () => {
  const s = sandbox();
  try {
    const key = path.join(s.root, '.ssh', 'id_ed25519');
    assert.throws(() => resolveFsPath(key, s.config), PolicyError);
    assert.throws(() => resolveFsPath(path.join(s.root, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'x'), s.config), PolicyError);
    assert.equal(resolveFsPath(key, { ...s.config, allowSensitivePaths: true }), key);
  } finally {
    s.done();
  }
});

test('a própria raiz não pode ser apagada; link para fora da raiz é recusado', () => {
  const s = sandbox();
  const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-out-')));
  try {
    assert.throws(() => resolveFsPath(s.root, s.config, { access: 'delete' }), PolicyError);
    const link = path.join(s.root, 'atalho');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      return; // sem permissão para criar links neste sistema
    }
    assert.throws(() => resolveFsPath(path.join(link, 'a.txt'), s.config), PolicyError);
  } finally {
    s.done();
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('globToRegExp e isInside', () => {
  assert.ok(globToRegExp('*.pdf').test('Relatório.PDF'));
  assert.ok(!globToRegExp('*.pdf').test('a.pdf.exe'));
  assert.ok(globToRegExp('nota-??.txt').test('nota-01.txt'));
  assert.ok(globToRegExp('a+b(1).txt').test('a+b(1).txt'));
  assert.equal(globToRegExp(''), null);
  const b = os.tmpdir();
  assert.ok(isInside(path.join(b, 'a', 'b'), path.join(b, 'a')));
  assert.ok(!isInside(path.join(b, 'ab'), path.join(b, 'a')));
});
