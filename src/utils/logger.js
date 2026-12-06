import fs from 'node:fs';
import path from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Logger em arquivo (uma linha JSON por evento) com rotação por tamanho.
 * Nunca escreve em stdout, que pertence ao protocolo MCP. Avisos e erros também vão para stderr,
 * onde o Claude Desktop os registra no log do servidor.
 */
export function createLogger({ dir, level = 'info', maxBytes = 5 * 1024 * 1024, keep = 5, toStderr = true }) {
  const min = LEVELS[level] ?? LEVELS.info;
  let file = path.join(dir, 'winctl.log');
  let size = 0;
  let enabled = true;

  try {
    fs.mkdirSync(dir, { recursive: true });
    try {
      size = fs.statSync(file).size;
    } catch {
      size = 0;
    }
  } catch {
    enabled = false;
  }

  function rotate() {
    try {
      for (let i = keep - 1; i >= 1; i--) {
        const from = `${file}.${i}`;
        const to = `${file}.${i + 1}`;
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
      fs.renameSync(file, `${file}.1`);
      const oldest = `${file}.${keep + 1}`;
      if (fs.existsSync(oldest)) fs.rmSync(oldest, { force: true });
      size = 0;
    } catch {
      /* rotação é melhor esforço */
    }
  }

  function write(lvl, msg, extra) {
    if ((LEVELS[lvl] ?? 0) < min) return;
    const rec = { ts: new Date().toISOString(), level: lvl, msg, ...(extra ?? {}) };
    const line = JSON.stringify(rec) + '\n';
    if (enabled) {
      try {
        fs.appendFileSync(file, line);
        size += Buffer.byteLength(line);
        if (size > maxBytes) rotate();
      } catch {
        enabled = false;
      }
    }
    if (toStderr && (LEVELS[lvl] ?? 0) >= LEVELS.warn) {
      process.stderr.write(`[winctl] ${lvl} ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}\n`);
    }
  }

  function tail(n = 50) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split('\n').filter(Boolean);
      return lines.slice(-n);
    } catch {
      return [];
    }
  }

  return {
    file,
    debug: (m, e) => write('debug', m, e),
    info: (m, e) => write('info', m, e),
    warn: (m, e) => write('warn', m, e),
    error: (m, e) => write('error', m, e),
    tail,
  };
}
