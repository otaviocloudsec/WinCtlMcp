/** Formatação compacta das respostas: texto curto e denso poupa o contexto do modelo. */

export const text = (s) => ({ content: [{ type: 'text', text: String(s) }] });
export const asJson = (o) => text(JSON.stringify(o));

export function clip(s, n = 120) {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

const hasRect = (o) => o && Number.isFinite(o.w ?? o.width) && Number.isFinite(o.x) && (o.w ?? o.width) > 0;

export function rectText(o) {
  if (!hasRect(o)) return 'sem retângulo';
  return `${o.w ?? o.width}x${o.h ?? o.height} em (${o.x},${o.y})`;
}

export function windowLine(w) {
  const flags = [w.state];
  if (w.foreground) flags.push('PRIMEIRO PLANO');
  if (!w.visible) flags.push('oculta');
  return `hwnd=${w.hwnd} | ${flags.join(' | ')} | ${w.process || '?'} (pid ${w.pid}) | ${rectText(w)} | "${clip(w.title, 100)}"`;
}

export function uiNodeLine(n) {
  const flags = [];
  if (!n.enabled) flags.push('desabilitado');
  if (n.offscreen) flags.push('fora da tela');
  if (n.focused) flags.push('foco');
  const pats = n.patterns?.length ? ` {${n.patterns.join(',')}}` : '';
  const id = n.id ? ` id=${clip(n.id, 40)}` : '';
  const more = n.has_more ? ' +' : '';
  const fl = flags.length ? ` (${flags.join(', ')})` : '';
  return `${'  '.repeat(n.depth ?? 0)}[${n.ref}] ${n.type} "${clip(n.name, 80)}"${id} ${rectText(n)}${pats}${fl}${more}`;
}

export function processLine(p) {
  const wins = (p.windows ?? []).slice(0, 3).map((w) => `${w.hwnd}:"${clip(w.title, 40)}"`).join('; ');
  const more = (p.windows?.length ?? 0) > 3 ? `; +${p.windows.length - 3}` : '';
  const resp = p.responding === false ? ' NÃO RESPONDE' : '';
  return `pid=${p.pid} | ${p.name}${resp} | ${p.memory_mb} MB | janelas=${p.window_count}${wins ? ` [${wins}${more}]` : ''}`;
}

export const CHARACTER_LIMIT = 25000;

/** Rede de segurança final: nenhuma resposta passa do limite. */
export function capText(s, limit = CHARACTER_LIMIT) {
  if (s.length <= limit) return s;
  return `${s.slice(0, limit)}\n\n[Resposta cortada em ${limit} caracteres. Use filtros, limit menores ou max_nodes/max_depth para reduzir.]`;
}
