# WinCtlMcp — servidor MCP para Windows

[![CI](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml/badge.svg)](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/otaviocloudsec/WinCtlMcp?label=release&cacheSeconds=60)](https://github.com/otaviocloudsec/WinCtlMcp/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

O **WinCtlMcp** é um servidor [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) escrito em Node.js que permite a clientes como Claude Desktop, Codex Desktop e Cursor consultar e controlar uma sessão do Windows.

Ele usa JavaScript, Windows PowerShell e APIs .NET já disponíveis no Windows. Não usa módulos nativos Node, Python, DLLs de terceiros ou executáveis compilados em tempo de execução. Essa arquitetura foi escolhida para conviver com o Smart App Control (SAC) sem exigir administrador.

> O servidor controla a sessão gráfica. Mesmo com as políticas de segurança ativadas, trate-o como acesso sensível ao computador e habilite somente as capacidades necessárias.

## O que o servidor disponibiliza

Nesta versão, a interface MCP é composta por **42 ferramentas de produção**. `winctl_powershell` é uma ferramenta adicional, desligada por padrão, que só aparece quando for explicitamente habilitada.

| Área | Ferramentas |
| --- | --- |
| Tela | `winctl_screen_info`, `winctl_screenshot` |
| Janelas | `winctl_window_list`, `winctl_window_active`, `winctl_window_action`, `winctl_window_wait` |
| UI Automation | `winctl_ui_tree`, `winctl_ui_find`, `winctl_ui_info`, `winctl_ui_action`, `winctl_ui_set_text`, `winctl_ui_select_option`, `winctl_ui_click`, `winctl_ui_from_point`, `winctl_ui_wait` |
| Mouse | `winctl_mouse_position`, `winctl_mouse_move`, `winctl_mouse_click`, `winctl_mouse_button`, `winctl_mouse_drag`, `winctl_mouse_scroll` |
| Teclado | `winctl_key_type`, `winctl_key_press`, `winctl_key_hold`, `winctl_key_sequence` |
| Área de transferência | `winctl_clipboard_get`, `winctl_clipboard_set`, `winctl_clipboard_clear` |
| Aplicativos | `winctl_app_list`, `winctl_app_info`, `winctl_app_launch`, `winctl_process_stop` |
| Sistema | `winctl_system_query` para informações do Windows, processos, serviços e eventos |
| Arquivos | `winctl_fs_list`, `winctl_fs_search`, `winctl_fs_read`, `winctl_fs_write`, `winctl_fs_edit`, `winctl_fs_batch` |
| Diagnóstico | `winctl_diag_status`, `winctl_diag_logs`, `winctl_security_check` |
| Opcional | `winctl_powershell`, somente com `WINCTL_ENABLE_POWERSHELL=1` |

O projeto não registra resources ou prompts MCP nesta versão; a integração pública é feita por ferramentas.

Documentação detalhada: [referência das ferramentas](docs/FERRAMENTAS.md), [instalação e manutenção](docs/INSTALACAO.md) e [testes](docs/TESTES.md).

## Requisitos

- Windows 11. Outras versões e configurações podem variar.
- Node.js **20.3 ou mais recente**.
- Windows PowerShell 5.1, incluído no Windows.
- Sessão gráfica desbloqueada para capturas, UI Automation, mouse e teclado.
- Administrador não é necessário.

## Instalação

Há dois métodos. Escolha um.

### Método 1: arrastar o arquivo, sem terminal

Não precisa de Git, npm nem comandos. O pacote já traz as dependências.

1. Baixe `winctlmcp-vX.Y.Z-win32.mcpb` (ou o `.dxt`, que é idêntico) na [página de releases](https://github.com/otaviocloudsec/WinCtlMcp/releases).
2. No Claude Desktop, abra **Configurações, Extensões**.
3. Arraste o arquivo para a área "Arraste arquivos .MCPB ou .DXT aqui para instalar" e confirme.
4. Ajuste as opções da extensão (somente leitura, PowerShell, pastas permitidas) e ative-a.

Requisitos: apenas o Claude Desktop, que já inclui o Node.js usado pela extensão. Se o Windows marcar o arquivo como baixado da internet, o pacote continua funcionando, pois o servidor não depende de scripts externos.

Para conferir a integridade, compare o SHA-256 do arquivo com o `sha256sums.txt` da release.

### Método 2: terminal, a partir do código

Na raiz do projeto, com Node.js 20.3 ou mais recente:

```powershell
npm run setup
```

Esse comando executa `npm ci`, `npm run build` (verificação de dependências nativas, esperado `RESULTADO: OK, somente JavaScript e dados.`) e `npm run claude:install`, que grava a configuração com backup e preserva os outros servidores MCP.

Feche o Claude Desktop pela bandeja do sistema e abra-o novamente. Para consultar o estado sem exibir valores de ambiente:

```powershell
npm run claude:status
```

### Gerar o pacote você mesmo

```powershell
npm ci
npm run package
```

O comando monta o pacote em `release/`, com `node_modules` de produção, ícone (`assets/icon.png`) e os `.ps1` com BOM UTF-8. Ele roda `npm run verify:mcpb` ao final: extrai o pacote numa pasta limpa, inicia o servidor e confirma `initialize` e `tools/list`. Para verificar um arquivo qualquer: `npm run verify:mcpb -- caminho\do\arquivo.mcpb`.

A release é automática: ao entrar na `main` uma versão nova do `package.json`, o workflow `.github/workflows/release.yml` cria a tag `vX.Y.Z` e anexa `.mcpb`, `.dxt`, código-fonte e `sha256sums.txt`.

Detalhes de atualização, backup, restauração e desinstalação estão em [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Configuração

### `.env.example`

O repositório inclui [.env.example](.env.example) como uma lista segura das variáveis disponíveis. O servidor **não carrega `.env` automaticamente**: isso evita que uma configuração escondida altere uma sessão MCP.

Use o arquivo como referência e replique os valores no bloco `env` do cliente MCP ou defina-os no PowerShell antes de iniciar:

```powershell
Copy-Item .env.example .env
$env:WINCTL_READONLY = '1'
$env:WINCTL_FS_ROOTS = 'C:\Users\SEU_USUARIO\Documents;D:\Projetos'
$env:WINCTL_SCREENSHOT_MAX_DIMENSION = '1280'
npm start
```

Variáveis mais importantes:

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `WINCTL_READONLY` | `0` | Bloqueia ferramentas que alteram o computador quando `1`. |
| `WINCTL_FS_ROOTS` | pasta do usuário | Lista de raízes permitidas para `winctl_fs_*`, separadas por `;`. |
| `WINCTL_ENABLE_POWERSHELL` | `0` | Expõe `winctl_powershell`; essa ferramenta pode executar comandos arbitrários. |
| `WINCTL_ALLOW_DESTRUCTIVE` | `0` | Libera exclusão permanente, encerramento forçado e atalhos destrutivos. |
| `WINCTL_ALLOW_SENSITIVE_PATHS` | `0` | Permite pastas de credenciais; mantenha desligado normalmente. |
| `WINCTL_SCREENSHOT_MAX_DIMENSION` | `1280` | Maior lado padrão das capturas, em pixels. |
| `WINCTL_DISABLE_TOOLS` | vazio | Desliga ferramentas por nome, separadas por vírgula. |
| `WINCTL_LOG_LEVEL` | `info` | `debug`, `info`, `warn` ou `error`. |

Também é possível usar `winctl.config.json`; o modelo está em [winctl.config.example.json](winctl.config.example.json). Não versione a cópia real, pois ela pode conter caminhos pessoais.

### Configuração da extensão MCPB

O [manifest.json](manifest.json) expõe essas opções na tela de configuração da extensão. As pastas escolhidas são recebidas como argumentos e convertidas em `fsRoots`; placeholders sem valor são ignorados.

## Conectar manualmente em um cliente MCP

Para Claude Desktop, Codex Desktop, Cursor ou outro cliente que aceite `mcpServers`, use um caminho absoluto para o projeto. Este exemplo é válido em JSON:

```json
{
  "mcpServers": {
    "winctlmcp": {
      "command": "node",
      "args": [
        "C:\\Users\\SEU_USUARIO\\Documents\\Codex\\WinCtlMcp\\src\\index.js"
      ],
      "env": {
        "WINCTL_READONLY": "1",
        "WINCTL_FS_ROOTS": "C:\\Users\\SEU_USUARIO\\Documents;D:\\Projetos",
        "WINCTL_ENABLE_POWERSHELL": "0",
        "WINCTL_SCREENSHOT_MAX_DIMENSION": "1280",
        "WINCTL_LOG_LEVEL": "info"
      }
    }
  }
}
```

Se `node` não estiver no `PATH`, substitua `command` pelo caminho completo, por exemplo `C:\\Program Files\\nodejs\\node.exe`. Depois de salvar a configuração, reinicie completamente o cliente.

## Rodar localmente

O servidor usa STDIO e fica aguardando mensagens MCP; isso é esperado quando executado diretamente:

```powershell
npm start
```

Para uma execução real, prefira iniciar pelo cliente MCP. Para testar sem alterar o sistema:

```powershell
$env:WINCTL_READONLY = '1'
npm start
```

O servidor grava logs estruturados em `logs/winctl.log`. Texto digitado, conteúdo da área de transferência e argumentos de programas não são gravados.

## Testes e validação

```powershell
npm test
npm run build
npm run docs
```

- `npm test`: testes unitários de configuração, manifesto, políticas, arquivos, PowerShell, teclas e infraestrutura.
- `npm run build`: rejeita dependências nativas e scripts de instalação inesperados.
- `npm run docs`: regenera [docs/FERRAMENTAS.md](docs/FERRAMENTAS.md).
- `npm run test:integration`: executa seis estágios em uma sessão Windows real, incluindo uma janela WPF e movimentos de mouse/teclado. Não rode enquanto outra pessoa ou automação estiver usando a sessão.

O teste de integração pode ser limitado por políticas do PowerShell, sessão bloqueada, UAC ou falta de desktop interativo. Nesse caso, registre a limitação; não considere a integração aprovada apenas porque os testes unitários passaram.

## Segurança e limites

- O modo `WINCTL_READONLY=1` é recomendado para consultas.
- `winctl_powershell` fica desligado por padrão porque pode executar qualquer comando e ignora as demais políticas de arquivos e aplicativos.
- Ferramentas de arquivo ficam limitadas a `WINCTL_FS_ROOTS`, conferem caminhos reais e enviam exclusões para a Lixeira por padrão.
- Pastas de credenciais, como `.ssh`, `.aws` e perfis de navegador, são bloqueadas por padrão.
- `winctl_app_launch` permite apenas alvos aprovados; interpretadores, scripts, caminhos de rede e esquemas perigosos são recusados.
- O servidor não pede elevação e não altera políticas, Registro ou configurações de segurança do Windows.
- Teclado e mouse ainda podem controlar a sessão; use o servidor somente com clientes e instruções confiáveis.

Leia [SECURITY.md](SECURITY.md) antes de habilitar permissões adicionais.

## Arquitetura

```text
src/index.js                 entrada: confere Node e dependências
src/main.js                  inicia o servidor MCP por STDIO
src/server/                  runtime, schemas e clientes dos workers
src/screen|windows|.../      módulos de ferramentas por domínio
src/filesystem/              arquivos com raízes e políticas de segurança
src/system/                  consultas de sistema somente leitura
src/powershell/              PowerShell opcional, desligado por padrão
src/workers/                 processos auxiliares PowerShell isolados
scripts/                     verificação, documentação e integração com Claude
test/unit/                   testes rápidos e determinísticos
test/integration/            testes reais da sessão Windows
docs/                        instalação, testes e referência das ferramentas
```

Cada domínio PowerShell roda em um processo separado. Chamadas têm prazo, cancelamento e reinício sob demanda para evitar que uma ferramenta fique pendente indefinidamente.

## Solução de problemas

| Sintoma | Ação recomendada |
| --- | --- |
| "Server disconnected" logo após iniciar | Rode `npm ci` na pasta do projeto (cada download novo precisa disso) e reinicie o cliente. O motivo exato fica em `logs/startup-error.log`. |
| O servidor não aparece no cliente | Feche o cliente pela bandeja e abra novamente; confirme `npm run claude:status`. |
| Uma opção da extensão não surte efeito | Confira a versão do `manifest.json`, remova placeholders `${user_config...}` sem valor e reinicie o cliente. |
| Worker PowerShell falha ao iniciar | Confirme PowerShell 5.1 e, se necessário, remova a marca de download dos `.ps1` com `Unblock-File`; não altere políticas de execução. |
| UI Automation não encontra controles | Refaça `winctl_ui_find` ou `winctl_ui_tree`; referências expiram quando o worker reinicia. |
| Entrada é recusada | Ative uma janela não elevada, desbloqueie a sessão e verifique se `WINCTL_READONLY=1` está impedindo a ação. |
| Smart App Control bloqueia algo | Use `winctl_security_check`, identifique o evento do Code Integrity e não tente contornar a proteção. |

## Coordenação entre agentes

Antes de editar, leia [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) e [CODEX.md](CODEX.md). Eles registram o estado compartilhado entre Claude, Codex e colaboradores para evitar a implementação duplicada das ferramentas de arquivos, sistema, PowerShell, configuração da extensão e workers.

## Créditos

O projeto é mantido por `otaviocloudsec` e conta com a colaboração técnica de **the_lazy_arta**, que contribuiu para a evolução do servidor, das ferramentas de arquivos/sistema/PowerShell, dos testes e da experiência de empacotamento da extensão.

Se você usar ou modificar este projeto, preserve este crédito e consulte o histórico do repositório para atribuir mudanças futuras corretamente.

- Discord: **the_lazy_arta**
- GitHub: [zfr9696kgn-star](https://github.com/zfr9696kgn-star)

## Licença

Distribuído sob a licença [MIT](LICENSE).
