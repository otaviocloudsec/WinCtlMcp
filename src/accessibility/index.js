import { z, optHwnd, ref, controlType, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, uiNodeLine, rectText, clip } from '../utils/format.js';
import { ValidationError, WaitTimeoutError, RemoteError } from '../utils/errors.js';

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });

const rootShape = {
  hwnd: optHwnd,
  root_ref: ref.optional().describe('Começa a busca neste elemento (ref) em vez da janela inteira; útil para expandir um ramo'),
};

const selectorShape = {
  name: z.string().min(1).max(200).optional().describe('Nome (rótulo) do elemento'),
  name_match: z.enum(['contains', 'exact', 'regex']).default('contains').describe("Como comparar o nome: 'contains' (padrão), 'exact' ou 'regex'"),
  automation_id: z.string().min(1).max(200).optional().describe('AutomationId (identificador estável, o mais confiável quando existe)'),
  class_name: z.string().min(1).max(200).optional().describe('Nome da classe do controle'),
  control_type: controlType.optional(),
  enabled_only: z.boolean().default(false).describe('Só elementos habilitados'),
};

function requireSelector(args) {
  if (!args.name && !args.automation_id && !args.class_name && !args.control_type) {
    throw new ValidationError('Informe ao menos um critério: name, automation_id, class_name ou control_type.');
  }
  if (args.name_match === 'regex' && args.name) {
    if (args.name.length > 200) throw new ValidationError('A expressão regular excede 200 caracteres.');
    try {
      new RegExp(args.name);
    } catch (e) {
      throw new ValidationError(`Expressão regular inválida em name: ${e.message}`);
    }
  }
}

const selectorArgs = (args) => ({
  hwnd: args.hwnd, root_ref: args.root_ref, name: args.name, name_match: args.name_match, automation_id: args.automation_id,
  class_name: args.class_name, control_type: args.control_type, enabled_only: args.enabled_only,
});

const COMPACT_VALUE_KEYS = ['value', 'toggle_state', 'expand_state', 'selected'];

function briefText(el) {
  if (!el) return '';
  const extras = COMPACT_VALUE_KEYS.filter((k) => el[k] !== undefined).map((k) => `${k}=${typeof el[k] === 'string' ? JSON.stringify(clip(el[k], 80)) : el[k]}`);
  return `${el.type} "${clip(el.name, 60)}"${el.enabled === false ? ' (desabilitado)' : ''}${extras.length ? ` ${extras.join(' ')}` : ''}`;
}

