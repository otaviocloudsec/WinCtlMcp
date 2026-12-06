import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadConfig, ROOT } from '../../src/config.js';

const noFile = path.join(os.tmpdir(), 'nao-existe-winctl.json');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

test('manifest.json da extensão: campos obrigatórios e só Windows', () => {
  for (const key of ['manifest_version', 'name', 'version', 'description', 'author', 'server']) assert.ok(manifest[key], key);
  assert.equal(manifest.name, 'winctlmcp');
  assert.equal(manifest.server.type, 'node');
  assert.ok(fs.existsSync(path.join(ROOT, manifest.server.entry_point)));
  assert.deepEqual(manifest.compatibility.platforms, ['win32']);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(manifest.version, pkg.version, 'versão do manifest igual à do package.json');
});

test('toda opção da extensão é lida pelo servidor e toda referência existe em user_config', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'config.js'), 'utf8');
  for (const [envName, value] of Object.entries(manifest.server.mcp_config.env)) {
    assert.ok(src.includes(envName), `${envName} não é lido em config.js`);
    const key = /\$\{user_config\.(\w+)\}/.exec(value)?.[1];
    assert.ok(key && manifest.user_config[key], `${envName} aponta para opção inexistente`);
  }
  for (const arg of manifest.server.mcp_config.args) {
    const key = /\$\{user_config\.(\w+)\}/.exec(arg)?.[1];
    if (key) assert.ok(manifest.user_config[key], arg);
  }
});

test('opções da extensão viram configuração e placeholders vazios são ignorados', () => {
  const config = loadConfig(
    {
      WINCTL_CONFIG: noFile,
      WINCTL_READONLY: 'false',
      WINCTL_ENABLE_POWERSHELL: 'true',
      WINCTL_ALLOW_DESTRUCTIVE: '${user_config.allow_destructive}',
      WINCTL_DISABLE_TOOLS: '',
      WINCTL_SCREENSHOT_MAX_DIMENSION: '900',
      WINCTL_LOG_LEVEL: 'valor-invalido',
    },
    [],
  );
  assert.equal(config.readOnly, false);
  assert.equal(config.enablePowerShell, true);
  assert.equal(config.allowDestructive, false);
  assert.deepEqual(config.disabledTools, []);
  assert.equal(config.limits.screenshotDefaultMax, 900);
  assert.equal(config.logLevel, 'info');
});

test('pastas escolhidas na extensão chegam como argumentos e viram fsRoots', () => {
  const first = path.resolve(os.tmpdir(), 'pasta-a');
  const second = path.resolve(os.tmpdir(), 'pasta-b');
  assert.deepEqual(loadConfig({ WINCTL_CONFIG: noFile }, [first, second]).fsRoots, [first, second]);
  assert.deepEqual(loadConfig({ WINCTL_CONFIG: noFile }, ['${user_config.fs_roots}']).fsRoots, []);
  assert.deepEqual(loadConfig({ WINCTL_CONFIG: noFile }, ['relativa', '--flag']).fsRoots, []);
});
