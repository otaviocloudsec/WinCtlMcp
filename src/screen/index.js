import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson } from '../utils/format.js';

export function registerScreenTools({ define, config }) {
  const maxDim = config?.limits?.screenshotDefaultMax ?? 1280;
  define(
    {
      name: 'winctl_screen_info',
      title: 'Informações da tela',
      description: `Lista os monitores (resolução, posição, monitor principal, área útil) e o DPI.
Todas as coordenadas do servidor usam pixels físicos da área de trabalho virtual, com origem no canto superior esquerdo do monitor principal.
Use antes de winctl_screenshot para escolher o monitor.`,
      shape: { response_format: responseFormat },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'screen',
    },
    async ({ args, call }) => {
      const info = await call('screen', 'screen.info');
      if (args.response_format === 'json') return asJson(info);
      const v = info.virtual;
      const lines = [
        `Área de trabalho virtual: ${v.width}x${v.height} px (origem em ${v.x},${v.y}). DPI ${info.dpi}, escala ${info.scale_percent}%.`,
        ...info.monitors.map(
          (m) => `Monitor ${m.index}${m.primary ? ' (principal)' : ''}: ${m.width}x${m.height} px em (${m.x},${m.y}); área útil ${m.work_width}x${m.work_height}; ${m.bits_per_pixel} bpp; ${m.device}`,
        ),
      ];
      return text(lines.join('\n'));
    },
  );

  define(
    {
      name: 'winctl_screenshot',
      title: 'Captura de tela',
      description: `Captura a tela (padrão: monitor principal, maior lado até ${maxDim} px). O resultado traz a escala e a fórmula para converter coordenadas da imagem em coordenadas reais.
Para economizar tokens, prefira region={x,y,width,height} de uma área pequena, ou winctl_ui_find/winctl_window_list quando não precisar ver a tela.`,
      shape: {
        monitor: z.union([z.number().int().min(1).max(16), z.literal('all')]).optional().describe("Monitor (1, 2...) ou 'all'"),
        region: z
          .strictObject({
            x: z.number().int().describe('X inicial (pixels físicos da tela virtual)'),
            y: z.number().int().describe('Y inicial'),
            width: z.number().int().min(1).max(16384),
            height: z.number().int().min(1).max(16384),
          })
          .optional()
          .describe('Só esta região (prioridade sobre monitor)'),
        max_dimension: z.number().int().min(100).max(8000).default(maxDim).describe('Maior lado da imagem, em px (menor = menos tokens)'),
        format: z.enum(['png', 'jpeg']).default('png').describe("'png' (nítido) ou 'jpeg' (menor)"),
        quality: z.number().int().min(30).max(95).default(80).describe('Qualidade JPEG'),
        include_cursor: z.boolean().default(false).describe('Desenha uma mira na posição do mouse'),
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'screen',
    },
    async ({ args, call, config }) => {
      const r = await call('screen', 'screen.capture', {
        monitor: args.monitor,
        region: args.region,
        max_dimension: args.max_dimension,
        format: args.format,
        quality: args.quality,
        include_cursor: args.include_cursor,
        max_bytes: config.limits.imageMaxBytes,
      });
      const reg = r.region;
      const parts = [
        `Captura ${r.width}x${r.height} px (${r.format}, ${r.bytes} bytes) de ${reg.width}x${reg.height} em (${reg.x},${reg.y}). Coordenada real: x = ${reg.x} + x_img / ${r.scale}; y = ${reg.y} + y_img / ${r.scale}.`,
      ];
      // Notas de redução são óbvias pela linha acima; só as demais (cursor, recodificação) são úteis.
      for (const n of r.notes ?? []) if (!n.startsWith('Imagem reduzida')) parts.push(n);
      if (r.blank_suspected) parts.push('AVISO: a imagem parece uniforme (uma só cor). A tela pode estar bloqueada, apagada ou com proteção de conteúdo.');
      return {
        content: [
          { type: 'image', data: r.data, mimeType: r.mime },
          { type: 'text', text: parts.join('\n') },
        ],
      };
    },
  );
}
