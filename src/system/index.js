import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, clip } from '../utils/format.js';
import { ValidationError } from '../utils/errors.js';

/** Uma única ferramenta para as consultas de sistema: menos definições enviadas ao modelo em cada conversa. */
export function registerSystemTools({ define }) {
  define(
    {
      name: 'winctl_system_query',
      title: 'Consultar o sistema',
      description: `Consultas SOMENTE LEITURA: info (Windows, CPU, memória, discos), top (processos que mais usam CPU ou memória), services (serviços; filtros name_contains e state), events (log de eventos: log, levels 1=crítico 2=erro 3=aviso 4=info, since_minutes, source), logs (lista os logs existentes).`,
      shape: {
        query: z.enum(['info', 'top', 'services', 'events', 'logs']),
        sort_by: z.enum(['cpu', 'memory']).default('cpu').describe('top: ordenação'),
        name_contains: z.string().max(100).optional().describe('services/logs: filtro de nome'),
        state: z.enum(['Running', 'Stopped', 'Paused']).optional().describe('services: estado'),
        log: z.string().max(200).default('System').describe("events: nome do log (System, Application, 'Microsoft-Windows-.../Operational')"),
        levels: z.array(z.number().int().min(1).max(5)).max(5).default([1, 2, 3]).describe('events: níveis'),
        source: z.string().max(200).optional().describe('events: provedor (origem)'),
        since_minutes: z.number().int().min(1).max(43200).default(1440).describe('events: janela de tempo'),
        limit: z.number().int().min(1).max(200).default(20),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'system',
    },
    async ({ args, call }) => {
      const q = args.query;
      if (q === 'info') {
        const r = await call('diag', 'sys.info');
        if (args.response_format === 'json') return asJson(r);
        return text([
          `${r.os} (versão ${r.version}, build ${r.build}, ${r.architecture}) | ligado há ${r.uptime_hours} h | ${r.model}`,
          `CPU: ${r.cpu} | ${r.cores} núcleos / ${r.logical_processors} lógicos | uso ${r.cpu_load_percent}%`,
          `Memória: ${r.memory_total_gb} GB, ${r.memory_used_percent}% em uso`,
          ...r.disks.map((d) => `Disco ${d.drive}${d.label ? ` (${d.label})` : ''}: ${d.free_gb} GB livres de ${d.size_gb} GB`),
        ].join('\n'));
      }
      if (q === 'top') {
        const r = await call('diag', 'sys.top', { sort_by: args.sort_by, limit: args.limit });
        if (args.response_format === 'json') return asJson(r);
        return text([`Processos por ${args.sort_by === 'memory' ? 'memória' : 'CPU'} (CPU em % da máquina toda):`, ...r.processes.map((p) => `pid ${p.pid} ${p.name}: CPU ${p.cpu_percent}% | ${p.memory_mb} MB`)].join('\n'));
      }
      if (q === 'services') {
        const r = await call('diag', 'sys.services', { name_contains: args.name_contains, state: args.state, limit: args.limit });
        if (args.response_format === 'json') return asJson(r);
        if (!r.services.length) return text('Nenhum serviço corresponde aos filtros.');
        return text([`${r.services.length} de ${r.total_matches} serviço(s):`, ...r.services.map((s) => `${s.name} | ${s.state} | ${s.start}${s.pid ? ` | pid ${s.pid}` : ''} | ${clip(s.display, 60)}`)].join('\n'));
      }
      if (q === 'events') {
        if (/[\u0000-\u001f]/.test(args.log)) throw new ValidationError('Nome de log inválido.');
        const r = await call('diag', 'sys.events', { log: args.log, levels: args.levels, since_minutes: args.since_minutes, limit: args.limit, source: args.source });
        if (args.response_format === 'json') return asJson(r);
        if (!r.events.length) return text(`Nenhum evento em "${r.log}" com esses filtros.`);
        return text([`${r.events.length} evento(s) em "${r.log}" (mais recentes primeiro):`, ...r.events.map((e) => `${e.time} ${e.level} ${e.source} #${e.id}: ${e.message}`)].join('\n'));
      }
      const r = await call('diag', 'sys.logs', { name_contains: args.name_contains });
      if (args.response_format === 'json') return asJson(r);
      return text([`${r.logs.length} log(s) com registros:`, ...r.logs.map((l) => `${l.name} (${l.records})`)].join('\n'));
    },
  );
}
