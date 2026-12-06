import os from 'node:os';
import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, clip } from '../utils/format.js';
import { ROOT, VERSION, SERVER_NAME } from '../config.js';

export function registerDiagnosticTools(runtime) {
  const { define, workers, logger, config, state } = runtime;

  define(
    {
      name: 'winctl_diag_status',
      title: 'Estado do servidor',
      description: `Mostra a saúde do servidor: versão, tempo ligado, modo (somente leitura), processos auxiliares (se estão ativos, PID, modo de linguagem do PowerShell, chamadas, erros, timeouts, reinícios), estatísticas por ferramenta e os prazos configurados.
Com deep=true, faz um teste de ida e volta em cada processo auxiliar (iniciando-os se preciso) e informa a latência: é o jeito de confirmar que NADA está travado.`,
      shape: {
        deep: z.boolean().default(false).describe('Testa cada processo auxiliar com uma chamada real e mede a latência'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'diagnostics',
    },
    async ({ args, call }) => {
      const pings = {};
      if (args.deep) {
        const names = Object.keys(workers);
        const results = await Promise.allSettled(
          names.map(async (n) => {
            const t0 = Date.now();
            const r = await call(n, 'core.ping', {}, { max: 8000 });
            return { ms: Date.now() - t0, language: r.language, powershell: r.powershell, dpi_aware: r.dpi_aware, apartment: r.apartment, pid: r.pid };
          }),
        );
        results.forEach((res, i) => {
          pings[names[i]] = res.status === 'fulfilled' ? { ok: true, ...res.value } : { ok: false, error: String(res.reason?.message ?? res.reason).slice(0, 300) };
        });
      }
      const info = {
        server: SERVER_NAME,
        version: VERSION,
        node: process.version,
        arch: process.arch,
        os: `${os.type()} ${os.release()}`,
        pid: process.pid,
        uptime_s: Math.round((Date.now() - state.startedAt) / 1000),
        root: ROOT,
        log_file: logger.file,
        read_only: config.readOnly,
        allow_destructive: config.allowDestructive,
        allow_unrestricted_launch: config.allowUnrestrictedLaunch,
        timeouts_ms: config.timeouts,
        limits: config.limits,
        workers: Object.values(workers).map((w) => w.info()),
        tools: runtime.snapshot(),
        deep_check: args.deep ? pings : undefined,
      };
      if (args.response_format === 'json') return asJson(info);
      const lines = [
        `${info.server} ${info.version} | Node ${info.node} ${info.arch} | ${info.os} | pid ${info.pid} | ligado há ${info.uptime_s}s`,
        `Modo: ${info.read_only ? 'SOMENTE LEITURA' : 'leitura e modificação'} | combinações destrutivas: ${info.allow_destructive ? 'liberadas' : 'bloqueadas'} | abertura irrestrita: ${info.allow_unrestricted_launch ? 'liberada' : 'bloqueada'}`,
        `Log: ${info.log_file}`,
        'Processos auxiliares:',
        ...info.workers.map((w) => {
          const s = w.stats;
          const p = pings[w.name];
          const deep = p ? ` | teste: ${p.ok ? `OK em ${p.ms} ms (${p.language}, ${p.apartment}, dpi=${p.dpi_aware})` : `FALHOU: ${p.error}`}` : '';
          return `  ${w.name}: ${w.running ? `ativo (pid ${w.pid}, ${w.language})` : 'parado (inicia sob demanda)'}${w.busy ? ' OCUPADO' : ''} | chamadas ${s.calls}, erros ${s.errors}, timeouts ${s.timeouts}, reinícios ${s.restarts}${s.lastError ? ` | último erro: ${clip(s.lastError, 100)}` : ''}${deep}`;
        }),
      ];
      const tools = Object.entries(info.tools);
      if (tools.length) {
        lines.push('Ferramentas usadas:');
        for (const [n, m] of tools) lines.push(`  ${n}: ${m.calls} chamadas, ${m.errors} erros, média ${m.avg_ms} ms, máx ${m.max_ms} ms${m.last_error ? ` | último erro: ${clip(m.last_error, 100)}` : ''}`);
      }
      lines.push(`Prazos (ms): ${Object.entries(info.timeouts_ms).map(([k, v]) => `${k}=${v}`).join(', ')}`);
      return text(lines.join('\n'));
    },
  );

  define(
    {
      name: 'winctl_diag_logs',
      title: 'Ler o log do servidor',
      description: 'Devolve as últimas linhas do log do servidor (uma por evento: horário, nível, ferramenta, duração, resultado). Textos digitados e conteúdo da área de transferência nunca são gravados.',
      shape: {
        lines: z.number().int().min(1).max(config.limits.logTailMax).default(40).describe('Quantas linhas finais'),
        level: z.enum(['debug', 'info', 'warn', 'error']).optional().describe('Mostra só este nível ou acima'),
        tool: z.string().max(80).optional().describe('Mostra só eventos desta ferramenta'),
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'diagnostics',
    },
    async ({ args }) => {
      const order = { debug: 10, info: 20, warn: 30, error: 40 };
      const raw = logger.tail(Math.min(5000, args.lines * 20 + 200));
      const rows = [];
      for (const l of raw) {
        try {
          const o = JSON.parse(l);
          if (args.level && (order[o.level] ?? 0) < order[args.level]) continue;
          if (args.tool && o.tool !== args.tool) continue;
          rows.push(l);
        } catch {
          /* linha parcial */
        }
      }
      const last = rows.slice(-args.lines);
      return text(last.length ? last.join('\n') : 'Nenhuma linha de log corresponde aos filtros.');
    },
  );

  define(
    {
      name: 'winctl_security_check',
      title: 'Verificação de segurança (Smart App Control)',
      description: `Verificação SOMENTE LEITURA: informa se o Smart App Control está ativado, se o servidor roda como administrador e quais bloqueios do Code Integrity (eventos 3033, 3034, 3076, 3077 e 3118) ocorreram na janela de tempo.
Mostra separadamente os bloqueios que citam este projeto (ou o trecho path_contains). Não altera nenhuma configuração do Windows.`,
      shape: {
        since_minutes: z.number().int().min(1).max(10080).default(60).describe('Janela de tempo, em minutos'),
        path_contains: z.string().max(260).optional().describe('Só conta como "do projeto" os bloqueios cuja mensagem contém este trecho (padrão: a pasta do projeto)'),
        max_events: z.number().int().min(1).max(50).default(10).describe('Eventos de amostra retornados'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'diagnostics',
    },
    async ({ args, call }) => {
      const pathFilter = args.path_contains ?? ROOT;
      const r = await call('diag', 'diag.security', { since_minutes: args.since_minutes, path_contains: pathFilter, max_events: args.max_events });
      if (args.response_format === 'json') return asJson(r);
      const lines = [
        `Smart App Control: ${r.smart_app_control}`,
        `Executando como administrador: ${r.is_admin ? 'SIM' : 'não'}`,
        `Bloqueios do Code Integrity nos últimos ${r.window_minutes} min: ${r.block_events_total} no total; ${r.block_events_matching_path} citando "${clip(r.path_filter, 80)}".`,
      ];
      if (r.read_error) lines.push(`Aviso ao ler o log: ${clip(r.read_error, 200)}`);
      if (r.sample.length) {
        lines.push('Amostra (mais recentes primeiro):');
        for (const e of r.sample) lines.push(`  ${e.time} | evento ${e.id} | ${clip(e.message, 260)}`);
      }
      lines.push(r.block_events_matching_path === 0 ? 'Nenhum bloqueio atribuível a este projeto na janela consultada.' : 'ATENÇÃO: há bloqueios citando este projeto; identifique o componente nas linhas acima e não o contorne.');
      return text(lines.join('\n'));
    },
  );

  // Ferramentas de teste: só existem com WINCTL_TEST_TOOLS=1 (usadas pelos testes de estabilidade, nunca em produção).
  if (config.testTools) {
    const workerNames = Object.keys(workers);
    define(
      {
        name: 'winctl_test_sleep',
        title: 'Teste: operação lenta',
        description: 'SOMENTE TESTE. Faz o processo auxiliar escolhido dormir por ms milissegundos, para provar que o prazo (timeout_ms) interrompe a chamada e que as demais ferramentas continuam respondendo.',
        shape: {
          worker: z.enum(workerNames).default('uia'),
          ms: z.number().int().min(1).max(120000).default(5000),
        },
        annotations: TOOL_ANNOTATIONS.read,
        timeout: 'diagnostics',
      },
      async ({ args, call }) => {
        const r = await call(args.worker, 'test.sleep', { ms: args.ms });
        return text(`Dormiu ${r.slept} ms no processo ${args.worker}.`);
      },
    );
    define(
      {
        name: 'winctl_test_fail',
        title: 'Teste: falha simulada',
        description: 'SOMENTE TESTE. Provoca um erro dentro do processo auxiliar escolhido, para provar que a falha de uma ferramenta não afeta as outras.',
        shape: { worker: z.enum(workerNames).default('uia') },
        annotations: TOOL_ANNOTATIONS.read,
        timeout: 'diagnostics',
      },
      async ({ args, call }) => {
        await call(args.worker, 'test.fail', {});
        return text('inesperado: não falhou');
      },
    );
  }
}
