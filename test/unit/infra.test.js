import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncMutex } from '../../src/utils/mutex.js';
import { WorkerBusyError, AbortedError, WinCtlError, ValidationError, describeError } from '../../src/utils/errors.js';
import { loadConfig } from '../../src/config.js';
import { toAsciiJson } from '../../src/server/WorkerClient.js';
import { summarizeArgs } from '../../src/server/toolRuntime.js';
import { createLogger } from '../../src/utils/logger.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- mutex
test('mutex: serializa seções críticas, sem sobreposição e na ordem de chegada', async () => {
  const m = new AsyncMutex();
  const order = [];
  let inside = 0;
  let maxInside = 0;
  const job = async (id, ms) => {
    const release = await m.acquire({ label: id });
    inside++;
    maxInside = Math.max(maxInside, inside);
    order.push(`in${id}`);
    await sleep(ms);
    order.push(`out${id}`);
    inside--;
    release();
  };
  await Promise.all([job(1, 40), job(2, 10), job(3, 10)]);
  assert.equal(maxInside, 1);
  assert.deepEqual(order, ['in1', 'out1', 'in2', 'out2', 'in3', 'out3']);
  assert.equal(m.locked, false);
});

test('mutex: o prazo vence e gera WorkerBusyError sem travar a fila', async () => {
  const m = new AsyncMutex();
  const release = await m.acquire({ label: 'dono' });
  const t0 = Date.now();
  await assert.rejects(m.acquire({ deadline: Date.now() + 80, label: 'espera' }), WorkerBusyError);
  assert.ok(Date.now() - t0 < 600, 'deveria falhar perto do prazo');
  assert.equal(m.waiting, 0);
  release();
  const again = await m.acquire({ deadline: Date.now() + 200 });
  again();
});

test('mutex: cancelamento por AbortSignal remove o aguardante', async () => {
  const m = new AsyncMutex();
  const release = await m.acquire();
  const ac = new AbortController();
  const p = m.acquire({ signal: ac.signal });
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(p, AbortedError);
  assert.equal(m.waiting, 0);
  release();
  assert.equal(m.locked, false);
});

test('mutex: liberar duas vezes é inofensivo', async () => {
  const m = new AsyncMutex();
  const release = await m.acquire();
  release();
  release();
  const r2 = await m.acquire({ deadline: Date.now() + 100 });
  r2();
});

// ---------------------------------------------------------------- erros
test('erros: todos derivam de WinCtlError e têm código e mensagem em português', () => {
  const e = new ValidationError('Valor inválido.', 'Tente de novo.');
  assert.ok(e instanceof WinCtlError);
  assert.ok(e.code);
  const text = describeError(e);
  assert.match(text, /Valor inválido\./);
  assert.match(text, /Tente de novo\./);
});

test('describeError: erro comum não vaza pilha', () => {
  const text = describeError(new Error('falha qualquer'));
  assert.match(text, /falha qualquer/);
  assert.doesNotMatch(text, /\n\s+at /);
});

// ---------------------------------------------------------------- config
test('config: padrões', () => {
  const c = loadConfig({ WINCTL_CONFIG: path.join(os.tmpdir(), 'nao-existe-winctl.json') });
  assert.equal(c.readOnly, false);
  assert.equal(c.allowDestructive, false);
  assert.equal(c.allowUnrestrictedLaunch, false);
  assert.equal(c.timeouts.screen, 10000);
  assert.equal(c.timeouts.input, 5000);
  assert.equal(c.timeouts.windows, 5000);
  assert.equal(c.timeouts.accessibility, 10000);
});

test('config: variáveis de ambiente sobrescrevem e os prazos são limitados', () => {
  const c = loadConfig({
    WINCTL_CONFIG: path.join(os.tmpdir(), 'nao-existe-winctl.json'),
    WINCTL_READONLY: '1',
    WINCTL_ALLOW_DESTRUCTIVE: 'true',
    WINCTL_TIMEOUT_SCREEN_MS: '2500',
    WINCTL_TIMEOUT_INPUT_MS: '1',
    WINCTL_TIMEOUT_WINDOWS_MS: '99999999',
    WINCTL_PREWARM: 'screen, uia',
  });
  assert.equal(c.readOnly, true);
  assert.equal(c.allowDestructive, true);
  assert.equal(c.timeouts.screen, 2500);
  assert.equal(c.timeouts.input, 500);
  assert.equal(c.timeouts.windows, 120000);
  assert.deepEqual(c.prewarm, ['screen', 'uia']);
});

test('config: arquivo JSON mescla e arquivo inválido cai nos padrões', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-cfg-'));
  try {
    const ok = path.join(dir, 'ok.json');
    fs.writeFileSync(ok, JSON.stringify({ timeouts: { screen: 7000 }, readOnly: true }));
    const c = loadConfig({ WINCTL_CONFIG: ok });
    assert.equal(c.timeouts.screen, 7000);
    assert.equal(c.timeouts.input, 5000);
    assert.equal(c.readOnly, true);
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{ isto não é json');
    const d = loadConfig({ WINCTL_CONFIG: bad });
    assert.equal(d.timeouts.screen, 10000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- JSON ASCII para o worker
test('toAsciiJson: só ASCII e ida e volta idêntica (acentos, emoji, aspas, quebras)', () => {
  const v = { texto: 'ação, coração, 日本語, 😀 "aspas" \\ barra\nlinha\ttab', n: 3, lista: ['é', null, true] };
  const s = toAsciiJson(v);
  assert.match(s, /^[\x20-\x7e]*$/);
  assert.deepEqual(JSON.parse(s), v);
});

// ---------------------------------------------------------------- redação de logs
test('summarizeArgs: nunca grava texto digitado nem listas de passos', () => {
  const out = summarizeArgs({ text: 'minha senha secreta 123', steps: [{ op: 'type', text: 'segredo' }], x: 5, nome: 'ok' }, ['text', 'steps']);
  assert.equal(out.text, '<23 caracteres>');
  assert.equal(out.steps, '<omitido>');
  assert.equal(out.x, 5);
  assert.equal(out.nome, 'ok');
  assert.doesNotMatch(JSON.stringify(out), /senha|segredo/);
});

test('summarizeArgs: textos longos são cortados', () => {
  const out = summarizeArgs({ s: 'a'.repeat(500) });
  assert.ok(out.s.length <= 120);
});

// ---------------------------------------------------------------- logger
test('logger: grava JSONL com horário, nível e campos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-log-'));
  try {
    const log = createLogger({ dir, level: 'info', toStderr: false });
    log.info('ferramenta', { tool: 'winctl_x', ms: 12, ok: true });
    log.debug('não deve aparecer', {});
    const lines = fs.readFileSync(log.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].tool, 'winctl_x');
    assert.equal(lines[0].ms, 12);
    assert.equal(lines[0].level, 'info');
    assert.ok(Date.parse(lines[0].ts ?? lines[0].time));
    assert.equal(log.tail(5).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
