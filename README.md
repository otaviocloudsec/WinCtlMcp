# WinCtl MCP

[![CI](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml/badge.svg)](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/otaviocloudsec/WinCtlMcp)](https://github.com/otaviocloudsec/WinCtlMcp/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Servidor MCP local para Windows, escrito em Node.js, que permite a um cliente MCP observar e interagir com a sessão gráfica por STDIO. Ele usa JavaScript puro e processos auxiliares do Windows PowerShell 5.1, sem módulos nativos de terceiros.

O servidor foi projetado para funcionar sem privilégios de administrador e com limites explícitos de tempo, tamanho e escopo. Como ele pode controlar mouse, teclado, janelas, área de transferência e abertura de aplicativos, trate-o como acesso amplo à sessão local.

## Recursos

- Captura de tela em PNG/JPEG, por monitor ou região.
- Listagem, inspeção e ações sobre janelas.
- UI Automation para árvore, busca, foco, texto, seleção e ações em controles.
- Mouse, teclado e área de transferência.
- Listagem e abertura de aplicativos com política de segurança.
- Diagnóstico dos workers, logs e Smart App Control/Code Integrity em modo somente leitura.
- Workers PowerShell isolados por domínio, com timeout, cancelamento e reinício sob demanda.

### Tools MCP

O projeto expõe 34 tools de produção, agrupadas por domínio:

| Domínio | Tools |
| --- | --- |
| Tela | `winctl_screen_info`, `winctl_screenshot` |
| Janelas | `winctl_window_list`, `winctl_window_active`, `winctl_window_action`, `winctl_window_wait` |
| UI Automation | `winctl_ui_tree`, `winctl_ui_find`, `winctl_ui_info`, `winctl_ui_action`, `winctl_ui_set_text`, `winctl_ui_select_option`, `winctl_ui_click`, `winctl_ui_from_point`, `winctl_ui_wait` |
| Mouse | `winctl_mouse_position`, `winctl_mouse_move`, `winctl_mouse_click`, `winctl_mouse_button`, `winctl_mouse_drag`, `winctl_mouse_scroll` |
| Teclado | `winctl_key_type`, `winctl_key_press`, `winctl_key_hold`, `winctl_key_sequence` |
| Área de transferência | `winctl_clipboard_get`, `winctl_clipboard_set`, `winctl_clipboard_clear` |
| Aplicativos | `winctl_app_list`, `winctl_app_info`, `winctl_app_launch` |
| Diagnóstico | `winctl_diag_status`, `winctl_diag_logs`, `winctl_security_check` |

Não há resources nem prompts MCP registrados atualmente. A referência completa dos parâmetros é gerada a partir das definições reais pelo comando `npm run docs` e fica em [docs/FERRAMENTAS.md](docs/FERRAMENTAS.md).

## Pré-requisitos

- Windows 11; outras versões e configurações podem variar.
- Node.js 20.3 ou mais recente.
- Windows PowerShell 5.1, incluído no Windows.
- Nenhum privilégio de administrador.

## Instalação

No PowerShell, dentro da pasta do repositório:

```powershell
npm install
npm run build
```

`npm run build` valida as dependências instaladas e falha se encontrar binários nativos, executáveis disfarçados ou scripts de instalação inesperados. Em uma instalação reproduzível, use `npm ci` no lugar de `npm install`.

## Configuração

O servidor aceita `winctl.config.json` (modelo em [winctl.config.example.json](winctl.config.example.json)) e variáveis `WINCTL_*`. O arquivo [.env.example](.env.example) lista exemplos seguros, mas o servidor não carrega `.env` sozinho: exporte as variáveis no shell ou coloque-as no campo `env` do cliente MCP.

Para começar com menor risco, mantenha:

```text
WINCTL_READONLY=1
WINCTL_ALLOW_DESTRUCTIVE=0
WINCTL_ALLOW_UNRESTRICTED_LAUNCH=0
```

As variáveis de ambiente têm prioridade sobre `winctl.config.json`, que por sua vez tem prioridade sobre os padrões internos. Consulte a tabela completa em [docs/FERRAMENTAS.md](docs/FERRAMENTAS.md) e os detalhes operacionais em [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Configuração em clientes MCP

O exemplo abaixo usa o formato `mcpServers` aceito por Claude Desktop. Codex Desktop, Cursor e clientes compatíveis com MCP STDIO usam a mesma ideia: substitua os dois caminhos pelo caminho absoluto da sua cópia do repositório e preserve as barras invertidas escapadas no JSON.

```json
{
  "mcpServers": {
    "winctl": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\Users\\SEU_USUARIO\\WinCtlMcp\\src\\index.js"
      ],
      "env": {
        "WINCTL_READONLY": "1",
        "WINCTL_LOG_LEVEL": "info"
      }
    }
  }
}
```

O `command` também pode ser `node` quando o cliente herdar um `PATH` que contenha o Node.js. O caminho do arquivo `src/index.js` deve ser absoluto. Depois de salvar a configuração, reinicie o cliente MCP por completo.

Para Claude Desktop, o instalador reversível incluído no projeto pode criar a entrada e fazer backup da configuração existente:

```powershell
npm run claude:status
npm run claude:install
```

Use `node scripts/claude_desktop_config.mjs install --dry-run` para simular a alteração.

## Executar localmente

O servidor fala o protocolo MCP por STDIO; por isso, não escreva mensagens de diagnóstico em stdout.

```powershell
npm start
```

Para verificar a dependência nativa, rodar testes e regenerar a documentação:

```powershell
npm run check:native
npm test
npm run docs
```

O teste de integração abre uma janela de teste, move o cursor e envia entradas por cerca de um minuto. Não use mouse ou teclado durante sua execução:

```powershell
npm run test:integration
```

Os testes unitários podem ser executados em qualquer ambiente Node compatível. A integração precisa de Windows, PowerShell, desktop desbloqueado e uma sessão gráfica comum. Veja resultados e limitações em [docs/TESTES.md](docs/TESTES.md).

## Segurança e privacidade

- O modo somente leitura pode ser ativado com `WINCTL_READONLY=1`.
- `winctl_app_launch` bloqueia interpretadores, scripts, instaladores, caminhos UNC e esquemas não permitidos por padrão.
- Atalhos destrutivos e abertura irrestrita permanecem desativados por padrão.
- Não há credenciais ou tokens necessários para executar o projeto.
- Logs registram metadados operacionais, mas não devem receber texto digitado, conteúdo da área de transferência ou argumentos de programas.
- Não publique a pasta `logs/`, arquivos `.env` ou `winctl.config.json`; todos estão no `.gitignore`.

Quem controla a entrada da sessão pode, em princípio, abrir e usar programas pela interface. Use este servidor somente com clientes confiáveis, prefira `WINCTL_READONLY=1` quando possível e revise as permissões do cliente MCP.

## Créditos

Agradecimento especial a **the_lazy_arta** pela colaboração e pelo apoio no desenvolvimento deste projeto.

- Discord: `the_lazy_arta`
- GitHub: [zfr9696kgn-star](https://github.com/zfr9696kgn-star)

## Estrutura

```text
src/index.js              entrada STDIO do servidor
src/server/               registro de tools, runtime e workers
src/<domínio>/             implementação Node.js e ponte PowerShell
src/workers/               scripts PowerShell dos processos auxiliares
scripts/                   instalação do Claude, testes auxiliares e docs
test/unit/                 testes rápidos com node:test
test/integration/          testes com servidor real e janela Windows
docs/                      referência de tools, instalação e testes
```

## Licença

Distribuído sob a licença [MIT](LICENSE).
