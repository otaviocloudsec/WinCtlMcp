# winctl: servidor MCP para controlar o Windows

[![CI](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml/badge.svg)](https://github.com/otaviocloudsec/WinCtlMcp/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/otaviocloudsec/WinCtlMcp)](https://github.com/otaviocloudsec/WinCtlMcp/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Servidor MCP (Model Context Protocol) próprio, escrito em Node.js puro, que permite ao Claude ver a tela, listar janelas, inspecionar controles por UI Automation, usar mouse e teclado, ler a área de transferência e abrir aplicativos no Windows 11.

Ele nasceu como alternativa ao Windows MCP do CursorTouch (0.9.1), que neste computador falhou porque o **Smart App Control (SAC)** bloqueou os módulos nativos de Python (`.pyd`) e porque chamadas de captura ficavam pendentes para sempre com o servidor aparecendo como "conectado". O objetivo aqui é o oposto: funcionar **com o SAC ligado, sem exceções, sem administrador e sem nenhuma chamada que fique carregando indefinidamente**.

Toda a documentação está em português. Para a referência completa de cada ferramenta, veja [docs/FERRAMENTAS.md](docs/FERRAMENTAS.md). Para instalar, atualizar e desinstalar, veja [docs/INSTALACAO.md](docs/INSTALACAO.md). Para o que foi testado e o que não foi, veja [docs/TESTES.md](docs/TESTES.md).

## Como funciona, e por que ele convive com o Smart App Control

O SAC só deixa executar código assinado por fornecedores confiáveis ou com boa reputação. Por isso o projeto usa apenas:

* **Node.js** (`node.exe` assinado pela OpenJS Foundation), executando JavaScript puro.
* **Windows PowerShell 5.1** (`powershell.exe`, assinado pela Microsoft), como ponte para as APIs do Windows.
* **Assemblies do .NET Framework assinados pela Microsoft** que já vêm no Windows: `System.Windows.Forms`, `System.Drawing`, `UIAutomationClient`, `UIAutomationTypes` e `System.Web.Extensions`.

Não há módulo nativo (`.node`), Python, DLL ou executável de terceiros, nem código C# compilado em tempo de execução (nada de `Add-Type` com código fonte). As chamadas Win32 que o .NET não expõe, como `SendInput`, são feitas por **reflexão sobre os métodos nativos internos do próprio `System.Windows.Forms`**, que já é código assinado.

Dependências npm, todas JavaScript puro (verificado por `npm run check:native`: nenhum arquivo `.node`, `.dll`, `.exe`, `.pyd`, `.so` ou `.wasm`, nenhum executável do Windows disfarçado e nenhum script de instalação):

| Pacote | Versão | Uso |
|---|---|---|
| `@modelcontextprotocol/server` | 2.4.0 | SDK oficial do MCP (servidor) |
| `zod` | 4.6.7 | Validação dos parâmetros |
| `@modelcontextprotocol/client` | 2.4.0 | Somente testes e geração de documentação (devDependency) |

### Arquitetura

```
Claude Desktop ──STDIO──▶ node src/index.js  (servidor MCP, 42 ferramentas + PowerShell opcional)
                              │
                              ├─ toolRuntime: prazo por chamada, cancelamento, trava de interação,
                              │               modo somente leitura, logs, erros em português
                              │
                              └─ um processo PowerShell persistente POR DOMÍNIO (isolados):
                                   screen   (STA)  captura de tela        System.Drawing
                                   windows  (STA)  janelas e aplicativos  reflexão Win32
                                   input    (STA)  mouse, teclado, área de transferência
                                   uia      (MTA)  UI Automation          UIAutomationClient
                                   diag     (STA)  Smart App Control, sistema, serviços e logs (leitura)
                                   files    (STA)  ZIP e Lixeira           System.IO.Compression
                              (arquivos: Node puro, assíncrono; PowerShell: um processo novo por chamada)
```

Cada domínio roda no seu próprio processo. Se a acessibilidade travar, a captura de tela, o mouse e o teclado continuam respondendo. Cada chamada tem um prazo rígido: ao estourar, o processo auxiliar é encerrado e reiniciado sob demanda, e a ferramenta devolve um erro claro em vez de ficar pendente. Isso foi provado nos testes (veja a seção de testes).

### Estrutura de pastas

```
src/index.js                ponto de entrada (STDIO)
src/config.js               padrões, arquivo de configuração e variáveis de ambiente
src/server/                 criação do servidor, runtime das ferramentas, cliente dos processos auxiliares
src/screen|windows|accessibility|input|clipboard|applications|diagnostics/
                            módulos de tela, janelas, UI Automation, entrada, clipboard, apps e diagnóstico
src/filesystem|system|powershell/ módulos de arquivos, consultas de sistema e PowerShell opcional
src/workers/                scripts de cada processo auxiliar e infraestrutura comum
src/utils/                  erros, trava assíncrona, logs, formatação
scripts/                    instalador do Claude Desktop, verificação de binários, geração de docs
test/unit/                  testes unitários (node:test), incluindo políticas de arquivos e PowerShell
test/integration/           testes de integração em 6 estágios e janela de teste (WPF)
docs/                       FERRAMENTAS.md, INSTALACAO.md, TESTES.md
logs/                       winctl.log (JSON por linha) e relatórios dos testes
```

## Ferramentas (42, mais `winctl_powershell` quando ligado)

| Domínio | Ferramentas |
|---|---|
| Captura de tela | `winctl_screen_info`, `winctl_screenshot` (imagem MCP real, PNG ou JPEG, tela, monitor ou região, independente da UI Automation) |
| Janelas | `winctl_window_list`, `winctl_window_active`, `winctl_window_action` (ativar, minimizar, maximizar, restaurar, fechar, mover e redimensionar), `winctl_window_wait` |
| Acessibilidade | `winctl_ui_tree`, `winctl_ui_find`, `winctl_ui_info`, `winctl_ui_action` (invocar, alternar, expandir, recolher, selecionar, focar), `winctl_ui_set_text`, `winctl_ui_select_option`, `winctl_ui_click` (confere se nada cobre o elemento antes de clicar e traz a janela dele à frente), `winctl_ui_from_point`, `winctl_ui_wait` |
| Mouse | `winctl_mouse_position`, `winctl_mouse_move`, `winctl_mouse_click` (simples, duplo, triplo, direito, com modificadores), `winctl_mouse_button`, `winctl_mouse_drag`, `winctl_mouse_scroll` |
| Teclado | `winctl_key_type` (Unicode), `winctl_key_press` (atalhos como `ctrl+shift+s`), `winctl_key_hold`, `winctl_key_sequence` (sequência com tempo) |
| Área de transferência | `winctl_clipboard_get`, `winctl_clipboard_set` (com verificação por leitura), `winctl_clipboard_clear` |
| Aplicativos | `winctl_app_list`, `winctl_app_info`, `winctl_app_launch` (com política de segurança), `winctl_process_stop` (fechamento educado; à força só com `WINCTL_ALLOW_DESTRUCTIVE=1`) |
| Sistema | `winctl_system_query`: informações do Windows, CPU, memória e discos (`info`), processos que mais consomem (`top`), serviços (`services`), log de eventos (`events`, `logs`). Somente leitura |
| Arquivos | `winctl_fs_list`, `winctl_fs_search` (nome e conteúdo), `winctl_fs_read` (partes de arquivos, vários de uma vez), `winctl_fs_write`, `winctl_fs_edit` (substituições exatas, tudo ou nada), `winctl_fs_batch` (mkdir, copy, move, rename, delete para a Lixeira, zip, unzip, stat em uma só chamada) |
| PowerShell (opcional) | `winctl_powershell`: vários comandos por chamada na mesma sessão, saída, erros, código de saída e prazo. Usa o PowerShell 7 mais novo instalado (`pwsh`, 7.7 quando houver) e cai para o Windows PowerShell 5.1. **Desligado por padrão** |
| Diagnóstico | `winctl_diag_status` (com `deep=true` prova que nada está travado), `winctl_diag_logs`, `winctl_security_check` (Smart App Control e Code Integrity, somente leitura) |

Fluxo recomendado para o Claude: `winctl_screenshot` para ver, `winctl_window_list` para achar a janela, `winctl_ui_find` ou `winctl_ui_tree` para localizar controles, `winctl_ui_action` ou `winctl_ui_set_text` para agir (mais confiável que coordenadas) e, quando não houver elemento acessível, mouse e teclado. Depois, confirmar com nova captura.

## Prazos, limites e estabilidade

Prazos padrão por chamada (todos ajustáveis com `timeout_ms` na própria chamada, no arquivo de configuração ou por variável de ambiente):

| Domínio | Padrão | Observação |
|---|---|---|
| Captura de tela | 10 s | |
| Entrada simples (mouse, teclado) | 5 s | operações longas estendem o prazo automaticamente, ou são recusadas |
| Janelas | 5 s | |
| Acessibilidade | 10 s | busca e árvore têm também limite de elementos e de tempo interno |
| Ações de UI | 5 s | |
| Esperas (`*_wait`) | 10 s | até 60 s |
| Abrir aplicativo | 10 s | |
| Diagnóstico | 15 s | |

Limites: árvore de UI com profundidade padrão 3 (máximo 8) e 150 elementos (máximo 600); busca com até 100 resultados; texto digitado até 5000 caracteres; sequência de teclado até 100 passos e 30 s; resposta de texto limitada a 25000 caracteres.

Garantias de estabilidade:

* Nenhuma chamada fica pendente além do seu prazo.
* O cancelamento feito pelo cliente encerra a chamada na hora.
* Operações que mexem em mouse ou teclado nunca se misturam (trava de interação com prazo); ferramentas de leitura continuam respondendo durante elas.
* Se uma chamada de mouse ou teclado falha por prazo, queda do processo ou cancelamento, o servidor solta automaticamente botões e modificadores que possam ter ficado presos.
* Erro em uma ferramenta vira um resultado `isError` em português, com a causa e o próximo passo, e não afeta as outras.
* Processos auxiliares ociosos por 5 minutos são encerrados; ao fechar a conexão, o servidor encerra tudo sem deixar processo órfão.

## Segurança

* Sem administrador: nenhuma ferramenta pede elevação. Se a janela alvo estiver elevada, o Windows recusa a entrada e a ferramenta explica isso.
* Parâmetros validados com esquemas estritos (parâmetros desconhecidos são recusados).
* Sem execução irrestrita de comandos. `winctl_app_launch` só abre: apelidos seguros (`notepad`, `calc`, `paint`, `explorer`, `charmap` e poucos outros), executáveis instalados em Program Files, Windows, WindowsApps ou `%LOCALAPPDATA%\Programs`, documentos comuns (texto, PDF, Office, imagens, áudio, vídeo, HTML), pastas e URLs `http`, `https`, `mailto` e `ms-settings`. Interpretadores (cmd, PowerShell, wscript, mshta, rundll32, node, python, git, Windows Terminal e outros), scripts, instaladores, caminhos de rede e esquemas como `file:` e `javascript:` são sempre recusados. O caminho real é conferido (links simbólicos, junções, nomes 8.3, fluxos alternativos `a.txt:x` e pontos finais `cmd.exe.`). Argumentos que executariam outro programa ou script (`--renderer-cmd-prefix`, `--gpu-launcher`, `--no-sandbox`, caminhos `.exe`/`.bat`/`.ps1`, caminhos UNC) são recusados, e `explorer` não recebe argumentos.
* Atalhos destrutivos ou que abrem caminhos para executar comandos (`Alt+F4`, `Win+L`, `Win+R`, `Win+X`) ficam bloqueados, assim como segurar a tecla Win com `winctl_key_hold`. Fechar uma janela específica (`winctl_window_action close`) ou um processo (`winctl_process_stop`) é sempre educado, como clicar no X: o aplicativo pode pedir para salvar. Encerrar à força e apagar permanentemente exigem `WINCTL_ALLOW_DESTRUCTIVE=1`. Processos do sistema e o próprio servidor nunca são encerrados.
* Arquivos: as ferramentas `winctl_fs_*` só agem dentro de `fsRoots` (padrão: a pasta do usuário), conferem o caminho real (um link não leva para fora), nunca alteram Windows, Program Files ou ProgramData e não tocam pastas de credenciais (`.ssh`, `.aws`, perfis de navegador, cofres do Windows) salvo `allowSensitivePaths`. Apagar manda para a Lixeira. Extração de ZIP recusa entradas que saiam da pasta de destino e conteúdo acima de 4 GB.
* **PowerShell executa qualquer coisa** e ignora as regras acima. Por isso `winctl_powershell` vem desligado e nem aparece para o Claude; ligue com `WINCTL_ENABLE_POWERSHELL=1` só se quiser esse nível de acesso. Cada comando executado é registrado no log. Nada altera a política de execução do PowerShell.
* **Limite importante:** quem controla teclado e mouse controla o computador. As regras acima fecham os atalhos óbvios, mas o Claude ainda pode, por exemplo, abrir o menu Iniciar e digitar o nome de um programa. Trate o servidor como acesso total à sessão do Windows e use `readOnly: true` quando só precisar ver a tela.
* Separação leitura e escrita: `WINCTL_READONLY=1` faz o servidor recusar todas as ferramentas que alteram o estado, mantendo as de consulta.
* Logs em `logs/winctl.log` (JSON por linha com horário, ferramenta, duração e resultado). Texto digitado, conteúdo da área de transferência e argumentos de programas **nunca** são gravados.
* Nenhuma alteração em políticas, Registro ou segurança do Windows. A única leitura de Registro é `HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy` (valor `VerifiedAndReputablePolicyState`), somente para informar se o SAC está ligado.

## Configuração

Ordem de prioridade: variáveis de ambiente, depois `winctl.config.json` (veja `winctl.config.example.json`), depois os padrões.

| Variável | Efeito |
|---|---|
| `WINCTL_READONLY=1` | Modo somente leitura |
| `WINCTL_ALLOW_DESTRUCTIVE=1` | Libera `Alt+F4`, `Win+L`, `Win+R`, `Win+X`, segurar a tecla Win, encerrar processos à força e apagar arquivos permanentemente |
| `WINCTL_DISABLE_TOOLS=a,b` | Não registra estas ferramentas (ex.: `winctl_ui_wait,winctl_key_sequence`). Cada ferramenta a menos é texto a menos enviado ao Claude em toda conversa. Também pode ir em `disabledTools` no `winctl.config.json`. |
| `WINCTL_ENABLE_POWERSHELL=1` | Liga `winctl_powershell` (desligado por padrão) |
| `WINCTL_FS_ROOTS=C:\\Users\\voce;D:\\Projetos` | Pastas onde as ferramentas de arquivos podem agir (padrão: a pasta do usuário). Também `fsRoots` no `winctl.config.json` |
| `WINCTL_ALLOW_SENSITIVE_PATHS=1` | Permite acessar pastas de credenciais (`.ssh`, perfis de navegador...) |
| `WINCTL_ALLOW_UNRESTRICTED_LAUNCH=1` | Relaxa as regras de pasta e extensão do `winctl_app_launch` (a lista de bloqueio continua) |
| `WINCTL_LOG_LEVEL` | `debug`, `info`, `warn` ou `error` |
| `WINCTL_LOG_DIR` | Pasta dos logs (padrão: `logs/` do projeto) |
| `WINCTL_TIMEOUT_<DOMÍNIO>_MS` | Prazo padrão, por exemplo `WINCTL_TIMEOUT_SCREEN_MS=15000` |
| `WINCTL_IDLE_MS` | Ociosidade antes de encerrar um processo auxiliar |
| `WINCTL_PREWARM=screen,uia` | Inicia esses processos auxiliares junto com o servidor |
| `WINCTL_TEST_TOOLS=1` | Só para testes: expõe `winctl_test_sleep` e `winctl_test_fail` |

## Uso rápido

```
npm ci                          instala as dependências (JavaScript puro)
npm run check:native            confirma que não há binários nativos
npm test                        testes unitários
npm run test:integration        6 estágios com servidor real (mexe no mouse e no teclado por cerca de 1 minuto)
npm run claude:install          registra o servidor no Claude Desktop (com backup)
```

Depois de registrar, **feche o Claude Desktop por completo (bandeja do sistema) e abra de novo**. Detalhes, atualização, desinstalação e restauração do backup: [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Diagnóstico

* `winctl_diag_status` com `deep=true`: testa cada processo auxiliar com uma chamada real e mostra a latência, o modo de linguagem do PowerShell, chamadas, erros, timeouts e reinícios.
* `winctl_diag_logs`: últimas linhas do log, com filtro por nível e por ferramenta.
* `winctl_security_check`: estado do SAC, se o servidor roda como administrador e os eventos do Code Integrity (3033, 3034, 3076, 3077, 3118) na janela de tempo escolhida, separando os que citam este projeto.

Se algo for bloqueado pelo SAC, **não contorne**: identifique o componente no evento 3077 (ou 3033/3034) do log `Microsoft-Windows-CodeIntegrity/Operational` e abandone aquela abordagem.

## Limitações conhecidas

* Controles antigos do Windows Forms e de outros kits MSAA aparecem como "Pane" genérico, sem padrões de interação. Nesses casos use `winctl_ui_click` (coordenadas) ou mouse e teclado.
* Janelas elevadas (administrador), a tela de bloqueio e a área de trabalho segura (UAC) não aceitam entrada de um processo comum. Isso é uma proteção do Windows e não é contornado.
* As referências de elementos (`e1`, `e2`...) são perdidas se o processo de UI Automation for reiniciado (por timeout, por exemplo); basta repetir `winctl_ui_find` ou `winctl_ui_tree`.
* Aplicativos baseados em Chromium (Electron, navegadores) só expõem a árvore completa quando a acessibilidade está ativada neles. Isso não foi testado aqui.
* `winctl_key_press` usa códigos de tecla virtuais; teclas de pontuação dependem do layout do teclado. Para texto, prefira `winctl_key_type`, que independe do layout.
* Nomes de controles na UI Automation seguem o idioma do aplicativo.
* O primeiro uso de cada domínio, ou após 5 minutos parado, inclui a partida do processo PowerShell (cerca de 1 s neste computador).
* Validado no Windows 11 em um monitor; outros sistemas e configurações podem variar.

## Economia de tokens

* Descrições das ferramentas e dos parâmetros foram encurtadas: elas são enviadas ao Claude no início de toda conversa.
* `winctl_screenshot` agora usa no máximo 1280 px no maior lado (antes 1568), o que reduz cerca de um terço dos tokens de cada imagem. Para economizar mais, capture só uma região (`region`) ou use `max_dimension` menor.
* `winctl_ui_tree` devolve no máximo 100 elementos por padrão (antes 150).
* Ferramentas que você não usa podem ser desligadas com `WINCTL_DISABLE_TOOLS` ou `disabledTools`.
* Depois de mudar descrições, regenere `docs/FERRAMENTAS.md` com `npm run docs`.

## Coordenação entre agentes

Para evitar alterações duplicadas quando Claude, Codex ou outra pessoa trabalharem no projeto, leia [AGENTS.md](AGENTS.md) antes de editar. Claude e Codex também têm instruções específicas em [CLAUDE.md](CLAUDE.md) e [CODEX.md](CODEX.md). Trabalhe em uma branch própria e entregue mudanças pela PR protegida da main.

## Créditos

Agradecimento especial a **the_lazy_arta** pela colaboração e pelo apoio no desenvolvimento deste projeto.

- Discord: `the_lazy_arta`
- GitHub: [zfr9696kgn-star](https://github.com/zfr9696kgn-star)
