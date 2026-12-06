// Infraestrutura dos testes de integração: cliente MCP real sobre STDIO, janela de teste (fixture), relatório.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ relatório
export class Report {
  constructor() {
    this.stages = [];
    this.current = null;
    this.startedAt = new Date();
  }

  stage(n, title) {
    this.current = { n, title, checks: [], notes: [] };
    this.stages.push(this.current);
    console.log(`\n=== Estágio ${n}: ${title}`);
  }

  check(name, ok, detail = '') {
    const status = ok ? 'PASSOU' : 'FALHOU';
    this.current.checks.push({ name, status, detail: String(detail) });
    console.log(`  [${status}] ${name}${detail ? `  (${detail})` : ''}`);
    return ok;
  }

  skip(name, why) {
    this.current.checks.push({ name, status: 'IGNORADO', detail: why });
    console.log(`  [IGNORADO] ${name}  (${why})`);
  }

  note(text) {
    this.current.notes.push(text);
    console.log(`  nota: ${text}`);
  }

  get failed() {
    return this.stages.flatMap((s) => s.checks).filter((c) => c.status === 'FALHOU');
  }

  totals() {
    const all = this.stages.flatMap((s) => s.checks);
    return {
      total: all.length,
      passed: all.filter((c) => c.status === 'PASSOU').length,
      failed: all.filter((c) => c.status === 'FALHOU').length,
      skipped: all.filter((c) => c.status === 'IGNORADO').length,
    };
  }

  toMarkdown(meta = {}) {
    const t = this.totals();
    const lines = [
      '# Relatório dos testes de integração (gerado automaticamente)',
      '',
      `Início: ${this.startedAt.toISOString()} | Fim: ${new Date().toISOString()}`,
      ...Object.entries(meta).map(([k, v]) => `${k}: ${v}`),
      '',
      `Resultado: ${t.passed} passaram, ${t.failed} falharam, ${t.skipped} ignoradas, de ${t.total} verificações.`,
      '',
    ];
    for (const s of this.stages) {
      lines.push(`## Estágio ${s.n}: ${s.title}`, '');
      for (const c of s.checks) lines.push(`- [${c.status}] ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
      for (const n of s.notes) lines.push(`- nota: ${n}`);
      lines.push('');
    }
    return lines.join('\n');
  }
}

// ------------------------------------------------------------------ cliente MCP
export async function startServer({ env = {}, logDir } = {}) {
  const stderrChunks = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'index.js')],
    cwd: ROOT,
    env: { ...process.env, ...env, ...(logDir ? { WINCTL_LOG_DIR: logDir } : {}) },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (d) => stderrChunks.push(String(d)));
  const client = new Client({ name: 'winctl-integration-test', version: '1.0.0' });
  const t0 = Date.now();
  await client.connect(transport);
  const connectMs = Date.now() - t0;
  return {
    client,
    transport,
    connectMs,
    pid: transport.pid,
    stderr: () => stderrChunks.join(''),
    async close() {
      const t = Date.now();
      await client.close().catch(() => {});
      return Date.now() - t;
    },
  };
}

/** Chama uma ferramenta e normaliza o resultado. Nunca lança: falhas de transporte viram isError. */
export async function call(client, name, args = {}, { timeout = 60000, signal } = {}) {
  const t0 = Date.now();
  try {
    const res = await client.callTool({ name, arguments: args }, { timeout, signal });
    const content = res.content ?? [];
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const image = content.find((c) => c.type === 'image');
    return { ms: Date.now() - t0, isError: Boolean(res.isError), text, content, image, raw: res };
  } catch (e) {
    return { ms: Date.now() - t0, isError: true, transportError: true, text: String(e?.message ?? e), content: [], raw: null };
  }
}

export function json(result) {
  try {
    return JSON.parse(result.text);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ janela de teste (fixture WPF)
export class Fixture {
  constructor() {
    this.log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-fixture-')), 'events.jsonl');
    this.child = null;
    this.hwnd = null;
    this.pid = null;
  }

  async start({ x = 200, y = 100, timeoutMs = 25000 } = {}) {
    this.child = spawn(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-NoLogo', '-Sta', '-WindowStyle', 'Hidden', '-File', path.join(ROOT, 'test', 'fixture', 'Fixture.ps1'), '-LogPath', this.log, '-X', String(x), '-Y', String(y)],
      { stdio: 'ignore', windowsHide: true },
    );
    const ev = await this.waitFor((e) => e.type === 'ready', timeoutMs);
    if (!ev) throw new Error('A janela de teste não ficou pronta a tempo.');
    this.hwnd = ev.hwnd;
    this.pid = ev.pid;
    return ev;
  }

  events() {
    try {
      return fs
        .readFileSync(this.log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  }

  mark() {
    return this.events().length;
  }

  /** Eventos posteriores à marca. */
  since(mark) {
    return this.events().slice(mark);
  }

  async waitFor(pred, timeoutMs = 4000, from = 0) {
    const end = Date.now() + timeoutMs;
    do {
      const found = this.events().slice(from).find(pred);
      if (found) return found;
      await sleep(60);
    } while (Date.now() < end);
    return null;
  }

  async stop() {
    try {
      this.child?.kill();
    } catch {
      /* ignorado */
    }
    await sleep(300);
    try {
      fs.rmSync(path.dirname(this.log), { recursive: true, force: true });
    } catch {
      /* ignorado */
    }
  }
}

// ------------------------------------------------------------------ PNG (decodificador mínimo, só para provar que a imagem não é vazia)
export function pngInfo(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], interlace: buf[28] };
}

export function pngStats(buf) {
  const info = pngInfo(buf);
  if (!info || info.bitDepth !== 8 || info.interlace !== 0 || ![2, 6].includes(info.colorType)) return { ...info, decoded: false };
  const idat = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = info.colorType === 6 ? 4 : 3;
  const stride = info.width * bpp;
  const out = Buffer.alloc(stride * info.height);
  for (let y = 0; y < info.height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[dst + i - bpp] : 0;
      const b = y > 0 ? out[dst - stride + i] : 0;
      const c = i >= bpp && y > 0 ? out[dst - stride + i - bpp] : 0;
      let v = raw[src + i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + i] = v & 255;
    }
  }
  const colors = new Set();
  let lum = 0;
  let near = 0;
  let n = 0;
  const step = Math.max(1, Math.floor((info.width * info.height) / 40000));
  for (let p = 0; p < info.width * info.height; p += step) {
    const o = p * bpp;
    const r = out[o + 2 - 2];
    const g = out[o + 1];
    const b = out[o + 2];
    // GDI+ grava RGB(A) na ordem do PNG (R, G, B), então não há troca de canais aqui.
    colors.add((r << 16) | (g << 8) | b);
    lum += 0.299 * r + 0.587 * g + 0.114 * b;
    if (r > 235 && g > 235 && b > 235) near++;
    n++;
  }
  return { ...info, decoded: true, distinctColors: colors.size, meanLuminance: lum / n, whiteFraction: near / n, samples: n };
}

// ------------------------------------------------------------------ PowerShell independente (verificações que não passam pelo servidor)
export function runPowerShell(script, timeoutMs = 30000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-NoLogo', '-EncodedCommand', encoded], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { status: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}
