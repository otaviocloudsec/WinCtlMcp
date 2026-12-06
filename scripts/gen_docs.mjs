// Gera docs/FERRAMENTAS.md a partir das definições REAIS das ferramentas (listTools), para a documentação nunca divergir do código.
//   npm run docs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'src', 'index.js')],
  cwd: root,
  env: { ...process.env, WINCTL_TEST_TOOLS: '', WINCTL_READONLY: '', WINCTL_LOG_DIR: path.join(root, 'logs', 'docs') },
  stderr: 'pipe',
});
const client = new Client({ name: 'winctl-gen-docs', version: '1.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
const info = client.getServerVersion();
await client.close();

const typeOf = (s) => {
  if (!s) return '';
  if (s.enum) return s.enum.map((v) => `\`${JSON.stringify(v)}\``).join(' ou ');
  if (s.const !== undefined) return `\`${JSON.stringify(s.const)}\``;
  if (s.anyOf) return s.anyOf.map(typeOf).join(' ou ');
  if (s.oneOf) return s.oneOf.map(typeOf).join(' ou ');
  if (s.type === 'array') return `lista de ${typeOf(s.items) || 'itens'}${s.maxItems ? ` (até ${s.maxItems})` : ''}`;
  if (s.type === 'object') return 'objeto';
  let t = s.type === 'integer' ? 'inteiro' : s.type === 'number' ? 'número' : s.type === 'string' ? 'texto' : s.type === 'boolean' ? 'verdadeiro/falso' : (s.type ?? '');
  const lim = [];
  if (s.minimum !== undefined) lim.push(`mín. ${s.minimum}`);
  if (s.maximum !== undefined) lim.push(`máx. ${s.maximum}`);
  if (s.maxLength !== undefined) lim.push(`até ${s.maxLength} caracteres`);
  if (lim.length) t += ` (${lim.join(', ')})`;
  return t;
};

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n+/g, ' ').trim();

const groups = [
  ['Captura de tela', /^winctl_screen/],
  ['Janelas', /^winctl_window_/],
  ['Acessibilidade (UI Automation)', /^winctl_ui_/],
  ['Mouse', /^winctl_mouse_/],
  ['Teclado', /^winctl_key_/],
  ['Área de transferência', /^winctl_clipboard_/],
  ['Aplicativos', /^winctl_app_/],
  ['Diagnóstico e segurança', /^winctl_(diag|security)_/],
];

const out = [];
out.push('# Ferramentas MCP do winctl');
out.push('');
out.push(`Gerado automaticamente por \`npm run docs\` a partir das definições reais do servidor (${info?.name} ${info?.version}). Não edite à mão.`);
out.push('');
out.push(`Total: **${tools.length} ferramentas**.`);
out.push('');
out.push('## Convenções válidas para todas as ferramentas');
out.push('');
out.push('* **Coordenadas** são sempre pixels físicos da área de trabalho virtual (origem no canto superior esquerdo do monitor principal). A resposta de `winctl_screenshot` informa a escala para converter coordenadas da imagem em coordenadas reais.');
out.push('* **`timeout_ms`** existe em todas as ferramentas: prazo máximo da chamada. Nenhuma chamada fica pendente além dele; se o processo auxiliar travar, ele é encerrado e reiniciado e as outras ferramentas seguem funcionando.');
out.push('* **`response_format`** (`markdown` ou `json`) existe nas ferramentas de consulta. Use `json` quando for processar o resultado.');
out.push('* **Erros** voltam como resultado com `isError: true`, em português, com a causa e o próximo passo sugerido.');
out.push('* **Somente leitura**: com `WINCTL_READONLY=1`, as ferramentas marcadas como "altera o estado" recusam a execução.');
out.push('* **Referências de elementos** (`e1`, `e2`...) são válidas enquanto o processo de UI Automation estiver ativo e são renovadas a cada `winctl_ui_tree` ou `winctl_ui_find`. Se expirarem, repita a busca.');
out.push('');

const used = new Set();
for (const [title, re] of groups) {
  const list = tools.filter((t) => re.test(t.name));
  if (!list.length) continue;
  out.push(`## ${title}`);
  out.push('');
  for (const t of list) {
    used.add(t.name);
    const a = t.annotations ?? {};
    const kind = a.readOnlyHint ? 'somente leitura' : a.destructiveHint ? 'altera o estado (potencialmente destrutiva)' : 'altera o estado';
    const props = t.inputSchema?.properties ?? {};
    const req = new Set(t.inputSchema?.required ?? []);
    out.push(`### \`${t.name}\``);
    out.push('');
    out.push(`**${t.title ?? t.name}** | ${kind}${a.idempotentHint ? ' | idempotente' : ''}`);
    out.push('');
    out.push(t.description.trim());
    out.push('');
    out.push('| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |');
    out.push('|---|---|---|---|---|');
    for (const [name, s] of Object.entries(props)) {
      const def = s.default !== undefined ? `\`${JSON.stringify(s.default)}\`` : '';
      out.push(`| \`${name}\` | ${esc(typeOf(s))} | ${req.has(name) ? 'sim' : 'não'} | ${def} | ${esc(s.description)} |`);
    }
    out.push('');
  }
}
const rest = tools.filter((t) => !used.has(t.name));
if (rest.length) out.push(`<!-- ferramentas sem grupo: ${rest.map((t) => t.name).join(', ')} -->`);

fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'FERRAMENTAS.md'), out.join('\n') + '\n', 'utf8');
console.log(`docs/FERRAMENTAS.md gerado: ${tools.length} ferramentas, ${rest.length} sem grupo.`);
