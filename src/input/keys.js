import { ValidationError, PolicyError } from '../utils/errors.js';

/** Tabela de teclas virtuais. ext = tecla estendida (setas, Insert, Delete, Home, End, PageUp, PageDown, Win...). */
const KEYS = new Map();
const add = (names, vk, ext = false) => {
  for (const n of [].concat(names)) KEYS.set(n, { vk, ext });
};

// Modificadores
add(['ctrl', 'control', 'ctl'], 0x11);
add(['shift'], 0x10);
add(['alt', 'option'], 0x12);
add(['win', 'windows', 'super', 'meta', 'cmd'], 0x5b, true);

// Navegação e edição
add(['enter', 'return'], 0x0d);
add(['esc', 'escape'], 0x1b);
add(['tab'], 0x09);
add(['space', 'spacebar'], 0x20);
add(['backspace', 'bksp'], 0x08);
add(['delete', 'del'], 0x2e, true);
add(['insert', 'ins'], 0x2d, true);
add(['home'], 0x24, true);
add(['end'], 0x23, true);
add(['pageup', 'pgup'], 0x21, true);
add(['pagedown', 'pgdn'], 0x22, true);
add(['left'], 0x25, true);
add(['up'], 0x26, true);
add(['right'], 0x27, true);
add(['down'], 0x28, true);
add(['capslock', 'caps'], 0x14);
add(['numlock'], 0x90, true);
add(['scrolllock'], 0x91);
add(['printscreen', 'prtsc', 'snapshot'], 0x2c, true);
add(['pause', 'break'], 0x13);
add(['apps', 'menu', 'contextmenu'], 0x5d, true);

// Letras, dígitos, F1..F24 e teclado numérico
for (let c = 0x41; c <= 0x5a; c++) add(String.fromCharCode(c).toLowerCase(), c);
for (let d = 0; d <= 9; d++) add(String(d), 0x30 + d);
for (let f = 1; f <= 24; f++) add(`f${f}`, 0x6f + f);
for (let n = 0; n <= 9; n++) add(`num${n}`, 0x60 + n);
add(['nummultiply', 'multiply'], 0x6a);
add(['numadd'], 0x6b);
add(['numsubtract'], 0x6d);
add(['numdecimal'], 0x6e);
add(['numdivide'], 0x6f, true);

// Pontuação (layout ABNT2/US: teclas OEM por posição)
add(['semicolon', ';'], 0xba);
add(['equals', '='], 0xbb);
add(['comma', ','], 0xbc);
add(['minus', '-'], 0xbd);
add(['period', '.'], 0xbe);
add(['slash', '/'], 0xbf);
add(['backtick', 'grave', '`'], 0xc0);
add(['lbracket', '['], 0xdb);
add(['backslash', '\\'], 0xdc);
add(['rbracket', ']'], 0xdd);
add(['quote', "'"], 0xde);
add(['plus'], 0xbb);

// Mídia
add(['volumemute'], 0xad);
add(['volumedown'], 0xae);
add(['volumeup'], 0xaf);
add(['nexttrack'], 0xb0);
add(['prevtrack'], 0xb1);
add(['stopmedia'], 0xb2);
add(['playpause'], 0xb3);

const MODIFIER_VKS = new Set([0x10, 0x11, 0x12, 0x5b]);

export const KEY_NAMES = [...KEYS.keys()].sort();

/**
 * "ctrl+shift+s" -> [{vk, ext, name}]. Modificadores vêm primeiro, na ordem em que foram escritos.
 * Para a tecla "+" use "plus"; "ctrl++" também é aceito.
 */
export function parseCombo(spec) {
  if (typeof spec !== 'string' || !spec.trim()) throw new ValidationError('Combinação de teclas vazia.', 'Exemplos: "enter", "ctrl+c", "alt+tab", "ctrl+shift+esc".');
  let s = spec.trim().toLowerCase();
  if (s === '+') s = 'plus';
  s = s.replace(/\+\+$/, '+plus');
  const parts = s.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 6) throw new ValidationError(`Combinação inválida: "${spec}".`, 'Use até 6 teclas separadas por "+", por exemplo "ctrl+alt+s".');
  const out = [];
  for (const p of parts) {
    const k = KEYS.get(p);
    if (!k) throw new ValidationError(`Tecla desconhecida: "${p}" em "${spec}".`, `Nomes aceitos incluem: letras, dígitos, f1 a f24, enter, esc, tab, space, backspace, delete, home, end, pageup, pagedown, left, up, right, down, ctrl, shift, alt, win, num0 a num9, comma, period, minus, plus, slash, semicolon, quote, backtick, lbracket, rbracket, backslash.`);
    out.push({ vk: k.vk, ext: k.ext, name: p });
  }
  const mods = out.filter((k) => MODIFIER_VKS.has(k.vk));
  const rest = out.filter((k) => !MODIFIER_VKS.has(k.vk));
  return [...mods, ...rest];
}

/** Para o PowerShell: apenas {vk, ext}. */
export const toWorkerCombo = (combo) => combo.map(({ vk, ext }) => ({ vk, ext }));

export function describeCombo(combo) {
  return combo.map((k) => k.name).join('+');
}

/**
 * Combinações que fecham programas, bloqueiam a sessão ou abrem atalhos para executar comandos
 * (contornando a política de winctl_app_launch) exigem allowDestructive.
 */
export function destructiveReason(combo) {
  const has = (vk) => combo.some((k) => k.vk === vk);
  if (has(0x12) && has(0x73)) return 'Alt+F4 fecha a janela ativa e pode descartar trabalho não salvo';
  if (has(0x5b) && has(0x4c)) return 'Win+L bloqueia a sessão do Windows e interrompe o controle do computador';
  if (has(0x5b) && has(0x52)) return 'Win+R abre a caixa Executar, que roda qualquer comando';
  if (has(0x5b) && has(0x58)) return 'Win+X abre o menu de administração (Terminal, PowerShell como administrador)';
  return null;
}

export function assertAllowed(combo, config) {
  const why = destructiveReason(combo);
  if (why && !config.allowDestructive) {
    throw new PolicyError(`Combinação bloqueada por segurança: ${why}.`, 'Para permitir, defina WINCTL_ALLOW_DESTRUCTIVE=1 na configuração do servidor.');
  }
}

/**
 * Segurar a tecla Win (key_hold "down" ou passo "down" de uma sequência) permitiria montar os atalhos bloqueados
 * em várias chamadas (Win para baixo, depois "r"). Por isso só é permitido com allowDestructive.
 */
export function assertHoldAllowed(combo, config) {
  assertAllowed(combo, config);
  if (!config.allowDestructive && combo.some((k) => k.vk === 0x5b)) {
    throw new PolicyError('Segurar a tecla Win é bloqueado por segurança: permitiria montar atalhos bloqueados (como Win+R) em várias chamadas.', 'Use winctl_key_press com a combinação completa (ex.: "win+d"). Para permitir, defina WINCTL_ALLOW_DESTRUCTIVE=1.');
  }
}

/** Modificadores de clique: ["ctrl","shift"] -> combo do worker. */
export function modifiersToCombo(mods) {
  if (!mods || mods.length === 0) return [];
  return toWorkerCombo(parseCombo([...new Set(mods)].join('+')));
}
