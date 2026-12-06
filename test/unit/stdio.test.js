import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../../src/config.js';

function nextLine(child, queue, waiters) {
  if (queue.length) return Promise.resolve(queue.shift());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tempo esgotado esperando resposta STDIO')), 5000);
    waiters.push((line) => {
      clearTimeout(timer);
      resolve(line);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

test('STDIO tolera sondagem de compatibilidade e conclui initialize legado', async () => {
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-stdio-test-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, WINCTL_CONFIG: path.join(logDir, 'missing.json'), WINCTL_LOG_DIR: logDir },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const queue = [];
  const waiters = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    for (;;) {
      const end = buffer.indexOf('\n');
      if (end < 0) break;
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const waiter = waiters.shift();
      if (waiter) waiter(line);
      else queue.push(line);
    }
  });

  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} })}\n`);
    const probe = JSON.parse(await nextLine(child, queue, waiters));
    assert.equal(probe.id, 1);
    assert.equal(probe.error?.code, -32601);

    child.stdin.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'stdio-compatibility-test', version: '1.0.0' },
      },
    })}\n`);
    const initialized = JSON.parse(await nextLine(child, queue, waiters));
    assert.equal(initialized.id, 2);
    assert.equal(initialized.result?.protocolVersion, '2025-11-25');
    assert.equal(initialized.result?.serverInfo?.name, 'winctl');
  } finally {
    child.stdin.end();
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(logDir, { recursive: true, force: true });
  }
});
