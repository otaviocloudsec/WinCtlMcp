import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCombo, describeCombo, assertAllowed, assertHoldAllowed, modifiersToCombo, toWorkerCombo, KEY_NAMES } from '../../src/input/keys.js';
import { ValidationError, PolicyError } from '../../src/utils/errors.js';

test('parseCombo: tecla simples', () => {
  const c = parseCombo('enter');
  assert.equal(c.length, 1);
  assert.equal(c[0].vk, 0x0d);
});

test('parseCombo: modificadores vêm primeiro, mesmo escritos depois', () => {
  const c = parseCombo('s+ctrl+shift');
  assert.deepEqual(c.map((k) => k.name), ['ctrl', 'shift', 's']);
});

test('parseCombo: aceita maiúsculas, espaços e sinônimos', () => {
  assert.equal(describeCombo(parseCombo(' CTRL + Escape ')), 'ctrl+escape');
  assert.equal(parseCombo('control+c')[0].vk, 0x11);
});

test('parseCombo: "plus" e "ctrl++"', () => {
  assert.equal(parseCombo('plus')[0].vk, 0xbb);
  assert.deepEqual(parseCombo('ctrl++').map((k) => k.vk), [0x11, 0xbb]);
});

test('parseCombo: teclas estendidas marcadas', () => {
  assert.equal(parseCombo('delete')[0].ext, true);
  assert.equal(parseCombo('left')[0].ext, true);
  assert.equal(parseCombo('a')[0].ext, false);
});

test('parseCombo: f1 a f24 e teclado numérico', () => {
  assert.equal(parseCombo('f1')[0].vk, 0x70);
  assert.equal(parseCombo('f24')[0].vk, 0x87);
  assert.equal(parseCombo('num5')[0].vk, 0x65);
});

test('parseCombo: tecla desconhecida e entradas inválidas geram ValidationError', () => {
  assert.throws(() => parseCombo('ctrl+bananas'), ValidationError);
  assert.throws(() => parseCombo(''), ValidationError);
  assert.throws(() => parseCombo(null), ValidationError);
  assert.throws(() => parseCombo('a+b+c+d+e+f+g'), ValidationError);
});

test('assertAllowed: Alt+F4 e Win+L bloqueados por padrão', () => {
  assert.throws(() => assertAllowed(parseCombo('alt+f4'), { allowDestructive: false }), PolicyError);
  assert.throws(() => assertAllowed(parseCombo('win+l'), { allowDestructive: false }), PolicyError);
});

test('assertAllowed: Win+R e Win+X bloqueados por padrão', () => {
  assert.throws(() => assertAllowed(parseCombo('win+r'), { allowDestructive: false }), PolicyError);
  assert.throws(() => assertAllowed(parseCombo('win+x'), { allowDestructive: false }), PolicyError);
  assert.doesNotThrow(() => assertAllowed(parseCombo('win+r'), { allowDestructive: true }));
});

test('assertHoldAllowed: segurar Win é bloqueado por padrão; outras teclas passam', () => {
  assert.throws(() => assertHoldAllowed(parseCombo('win'), { allowDestructive: false }), PolicyError);
  assert.throws(() => assertHoldAllowed(parseCombo('ctrl+win'), { allowDestructive: false }), PolicyError);
  assert.doesNotThrow(() => assertHoldAllowed(parseCombo('shift'), { allowDestructive: false }));
  assert.doesNotThrow(() => assertHoldAllowed(parseCombo('win'), { allowDestructive: true }));
});

test('assertAllowed: combinações comuns passam; destrutivas passam quando liberadas', () => {
  assert.doesNotThrow(() => assertAllowed(parseCombo('ctrl+c'), { allowDestructive: false }));
  assert.doesNotThrow(() => assertAllowed(parseCombo('alt+tab'), { allowDestructive: false }));
  assert.doesNotThrow(() => assertAllowed(parseCombo('alt+f4'), { allowDestructive: true }));
});

test('modifiersToCombo: remove duplicados e devolve só vk/ext', () => {
  const c = modifiersToCombo(['ctrl', 'ctrl', 'shift']);
  assert.deepEqual(c, [{ vk: 0x11, ext: false }, { vk: 0x10, ext: false }]);
  assert.deepEqual(modifiersToCombo(undefined), []);
});

test('toWorkerCombo: só vk e ext (sem nome)', () => {
  assert.deepEqual(toWorkerCombo(parseCombo('ctrl+a')), [{ vk: 0x11, ext: false }, { vk: 0x41, ext: false }]);
});

test('KEY_NAMES contém as teclas documentadas', () => {
  for (const k of ['enter', 'esc', 'tab', 'space', 'backspace', 'delete', 'home', 'end', 'pageup', 'pagedown', 'ctrl', 'shift', 'alt', 'win']) {
    assert.ok(KEY_NAMES.includes(k), `falta ${k}`);
  }
});
