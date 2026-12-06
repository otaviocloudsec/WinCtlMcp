import { McpServer } from '@modelcontextprotocol/server';
import { SERVER_NAME, VERSION } from '../config.js';
import { createToolRuntime } from './toolRuntime.js';
import { registerScreenTools } from '../screen/index.js';
import { registerWindowTools } from '../windows/index.js';
import { registerAccessibilityTools } from '../accessibility/index.js';
import { registerInputTools } from '../input/index.js';
import { registerClipboardTools } from '../clipboard/index.js';
import { registerApplicationTools } from '../applications/index.js';
import { registerDiagnosticTools } from '../diagnostics/index.js';
import { registerFilesystemTools } from '../filesystem/index.js';
import { registerSystemTools } from '../system/index.js';
import { registerPowerShellTools } from '../powershell/index.js';

const INSTRUCTIONS = `Servidor de controle do Windows (winctl). Fluxo recomendado:
1) winctl_screenshot para ver a tela e winctl_window_list para achar a janela (hwnd).
2) Prefira interagir por elementos: winctl_ui_find ou winctl_ui_tree (refs) e depois winctl_ui_action, winctl_ui_set_text ou winctl_ui_select_option. Isso é mais confiável que coordenadas.
3) Use mouse e teclado (winctl_mouse_*, winctl_key_*) quando não houver elemento acessível. Antes de digitar, garanta o foco na janela e no campo.
4) Confirme o resultado com uma nova captura ou com winctl_ui_info.
Arquivos: winctl_fs_* (caminhos absolutos; várias operações de uma vez com winctl_fs_batch). Sistema, serviços e logs: winctl_system_query.
Coordenadas são sempre pixels físicos da tela virtual. Toda ferramenta tem prazo (timeout_ms) e nunca fica pendente; erros trazem a causa e o próximo passo.`;

/** Fábrica chamada pelo transporte: cada conexão recebe um McpServer novo; os workers (processos PowerShell) são compartilhados. */
export function createServer({ config, logger, workers, state }) {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION }, { instructions: INSTRUCTIONS });
  const runtime = createToolRuntime({ server, config, logger, workers, state });
  registerScreenTools(runtime);
  registerWindowTools(runtime);
  registerAccessibilityTools(runtime);
  registerInputTools(runtime);
  registerClipboardTools(runtime);
  registerApplicationTools(runtime);
  registerDiagnosticTools(runtime);
  registerFilesystemTools(runtime);
  registerSystemTools(runtime);
  registerPowerShellTools(runtime);
  logger.info('ferramentas registradas', { total: runtime.registry.length, somenteLeitura: config.readOnly });
  return server;
}
