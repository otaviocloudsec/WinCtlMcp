import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { findPowerShells, pickPowerShell } from '../../src/powershell/index.js';
import { NotFoundError } from '../../src/utils/errors.js';

const PF = 'C:\\Program Files';
const env = { ProgramFiles: PF, SystemRoot: 'C:\\Windows' };

function fakeFs(installed) {
  const files = new Set(installed.map((v) => path.join(PF, 'PowerShell', v, 'pwsh.exe').toLowerCase()));
  return {
    exists: (p) => files.has(p.toLowerCase()),
    readdir: (d) => {
      if (d.toLowerCase() !== path.join(PF, 'PowerShell').toLowerCase()) throw new Error('ENOENT');
      return installed;
    },
  };
}

test('prefere o PowerShell 7 estável mais novo e deixa o 5.1 por último', () => {
  const f = fakeFs(['7-preview', '7']);
  const list = findPowerShells(env, f.exists, f.readdir);
  assert.equal(list[0].label, 'PowerShell 7');
  assert.equal(list.at(-1).kind, 'powershell');
  assert.equal(pickPowerShell('auto', env, f.exists, f.readdir).kind, 'pwsh');
});

test('sem PowerShell 7: auto usa o 5.1; pwsh explícito dá erro claro', () => {
  const f = fakeFs([]);
  assert.equal(pickPowerShell('auto', env, f.exists, f.readdir).label, 'Windows PowerShell 5.1');
  assert.throws(() => pickPowerShell('pwsh', env, f.exists, f.readdir), NotFoundError);
});

test('shell="powershell" sempre usa o Windows PowerShell 5.1', () => {
  const f = fakeFs(['7']);
  assert.equal(pickPowerShell('powershell', env, f.exists, f.readdir).kind, 'powershell');
});
