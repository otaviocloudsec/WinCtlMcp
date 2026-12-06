import * as z from 'zod/v4';

/** Campos de entrada reutilizados pelas ferramentas. */

export const responseFormat = z
  .enum(['markdown', 'json'])
  .default('markdown')
  .describe("'markdown' (compacto) ou 'json' (completo)");

export const hwnd = z.number().int().min(1).describe('Identificador da janela (hwnd), obtido em winctl_window_list');
export const optHwnd = z.number().int().min(1).optional().describe('Identificador da janela (hwnd). Se omitido, usa a janela em primeiro plano.');

export const ref = z
  .string()
  .regex(/^e\d+$/, "Referência inválida: use o valor 'ref' retornado por winctl_ui_tree, winctl_ui_find ou winctl_ui_from_point (ex.: e12)")
  .describe("Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado");

export const coord = z.number().int().min(-32768).max(32767);
export const optX = coord.optional().describe('Coordenada X em pixels físicos da tela virtual');
export const optY = coord.optional().describe('Coordenada Y em pixels físicos da tela virtual');
export const reqX = coord.describe('Coordenada X em pixels físicos da tela virtual (origem no canto superior esquerdo do monitor principal)');
export const reqY = coord.describe('Coordenada Y em pixels físicos da tela virtual');

export const mouseButton = z.enum(['left', 'right', 'middle']).default('left').describe('Botão do mouse');
export const modifiers = z
  .array(z.enum(['ctrl', 'shift', 'alt', 'win']))
  .max(4)
  .optional()
  .describe('Modificadores mantidos pressionados durante o clique, por exemplo ["ctrl"]');

export const controlType = z
  .string()
  .regex(/^[A-Za-z]{2,30}$/, 'Tipo inválido')
  .describe('Tipo do controle: Button, CheckBox, ComboBox, Edit, Hyperlink, List, ListItem, Menu, MenuItem, Tab, TabItem, Text, Tree, TreeItem, Window, Pane, Document, DataGrid...');

export const TOOL_ANNOTATIONS = {
  read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  idempotentWrite: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

export { z };
