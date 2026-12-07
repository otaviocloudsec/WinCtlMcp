import { z, hwnd, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, windowLine } from '../utils/format.js';
import { ValidationError, WaitTimeoutError } from '../utils/errors.js';

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });

function checkRegex(src) {
  if (!src) return;
  if (src.length > 200) throw new ValidationError('title_regex excede 200 caracteres.');
  try {
    new RegExp(src);
  } catch (e) {
    throw new ValidationError(`title_regex inválida: ${e.message}`);
  }
}

const filterShape = {
  title_contains: z.string().max(200).optional().describe('Trecho do título (sem diferenciar maiúsculas)'),
  title_regex: z.string().max(200).optional().describe('Expressão regular aplicada ao título (sem diferenciar maiúsculas)'),
  process_name: z.string().max(100).optional().describe("Nome do processo, com ou sem .exe (ex.: 'notepad')"),
  pid: z.number().int().min(1).optional().describe('Identificador do processo'),
};

export function registerWindowTools({ define }) {
  define(
    {
      name: 'winctl_window_list',
      title: 'Listar janelas',
      description: `Lista as janelas de nível superior visíveis e com título, da mais à frente para a mais ao fundo.
Cada linha traz hwnd, estado (normal, minimized, maximized), se está em primeiro plano, processo, tamanho e posição em pixels físicos.
Use o hwnd nas demais ferramentas (winctl_window_action, winctl_ui_tree...). Filtros: title_contains, title_regex, process_name, pid.`,
      shape: {
        ...filterShape,
        include_hidden: z.boolean().default(false).describe('Inclui janelas ocultas e sem título (útil só para diagnóstico)'),
        limit: z.number().int().min(1).max(200).default(50).describe('Máximo de janelas retornadas'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'windows',
    },
    async ({ args, call }) => {
      checkRegex(args.title_regex);
      const r = await call('windows', 'win.list', {
        title_contains: args.title_contains, title_regex: args.title_regex, process_name: args.process_name, pid: args.pid,
        include_hidden: args.include_hidden, limit: args.limit,
      });
      if (args.response_format === 'json') return asJson(r);
      if (r.windows.length === 0) return text('Nenhuma janela corresponde aos filtros. Tente title_contains mais curto ou remova filtros.');
      const head = `${r.windows.length} janela(s)${r.truncated ? ` de ${r.total_matches} (aumente limit para ver mais)` : ''}. Primeiro plano: hwnd ${r.foreground_hwnd}.`;
      return text([head, ...r.windows.map(windowLine)].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_window_active',
      title: 'Janela ativa',
      description: 'Retorna a janela em primeiro plano (hwnd, título, processo, estado, tamanho e posição). Se nenhuma estiver, informa o motivo provável (tela bloqueada ou área de trabalho segura).',
      shape: { response_format: responseFormat },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'windows',
    },
    async ({ args, call }) => {
      const r = await call('windows', 'win.active');
      if (args.response_format === 'json') return asJson(r);
      return text(r.window ? windowLine(r.window) : r.note);
    },
  );

  define(
    {
      name: 'winctl_window_action',
      title: 'Controlar janela',
      description: `Ativa, minimiza, maximiza, restaura, fecha (close: como clicar no X; o app pode pedir para salvar) ou move/redimensiona (move_resize com x, y, width, height) uma janela e confirma o resultado.`,
      shape: {
        hwnd,
        action: z.enum(['activate', 'minimize', 'maximize', 'restore', 'close', 'move_resize']).describe('Ação a executar'),
        x: z.number().int().min(-32768).max(32767).optional().describe('move_resize: nova posição X'),
        y: z.number().int().min(-32768).max(32767).optional().describe('move_resize: nova posição Y'),
        width: z.number().int().min(50).max(32767).optional().describe('move_resize: nova largura'),
        height: z.number().int().min(50).max(32767).optional().describe('move_resize: nova altura'),
      },
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'window_action',
      mutating: true,
    },
    async ({ args, call }) => {
      if (args.action === 'close') {
        const c = await call('uia', 'ui.window_op', { hwnd: args.hwnd, op: 'close' });
        return text(c.closed ? `Janela ${args.hwnd} fechada.` : `NÃO CONFIRMADO: ${c.note}`);
      }
      if (args.action === 'move_resize') {
        if ([args.x, args.y, args.width, args.height].every((v) => v === undefined)) throw new ValidationError('Informe x/y para mover e/ou width/height para redimensionar.');
        const m = await call('uia', 'ui.window_op', { hwnd: args.hwnd, op: 'move_resize', x: args.x, y: args.y, width: args.width, height: args.height });
        const b = m.bounds;
        return text(b ? `Janela ${args.hwnd} agora em ${b.width}x${b.height} em (${b.x},${b.y}).` : `Janela ${args.hwnd} movida/redimensionada.`);
      }
      const r = await call('windows', 'win.action', { hwnd: args.hwnd, action: args.action });
      const how = r.method ? ` (método: ${r.method})` : '';
      return text(`${r.success ? 'OK' : 'NÃO CONFIRMADO'}: ${args.action}${how}.\n${windowLine(r.window)}`);
    },
  );

  define(
    {
      name: 'winctl_window_wait',
      title: 'Aguardar janela',
      description: `Aguarda até que apareça uma janela visível que corresponda aos filtros (title_contains, title_regex, process_name, pid) e a devolve.
Retorna erro de tempo esgotado, com dica, se nenhuma surgir. Use depois de winctl_app_launch ou de uma ação que abre uma janela.`,
      shape: {
        ...filterShape,
        poll_ms: z.number().int().min(200).max(5000).default(400).describe('Intervalo entre verificações'),
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'windows',
      waitTool: true,
    },
    async ({ args, call, deadline, signal, timeoutMs }) => {
      if (!args.title_contains && !args.title_regex && !args.process_name && !args.pid) {
        throw new ValidationError('Informe ao menos um filtro: title_contains, title_regex, process_name ou pid.');
      }
      checkRegex(args.title_regex);
      const startedAt = Date.now();
      let polls = 0;
      for (;;) {
        polls++;
        const r = await call('windows', 'win.list', {
          title_contains: args.title_contains, title_regex: args.title_regex, process_name: args.process_name, pid: args.pid, limit: 5,
        }, { max: 4000 });
        if (r.windows.length > 0) {
          return text(`Janela encontrada após ${Date.now() - startedAt} ms (${polls} verificações):\n${r.windows.map(windowLine).join('\n')}`);
        }
        if (deadline - Date.now() < args.poll_ms + 300) break;
        await sleep(args.poll_ms, signal);
        if (signal?.aborted) break;
      }
      throw new WaitTimeoutError(`Nenhuma janela correspondente apareceu em ${timeoutMs} ms (${polls} verificações).`, 'Nenhum processo foi reiniciado. Confira title_contains, process_name ou pid com winctl_window_list, ou aumente timeout_ms.');
    },
  );
}
