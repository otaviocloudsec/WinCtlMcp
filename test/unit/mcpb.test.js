import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeZip, readZip } from '../../scripts/lib/zip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('zip: ida e volta preserva conteúdo, acentos e CRC', () => {
  const entries = [
    { name: 'manifest.json', data: Buffer.from('{"a":"ação"}') },
    { name: 'src/x.js', data: Buffer.from('x'.repeat(5000)) },
    { name: 'vazio.txt', data: Buffer.alloc(0) },
  ];
  const back = readZip(writeZip(entries));
  assert.deepEqual(back.map((e) => e.name).sort(), ['manifest.json', 'src/x.js', 'vazio.txt']);
  assert.equal(back.find((e) => e.name === 'manifest.json').data.toString('utf8'), '{"a":"ação"}');
});

test('zip: saída determinística', () => {
  const a = [{ name: 'b', data: Buffer.from('2') }, { name: 'a', data: Buffer.from('1') }];
  assert.ok(writeZip(a).equals(writeZip([...a].reverse())));
});

test('zip: CRC corrompido é rejeitado', () => {
  const z = writeZip([{ name: 'a.txt', data: Buffer.from('conteudo') }]);
  z[z.indexOf(Buffer.from('conteudo'))] ^= 0xff;
  assert.throws(() => readZip(z));
});

test('manifest: ícone existe e versões coincidem', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const p = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(m.version, p.version);
  const png = path.join(root, m.icon);
  const b64 = `${png}.b64`;
  assert.ok(fs.existsSync(png) || fs.existsSync(b64), 'icon ausente');
  const bytes = fs.existsSync(png) ? fs.readFileSync(png) : Buffer.from(fs.readFileSync(b64, 'utf8').trim(), 'base64');
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
});
