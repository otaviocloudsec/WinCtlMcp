import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson } from '../utils/format.js';

export function registerClipboardTools({ define, config }) {
  define(
    {
      name: 'winctl_clipboard_get',
      title: 'Ler área de transferência',
      description: `Lê o texto da área de transferência. Informa se há texto, o tamanho total e os formatos presentes (imagem, arquivos etc.).
Se o conteúdo for muito grande, é cortado em max_chars e truncated=true. Tenta de novo em caso de uso concorrente por outro aplicativo.`,
      shape: {
        max_chars: z.number().int().min(1).max(config.limits.clipboardMaxChars).default(20000).describe('Máximo de caracteres retornados'),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      timeout: 'clipboard',
    },
    async ({ args, call }) => {
      const r = await call('input', 'clip.get', { max_chars: args.max_chars });
      if (args.response_format === 'json') return asJson(r);
      if (!r.has_text) {
        const f = r.formats?.length ? ` Formatos presentes: ${r.formats.join(', ')}.` : ' A área de transferência está vazia.';
        return text(`Sem texto na área de transferência.${f}`);
      }
      return text(`Texto (${r.length} caracteres${r.truncated ? `, cortado em ${args.max_chars}` : ''}):\n${r.text}`);
    },
  );

  define(
    {
      name: 'winctl_clipboard_set',
      title: 'Definir área de transferência',
      description: 'Substitui o conteúdo da área de transferência por um texto (Unicode) e confirma lendo de volta. Para colar, use depois winctl_key_press com "ctrl+v" no campo desejado.',
      shape: {
        text: z.string().min(1).max(config.limits.clipboardMaxChars).describe('Texto a copiar'),
      },
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'clipboard',
      mutating: true,
      redact: ['text'],
    },
    async ({ args, call }) => {
      const r = await call('input', 'clip.set', { text: args.text });
      return text(`Área de transferência definida (${r.length} caracteres). Verificação por leitura: ${r.verified ? 'confirmada' : 'NÃO confirmada (outro aplicativo pode ter alterado o conteúdo)'}.`);
    },
  );

  define(
    {
      name: 'winctl_clipboard_clear',
      title: 'Limpar área de transferência',
      description: 'Esvazia a área de transferência.',
      shape: {},
      annotations: TOOL_ANNOTATIONS.idempotentWrite,
      timeout: 'clipboard',
      mutating: true,
    },
    async ({ call }) => {
      await call('input', 'clip.clear');
      return text('Área de transferência limpa.');
    },
  );
}