export function registerAccessibilityTools({ define, config }) {
  define(
    {
      name: 'winctl_ui_tree',
      title: 'Árvore de acessibilidade',
      description: `Árvore de elementos (UI Automation) de uma janela, com refs para as outras ferramentas winctl_ui_*. Linha: [ref] Tipo "nome" id tamanho em (x,y) {padrões}; "+" = há filhos além do limite. Comece raso e expanda um ramo com root_ref.`,
      shape: {
        ...rootShape,
        max_depth: z.number().int().min(1).max(config.limits.treeMaxDepth).default(config.limits.treeDefaultDepth).describe('Profundidade máxima (1 = só a raiz e os filhos diretos)'),
        max_nodes: z.number().int().min(1).max(config.limits.treeMaxNodes).default(config.limits.treeDefaultNodes).describe('Máximo de elementos retornados'),
        include_offscreen: z.boolean().default(false).describe('Inclui elementos fora da tela'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'accessibility',
    },
    async ({ args, call, timeoutMs, remaining }) => {
      const r = await call('uia', 'ui.tree', {
        hwnd: args.hwnd, root_ref: args.root_ref, max_depth: args.max_depth, max_nodes: args.max_nodes,
        include_offscreen: args.include_offscreen, budget_ms: Math.max(500, Math.floor(Math.min(remaining(), timeoutMs) * 0.7)),
      });
      if (args.response_format === 'json') return asJson(r);
      const w = r.window;
      const lines = [];
      if (w) lines.push(`Janela: "${clip(w.title, 80)}" (${w.process}, pid ${w.pid}, hwnd ${w.hwnd})`);
      const why = r.truncated.length ? ` Truncado por: ${r.truncated.map((t) => ({ nodes: 'limite de elementos', depth: 'limite de profundidade', time: 'limite de tempo' })[t] ?? t).join(', ')}.` : '';
      lines.push(`${r.count} elemento(s) em ${r.elapsed_ms} ms.${why}`);
      lines.push(...r.nodes.map(uiNodeLine));
      if (r.truncated.includes('depth')) lines.push('Dica: elementos marcados com "+" têm filhos; use root_ref=<ref> com max_depth maior para expandi-los.');
      if (r.truncated.includes('nodes')) lines.push('Dica: aumente max_nodes ou aprofunde só o ramo desejado com root_ref.');
      return text(lines.join('\n'));
    },
  );

  define(
    {
      name: 'winctl_ui_find',
      title: 'Encontrar elementos',
      description: `Procura elementos por name, automation_id, class_name ou control_type e devolve refs. Ex.: name="Salvar", control_type="Button".`,
      shape: {
        ...rootShape,
        ...selectorShape,
        limit: z.number().int().min(1).max(config.limits.findMaxResults).default(config.limits.findDefaultResults).describe('Máximo de resultados'),
        include_offscreen: z.boolean().default(false).describe('Inclui elementos fora da tela'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'accessibility',
    },
    async ({ args, call, timeoutMs, remaining }) => {
      requireSelector(args);
      const r = await call('uia', 'ui.find', {
        ...selectorArgs(args), limit: args.limit, scan_nodes: config.limits.findScanNodes, include_offscreen: args.include_offscreen,
        budget_ms: Math.max(500, Math.floor(Math.min(remaining(), timeoutMs) * 0.7)),
      });
      if (args.response_format === 'json') return asJson(r);
      const stop = { limit: ' (atingiu o limite de resultados)', scan_limit: ' (parou no limite de elementos examinados)', time: ' (parou no limite de tempo)' }[r.truncated] ?? '';
      if (r.count === 0) return text(`Nenhum elemento encontrado entre ${r.scanned} examinados em ${r.elapsed_ms} ms${stop}. Tente name_match="contains", remova control_type ou use winctl_ui_tree para ver os nomes reais.`);
      return text([`${r.count} elemento(s) (${r.scanned} examinados, ${r.elapsed_ms} ms)${stop}:`, ...r.matches.map((n) => uiNodeLine({ ...n, depth: 0 }))].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_ui_info',
      title: 'Propriedades do elemento',
      description: `Detalhes de um elemento: propriedades, estados, retângulo, padrões e valores atuais (senhas nunca são expostas). max_text>0 lê o texto do documento.`,
      shape: {
        ref,
        max_text: z.number().int().min(0).max(20000).default(0).describe('Se maior que 0, lê até este número de caracteres do texto do documento (TextPattern)'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'accessibility',
    },
    async ({ args, call }) => {
      const r = await call('uia', 'ui.info', { ref: args.ref, max_text: args.max_text });
      if (args.response_format === 'json') return asJson(r);
      const lines = [
        `[${r.ref}] ${r.type} "${clip(r.name, 100)}" (${r.localized_type})`,
        `AutomationId=${r.automation_id || '-'} | classe=${r.class || '-'} | framework=${r.framework || '-'} | pid=${r.pid} | hwnd=${r.hwnd || '-'}`,
        `Retângulo: ${rectText(r)} | habilitado=${r.enabled} | foco=${r.focused} | focalizável=${r.focusable} | fora da tela=${r.offscreen}${r.password ? ' | CAMPO DE SENHA' : ''}`,
        `Padrões: ${r.patterns.length ? r.patterns.join(', ') : 'nenhum'}`,
      ];
      if (r.help_text) lines.push(`Ajuda: ${clip(r.help_text, 160)}`);
      if (r.labeled_by) lines.push(`Rótulo: ${clip(r.labeled_by, 100)}`);
      if (r.accelerator_key || r.access_key) lines.push(`Atalhos: ${r.accelerator_key || '-'} / ${r.access_key || '-'}`);
      if (r.value !== undefined) lines.push(`Valor${r.read_only ? ' (somente leitura)' : ''}: ${JSON.stringify(r.value)}${r.value_truncated ? ' [cortado]' : ''}`);
      for (const k of ['toggle_state', 'expand_state', 'selected']) if (r[k] !== undefined) lines.push(`${k}: ${r[k]}`);
      if (r.range) lines.push(`Faixa: valor ${r.range.value} (mín ${r.range.minimum}, máx ${r.range.maximum})`);
      if (r.selection) lines.push(`Seleção${r.multi_select ? ' (múltipla)' : ''}: ${r.selection.map((s) => JSON.stringify(s)).join(', ') || 'nenhuma'}`);
      if (r.window) lines.push(`Janela: ${r.window.visual_state}${r.window.modal ? ', modal' : ''}${r.window.topmost ? ', sempre visível' : ''}`);
      if (r.text !== undefined) lines.push(`Texto do documento:\n${r.text}`);
      return text(lines.join('\n'));
    },
  );

  define(
    {
      name: 'winctl_ui_action',
      title: 'Agir sobre um elemento',
      description: `Ação direta de UI Automation, sem mouse: invoke, toggle (state on/off), expand, collapse, select, focus, scroll_into_view. Se o padrão não existir, use winctl_ui_click.`,
      shape: {
        ref,
        action: z.enum(['invoke', 'toggle', 'expand', 'collapse', 'select', 'focus', 'scroll_into_view']).describe('Ação'),
        state: z.enum(['on', 'off']).optional().describe("Somente para toggle: estado desejado"),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'ui_action',
      mutating: true,
    },
    async ({ args, call }) => {
      const r = await call('uia', 'ui.action', { ref: args.ref, action: args.action, state: args.state });
      return text(`OK: ${args.action} em [${args.ref}]. Estado atual: ${briefText(r.element) || 'indisponível'}.`);
    },
  );

  define(
    {
      name: 'winctl_ui_set_text',
      title: 'Definir texto de um campo',
      description: `Substitui o texto de um campo (padrão Value) e confere lendo de volta. Se falhar, foque o campo e use winctl_key_type.`,
      shape: {
        ref,
        text: z.string().max(50000).describe('Novo texto completo do campo'),
      },
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'ui_action',
      mutating: true,
      redact: ['text'],
    },
    async ({ args, call }) => {
      const r = await call('uia', 'ui.set_text', { ref: args.ref, text: args.text });
      const got = r.element?.value;
      const same = got === args.text;
      return text(`Texto definido em [${args.ref}] (${args.text.length} caracteres). Conferência: ${same ? 'o valor lido de volta é idêntico' : `o valor lido difere (${got === undefined ? 'sem leitura' : `${String(got).length} caracteres`}); o aplicativo pode ter normalizado o texto`}.`);
    },
  );

  define(
    {
      name: 'winctl_ui_select_option',
      title: 'Selecionar opção',
      description: `Seleciona uma opção de lista/caixa de combinação por nome (option) ou posição (index, a partir de 0). Se não achar, lista as opções.`,
      shape: {
        ref,
        option: z.string().min(1).max(200).optional().describe('Nome da opção'),
        index: z.number().int().min(0).max(10000).optional().describe('Posição da opção, a partir de 0'),
      },
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'ui_action',
      mutating: true,
    },
    async ({ args, call }) => {
      if (args.option === undefined && args.index === undefined) throw new ValidationError('Informe option (nome) ou index (posição).');
      const r = await call('uia', 'ui.select_option', { ref: args.ref, option: args.option, index: args.index });
      return text(`Selecionado: "${r.selected}" (${r.options} opções). Estado atual: ${briefText(r.element)}.`);
    },
  );

  define(
    {
      name: 'winctl_ui_click',
      title: 'Clicar em um elemento',
      description: `Clica com o mouse real no centro de um elemento (para controles sem padrão Invoke). clicks=2 = duplo. Ative a janela antes se houver outra por cima.`,
      shape: {
        ref,
        button: z.enum(['left', 'right', 'middle']).default('left'),
        clicks: z.number().int().min(1).max(3).default(1).describe('1 = clique, 2 = duplo'),
        force: z.boolean().default(false).describe('Clica mesmo se outro elemento estiver por cima'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'ui_action',
      mutating: true,
      releaseOnFailure: true,
      estimate: () => 6000, // inspeção + conferência do ponto + clique
    },
    async ({ args, call }) => {
      const info = await call('uia', 'ui.info', { ref: args.ref });
      if (info.offscreen) throw new ValidationError('O elemento está fora da tela. Role até ele (winctl_ui_action scroll_into_view ou winctl_mouse_scroll) e procure de novo.');
      if (!info.enabled) throw new ValidationError('O elemento está desabilitado.');
      if (!(info.w > 0 && info.h > 0)) throw new ValidationError('O elemento não tem área visível (retângulo vazio).');
      const x = Math.round(info.x + info.w / 2);
      const y = Math.round(info.y + info.h / 2);
      // Confiabilidade: confere se o ponto atinge mesmo o elemento; se algo estiver por cima, traz a janela dele
      // à frente e confere de novo, em vez de clicar no lugar errado.
      if (!args.force) {
        let hit = null;
        try {
          hit = await call('uia', 'ui.hit_test', { ref: args.ref, x, y }, { max: 3000 });
          if (!hit.ok && hit.top_hwnd) {
            await call('windows', 'win.action', { hwnd: hit.top_hwnd, action: 'activate' }, { max: 3000 });
            hit = await call('uia', 'ui.hit_test', { ref: args.ref, x, y }, { max: 3000 });
          }
        } catch (e) {
          if (!(e instanceof RemoteError)) throw e;
          hit = null; // alguns aplicativos não respondem ao teste: segue com o clique, como antes
        }
        if (hit && !hit.ok) {
          throw new ValidationError(`O ponto (${x},${y}) está coberto por ${hit.hit || 'outro elemento'}; o clique não foi feito.`, 'Feche ou mova o que está por cima, role até o elemento, ou use force=true.');
        }
      }
      await call('input', 'mouse.click', { x, y, button: args.button, clicks: args.clicks });
      return text(`Clique ${args.button}${args.clicks > 1 ? ` x${args.clicks}` : ''} em [${args.ref}] ${info.type} "${clip(info.name, 60)}" no ponto (${x},${y}).`);
    },
  );

  define(
    {
      name: 'winctl_ui_from_point',
      title: 'Elemento em um ponto',
      description: 'Retorna o elemento de interface que está em uma coordenada da tela, com um ref utilizável e a cadeia de ancestrais. Útil depois de winctl_screenshot para descobrir o que há sob um ponto.',
      shape: {
        x: z.number().int().min(-32768).max(32767).describe('X em pixels físicos'),
        y: z.number().int().min(-32768).max(32767).describe('Y em pixels físicos'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'accessibility',
    },
    async ({ args, call }) => {
      const r = await call('uia', 'ui.from_point', { x: args.x, y: args.y });
      if (args.response_format === 'json') return asJson(r);
      return text([uiNodeLine({ ...r.element, depth: 0 }), `Ancestrais: ${r.ancestors.map((a) => clip(a, 50)).join(' < ') || 'nenhum'}`].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_ui_wait',
      title: 'Aguardar elemento',
      description: `Aguarda uma condição sobre um elemento (mesmos critérios de winctl_ui_find): exists, gone, enabled ou value_contains (com text).`,
      shape: {
        ...rootShape,
        ...selectorShape,
        condition: z.enum(['exists', 'gone', 'enabled', 'value_contains']).default('exists').describe('Condição esperada'),
        text: z.string().max(500).optional().describe("Texto procurado no valor, para condition='value_contains'"),
        poll_ms: z.number().int().min(200).max(5000).default(500).describe('Intervalo entre verificações'),
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'wait',
      waitTool: true,
    },
    async ({ args, call, deadline, signal, timeoutMs }) => {
      requireSelector(args);
      if (args.condition === 'value_contains' && !args.text) throw new ValidationError("Informe text para condition='value_contains'.");
      const startedAt = Date.now();
      let polls = 0;
      let last = 'nenhuma verificação concluída';
      for (;;) {
        polls++;
        let found = null;
        let rootGone = false;
        try {
          const r = await call('uia', 'ui.find', { ...selectorArgs(args), limit: 1, scan_nodes: config.limits.findScanNodes, budget_ms: 3000 }, { max: 6000 });
          found = r.matches[0] ?? null;
          last = found ? 'elemento presente' : `elemento ausente (${r.scanned} examinados)`;
        } catch (e) {
          if (e instanceof RemoteError && /não existe|n.o existe/i.test(e.message)) rootGone = true;
          else if (e instanceof RemoteError && /expirou|desconhecida/i.test(e.message)) throw e;
          else if (e instanceof WorkerTimeoutError) last = 'a inspeção excedeu o prazo parcial';
          else throw e;
        }
        let ok = false;
        if (args.condition === 'gone') ok = rootGone || (!found && !last.startsWith('a inspeção'));
        else if (found) {
          if (args.condition === 'exists') ok = true;
          else if (args.condition === 'enabled') ok = found.enabled;
          else if (args.condition === 'value_contains') {
            const info = await call('uia', 'ui.info', { ref: found.ref }, { max: 4000 });
            last = `valor atual: ${JSON.stringify(clip(info.value ?? '', 80))}`;
            ok = typeof info.value === 'string' && info.value.toLowerCase().includes(args.text.toLowerCase());
          }
        }
        if (ok) {
          const where = found ? `\n${uiNodeLine({ ...found, depth: 0 })}` : '';
          return text(`Condição "${args.condition}" atendida após ${Date.now() - startedAt} ms (${polls} verificações).${where}`);
        }
        if (deadline - Date.now() < args.poll_ms + 400) break;
        await sleep(args.poll_ms, signal);
        if (signal?.aborted) break;
      }
      throw new WaitTimeoutError(`A condição "${args.condition}" não foi atendida em ${timeoutMs} ms (${polls} verificações). Último estado: ${last}.`, 'Nenhum processo foi reiniciado. Confira o seletor com winctl_ui_find ou aumente timeout_ms.');
    },
  );
}
