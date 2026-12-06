import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, processLine, windowLine } from '../utils/format.js';
import { ValidationError } from '../utils/errors.js';
import { resolveLaunchTarget, validateArguments, validateWorkingDir, ALIASES } from './policy.js';

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });

export function registerApplicationTools({ define, config }) {
  define(
    {
      name: 'winctl_app_list',
      title: 'Listar aplicativos',
      description: `Lista os processos do usuário com seus dados básicos: pid, nome, memória, se responde e as janelas visíveis (hwnd e título).
Por padrão só mostra processos com janela visível, que são os aplicativos que o usuário enxerga. Use only_with_windows=false para ver todos.`,
      shape: {
        only_with_windows: z.boolean().default(true).describe('Só processos com janela visível e com título'),
        name_contains: z.string().max(100).optional().describe('Filtra pelo nome do processo'),
        limit: z.number().int().min(1).max(config.limits.appListLimit).default(50),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'apps',
    },
    async ({ args, call }) => {
      const r = await call('windows', 'app.list', { only_with_windows: args.only_with_windows, name_contains: args.name_contains, limit: args.limit });
      if (args.response_format === 'json') return asJson(r);
      if (r.processes.length === 0) return text('Nenhum processo corresponde. Tente only_with_windows=false ou outro trecho em name_contains.');
      const head = `${r.processes.length} processo(s)${r.truncated ? ` de ${r.total_matches} (aumente limit)` : ''}:`;
      return text([head, ...r.processes.map(processLine)].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_app_info',
      title: 'Informações de um aplicativo',
      description: 'Detalha um processo a partir do pid ou do hwnd de uma de suas janelas: caminho do executável, linha de comando, processo pai, horário de início, memória, CPU acumulada, threads, handles, se responde e janelas.',
      shape: {
        pid: z.number().int().min(1).optional().describe('Identificador do processo'),
        hwnd: z.number().int().min(1).optional().describe('Janela cujo processo será descrito'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'apps',
    },
    async ({ args, call }) => {
      if (!args.pid && !args.hwnd) throw new ValidationError('Informe pid ou hwnd.');
      const r = await call('windows', 'app.info', { pid: args.pid, hwnd: args.hwnd });
      if (args.response_format === 'json') return asJson(r);
      const lines = [
        processLine(r),
        `Executável: ${r.path ?? 'indisponível (processo protegido)'}`,
        `Linha de comando: ${r.command_line ?? 'indisponível'}`,
        `Início: ${r.start_time ?? '-'} | pai: ${r.parent_pid ?? '-'} | CPU: ${r.cpu_seconds ?? '-'} s | threads: ${r.threads ?? '-'} | handles: ${r.handles ?? '-'} | sessão: ${r.session_id}`,
        ...(r.windows ?? []).map((w) => `  janela hwnd=${w.hwnd} "${w.title}"`),
      ];
      return text(lines.join('\n'));
    },
  );

  define(
    {
      name: 'winctl_app_launch',
      title: 'Abrir aplicativo',
      description: `Abre um aplicativo, documento, pasta ou endereço e (por padrão) aguarda a janela aparecer.
Execução irrestrita NÃO existe: aceita apelidos seguros (${Object.keys(ALIASES).filter((k) => !k.includes('_')).join(', ')}), executáveis instalados em Program Files/Windows/WindowsApps, documentos comuns, pastas e URLs http, https, mailto e ms-settings.
Interpretadores (cmd, PowerShell, wscript, node, python, git...), scripts e instaladores são recusados.
Argumentos que executariam outro programa ou script (ex.: --renderer-cmd-prefix, --no-sandbox, caminhos .exe/.bat/.ps1) são recusados, e explorer não recebe argumentos.
Exemplos: target="notepad"; target="C:\\\\Program Files\\\\App\\\\app.exe", arguments="--novo"; target="https://exemplo.com".`,
      shape: {
        target: z.string().min(1).max(500).describe('Apelido seguro, caminho absoluto de executável/documento/pasta, ou URL'),
        arguments: z.string().max(1000).optional().describe('Argumentos de linha de comando (só para executáveis)'),
        working_dir: z.string().max(500).optional().describe('Pasta de trabalho (caminho absoluto existente)'),
        window_style: z.enum(['normal', 'minimized', 'maximized']).default('normal'),
        wait_for_window: z.boolean().default(true).describe('Aguarda uma janela nova aparecer'),
        wait_ms: z.number().int().min(500).max(30000).default(8000).describe('Quanto esperar pela janela (limitado pelo prazo da chamada)'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      timeout: 'app_launch',
      mutating: true,
      redact: ['arguments'],
      estimate: (a) => (a.wait_for_window === false ? 0 : Math.min(a.wait_ms ?? 8000, 30000)),
    },
    async ({ args, call, deadline, signal, config: cfg }) => {
      const resolved = resolveLaunchTarget(args.target, cfg);
      const argStr = validateArguments(args.arguments, resolved);
      if (argStr && resolved.kind !== 'executable' && resolved.kind !== 'alias') {
        throw new ValidationError('arguments só se aplica a executáveis e apelidos.');
      }
      const workingDir = validateWorkingDir(args.working_dir);
      let before = new Set();
      if (args.wait_for_window) {
        const b = await call('windows', 'win.list', { limit: 200, include_untitled: false }, { max: 4000 });
        before = new Set(b.windows.map((w) => w.hwnd));
      }
      const startedAt = Date.now();
      const r = await call('windows', 'app.launch', {
        target: resolved.target, arguments: argStr, working_dir: workingDir, window_style: args.window_style,
        wait_idle_ms: args.wait_for_window ? 1500 : 0,
      }, { max: 8000 });
      const head = `Iniciado (${resolved.kind}): ${resolved.target}${r.pid ? ` | pid ${r.pid} (${r.process})` : ''}.${r.note ? ` ${r.note}` : ''}`;
      if (!args.wait_for_window) return text(head);

      const limit = Math.min(startedAt + args.wait_ms, deadline - 600);
      let polls = 0;
      while (Date.now() < limit) {
        polls++;
        const l = await call('windows', 'win.list', { limit: 200 }, { max: 4000 });
        const fresh = l.windows.filter((w) => {
          if (before.has(w.hwnd)) return false;
          if (r.pid && w.pid === r.pid) return true;
          if (resolved.processName && w.process?.toLowerCase() === resolved.processName.toLowerCase()) return true;
          return resolved.kind !== 'executable';
        });
        if (fresh.length > 0) {
          return text(`${head}\nJanela(s) nova(s) após ${Date.now() - startedAt} ms:\n${fresh.slice(0, 5).map(windowLine).join('\n')}`);
        }
        await sleep(400, signal);
        if (signal?.aborted) break;
      }
      return text(`${head}\nNenhuma janela nova apareceu em ${Date.now() - startedAt} ms (${polls} verificações). O aplicativo pode estar carregando, rodar na bandeja ou ter reaproveitado uma janela existente. Use winctl_window_wait ou winctl_window_list.`);
    },
  );
}
