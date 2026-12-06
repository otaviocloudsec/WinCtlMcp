import { z, reqX, reqY, optX, optY, mouseButton, modifiers, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson } from '../utils/format.js';
import { ValidationError } from '../utils/errors.js';
import { parseCombo, toWorkerCombo, describeCombo, assertAllowed, assertHoldAllowed, modifiersToCombo } from './keys.js';

const pair = (x, y) => (x !== undefined && y !== undefined ? `(${x},${y})` : 'posição atual');
const needBoth = (x, y) => {
  if ((x === undefined) !== (y === undefined)) throw new ValidationError('Informe x e y juntos, ou nenhum dos dois.');
};

export function registerInputTools({ define, config }) {
  // ------------------------------------------------------------------ mouse
  define(
    {
      name: 'winctl_mouse_position',
      title: 'Posição do mouse',
      description: 'Retorna a posição atual do cursor e os limites da tela virtual, em pixels físicos.',
      shape: { response_format: responseFormat },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'input',
    },
    async ({ args, call }) => {
      const r = await call('input', 'mouse.position');
      if (args.response_format === 'json') return asJson(r);
      return text(`Cursor em (${r.x},${r.y}). Tela virtual: ${r.screen.width}x${r.screen.height} com origem em (${r.screen.x},${r.screen.y}).`);
    },
  );

  define(
    {
      name: 'winctl_mouse_move',
      title: 'Mover o mouse',
      description: 'Move o cursor para uma coordenada da tela (pixels físicos da tela virtual). Coordenadas fora da tela são recusadas com os limites válidos.',
      shape: { x: reqX, y: reqY },
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'input',
      mutating: true,
    },
    async ({ args, call }) => {
      const r = await call('input', 'mouse.move', { x: args.x, y: args.y });
      return text(`Cursor movido para (${r.x},${r.y}).`);
    },
  );

  define(
    {
      name: 'winctl_mouse_click',
      title: 'Clicar com o mouse',
      description: `Clica com o mouse real em x,y (ou na posição atual). clicks 2/3 = duplo/triplo; button="right" = menu de contexto; modifiers=["ctrl"] segura teclas. Prefira winctl_ui_action quando houver elemento.`,
      shape: {
        x: optX,
        y: optY,
        button: mouseButton,
        clicks: z.number().int().min(1).max(3).default(1).describe('1 = simples, 2 = duplo, 3 = triplo'),
        modifiers,
        hold_ms: z.number().int().min(0).max(1000).default(30).describe('Tempo entre pressionar e soltar'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
      estimate: (a) => (a.clicks ?? 1) * ((a.hold_ms ?? 30) + 80) + 200,
    },
    async ({ args, call }) => {
      needBoth(args.x, args.y);
      const r = await call('input', 'mouse.click', {
        x: args.x, y: args.y, button: args.button, clicks: args.clicks, hold_ms: args.hold_ms, modifiers: modifiersToCombo(args.modifiers),
      });
      const mods = args.modifiers?.length ? ` com ${args.modifiers.join('+')}` : '';
      return text(`Clique ${args.button}${args.clicks > 1 ? ` x${args.clicks}` : ''}${mods} em ${pair(r.x, r.y)}.`);
    },
  );

  define(
    {
      name: 'winctl_mouse_button',
      title: 'Pressionar ou soltar botão do mouse',
      description: `Pressiona (down) ou solta (up) um botão do mouse, opcionalmente em x,y. Sempre solte depois; botões presos são soltos se a chamada falhar.`,
      shape: {
        action: z.enum(['down', 'up']).describe('down = pressionar, up = soltar'),
        button: mouseButton,
        x: optX,
        y: optY,
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
    },
    async ({ args, call }) => {
      needBoth(args.x, args.y);
      const r = await call('input', 'mouse.button', { x: args.x, y: args.y, button: args.button, action: args.action });
      return text(`Botão ${args.button} ${args.action === 'down' ? 'pressionado' : 'solto'} em (${r.x},${r.y}).`);
    },
  );

  define(
    {
      name: 'winctl_mouse_drag',
      title: 'Arrastar com o mouse',
      description: 'Arrasta de um ponto a outro: pressiona o botão na origem, move em passos até o destino e solta. O botão é sempre solto no fim, mesmo em caso de erro.',
      shape: {
        from_x: reqX,
        from_y: reqY,
        to_x: reqX,
        to_y: reqY,
        button: mouseButton,
        duration_ms: z.number().int().min(50).max(5000).default(300).describe('Duração do arrasto'),
        steps: z.number().int().min(2).max(100).default(15).describe('Quantidade de passos intermediários'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
      estimate: (a) => (a.duration_ms ?? 300) + 300,
    },
    async ({ args, call }) => {
      const r = await call('input', 'mouse.drag', {
        from_x: args.from_x, from_y: args.from_y, to_x: args.to_x, to_y: args.to_y, button: args.button, duration_ms: args.duration_ms, steps: args.steps,
      });
      return text(`Arrasto ${args.button} de (${args.from_x},${args.from_y}) até (${r.x},${r.y}) concluído em ${args.steps} passos.`);
    },
  );

  define(
    {
      name: 'winctl_mouse_scroll',
      title: 'Rolar com o mouse',
      description: `Gira a roda do mouse: amount positivo = cima/direita, negativo = baixo/esquerda. Com x,y move o cursor antes.`,
      shape: {
        amount: z.number().int().min(-100).max(100).refine((n) => n !== 0, 'amount não pode ser zero').describe('Cliques da roda: positivo = cima/direita, negativo = baixo/esquerda'),
        axis: z.enum(['vertical', 'horizontal']).default('vertical'),
        x: optX,
        y: optY,
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      estimate: (a) => Math.abs(a.amount ?? 1) * 25 + 200,
    },
    async ({ args, call }) => {
      needBoth(args.x, args.y);
      const r = await call('input', 'mouse.scroll', { amount: args.amount, axis: args.axis, x: args.x, y: args.y });
      return text(`Rolagem ${args.axis} de ${args.amount} em (${r.x},${r.y}).`);
    },
  );

  // ------------------------------------------------------------------ teclado
  define(
    {
      name: 'winctl_key_type',
      title: 'Digitar texto',
      description: `Digita texto Unicode no controle com foco (\\n = Enter, \\t = Tab). Garanta o foco antes. Para texto longo, use winctl_ui_set_text ou área de transferência + ctrl+v.`,
      shape: {
        text: z.string().min(1).max(config.limits.typeMaxChars).describe(`Texto a digitar (até ${config.limits.typeMaxChars} caracteres)`),
        delay_ms: z.number().int().min(0).max(config.limits.typeCharDelayMaxMs).default(0).describe('Pausa entre caracteres, para aplicativos que perdem teclas'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
      redact: ['text'],
      estimate: (a) => (a.text?.length ?? 0) * ((a.delay_ms ?? 0) + 2),
    },
    async ({ args, call }) => {
      const r = await call('input', 'key.type', { text: args.text, delay_ms: args.delay_ms });
      return text(`Digitados ${r.characters} caracteres.`);
    },
  );

  define(
    {
      name: 'winctl_key_press',
      title: 'Pressionar teclas ou atalho',
      description: `Pressiona uma tecla ou atalho: "ctrl+c", "alt+tab", "enter", "f5", "win+d". repeat repete. Alt+F4, Win+L, Win+R e Win+X exigem WINCTL_ALLOW_DESTRUCTIVE=1.`,
      shape: {
        keys: z.string().min(1).max(60).describe('Tecla ou combinação separada por "+"'),
        repeat: z.number().int().min(1).max(50).default(1).describe('Quantas vezes repetir'),
        hold_ms: z.number().int().min(0).max(1000).default(20).describe('Tempo com a tecla pressionada'),
        interval_ms: z.number().int().min(0).max(1000).default(50).describe('Pausa entre repetições'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
      estimate: (a) => (a.repeat ?? 1) * ((a.hold_ms ?? 20) + (a.interval_ms ?? 50) + 10),
    },
    async ({ args, call, config: cfg }) => {
      const combo = parseCombo(args.keys);
      assertAllowed(combo, cfg);
      await call('input', 'key.press', { combo: toWorkerCombo(combo), repeat: args.repeat, hold_ms: args.hold_ms, interval_ms: args.interval_ms });
      return text(`Pressionado ${describeCombo(combo)}${args.repeat > 1 ? ` x${args.repeat}` : ''}.`);
    },
  );

  define(
    {
      name: 'winctl_key_hold',
      title: 'Manter tecla pressionada ou soltar',
      description: `Segura (down) ou solta (up) teclas entre outras ações. Sempre solte depois; teclas presas são soltas se a chamada falhar. Segurar Win é bloqueado.`,
      shape: {
        keys: z.string().min(1).max(60).describe('Tecla ou combinação, como em winctl_key_press'),
        action: z.enum(['down', 'up']),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
    },
    async ({ args, call, config: cfg }) => {
      const combo = parseCombo(args.keys);
      if (args.action === 'down') assertHoldAllowed(combo, cfg);
      else assertAllowed(combo, cfg);
      await call('input', args.action === 'down' ? 'key.down' : 'key.up', { combo: toWorkerCombo(combo) });
      return text(`${describeCombo(combo)} ${args.action === 'down' ? 'pressionada' : 'solta'}.`);
    },
  );

  const step = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('type'), text: z.string().min(1).max(config.limits.typeMaxChars), delay_ms: z.number().int().min(0).max(config.limits.typeCharDelayMaxMs).optional() }),
    z.strictObject({ op: z.literal('press'), keys: z.string().min(1).max(60), hold_ms: z.number().int().min(0).max(1000).optional() }),
    z.strictObject({ op: z.literal('down'), keys: z.string().min(1).max(60) }),
    z.strictObject({ op: z.literal('up'), keys: z.string().min(1).max(60) }),
    z.strictObject({ op: z.literal('wait'), ms: z.number().int().min(10).max(10000) }),
  ]);

  const stepCost = (s) => {
    if (s.op === 'wait') return s.ms;
    if (s.op === 'type') return s.text.length * ((s.delay_ms ?? 0) + 2);
    if (s.op === 'press') return (s.hold_ms ?? 20) + 30;
    return 30;
  };

  define(
    {
      name: 'winctl_key_sequence',
      title: 'Sequência de entrada com tempo',
      description: `Sequência atômica de passos de teclado: {op:"type",text}, {op:"press",keys}, {op:"down"|"up",keys}, {op:"wait",ms}. Limite: ${config.limits.sequenceMaxSteps} passos, ${config.limits.sequenceMaxTotalMs} ms.`,
      shape: {
        steps: z.array(step).min(1).max(config.limits.sequenceMaxSteps).describe('Passos, executados em ordem'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'input',
      mutating: true,
      releaseOnFailure: true,
      redact: ['steps'],
      estimate: (a) => (a.steps ?? []).reduce((sum, s) => sum + stepCost(s), 0),
    },
    async ({ args, call, config: cfg }) => {
      const total = args.steps.reduce((sum, s) => sum + stepCost(s), 0);
      if (total > cfg.limits.sequenceMaxTotalMs) {
        throw new ValidationError(`A sequência dura cerca de ${total} ms, acima do limite de ${cfg.limits.sequenceMaxTotalMs} ms.`, 'Divida em várias chamadas.');
      }
      const steps = args.steps.map((s) => {
        if (s.op === 'press' || s.op === 'down' || s.op === 'up') {
          const combo = parseCombo(s.keys);
          if (s.op === 'down') assertHoldAllowed(combo, cfg);
          else assertAllowed(combo, cfg);
          return { op: s.op, combo: toWorkerCombo(combo), hold_ms: s.hold_ms };
        }
        return s;
      });
      const r = await call('input', 'key.sequence', { steps });
      return text(`Sequência concluída: ${r.steps} passos, ${r.events} eventos de entrada, duração estimada ${total} ms.`);
    },
  );
}
