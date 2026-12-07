# Testes e validação

Este documento diferencia três estados:

* Implementado: o código existe.
* Executado: as suítes foram rodadas em ambiente local de desenvolvimento.
* Validado: os resultados foram conferidos por fontes independentes, como a janela de teste e os registros do Windows.

Os resultados e tempos podem variar conforme o sistema e a configuração usados.

## Resultado

| Suíte | Como rodar | Resultado registrado |
|---|---|---|
| Unitários (teclas, política de abertura, filesystem, seleção de PowerShell, manifesto da extensão, handshake STDIO, trava assíncrona, configuração, JSON ASCII e logs) | npm test | 58 de 58 passaram neste checkout |
| Integração, 6 estágios, com servidor por STDIO e cliente MCP oficial | npm run test:integration | Requer PowerShell normal e desktop Windows; o ambiente isolado bloqueou os workers pelo AuthorizationManager antes das verificações de UI |
| Dependências sem código nativo | npm run check:native | 1259 arquivos examinados, 14 pacotes, 0 binários e 0 scripts de instalação |

Os testes geram relatórios e logs dentro de logs/. Revise esses arquivos antes de compartilhá-los, pois registros locais podem incluir detalhes do sistema.

## O que cada estágio cobre

Estágio 1, inicialização. Versão do Node, dependências travadas no lock, ausência de binários nativos, partida do servidor e handshake MCP, registro de 42 ferramentas de produção e 2 de teste com PowerShell opcional desligado, descrições, esquemas, anotações, criação do log e teste de ida e volta nos 6 processos auxiliares.

Estágio 2, captura. A ferramenta winctl_screenshot devolve conteúdo de imagem MCP. Os testes conferem decodificação do PNG, dimensões e tamanho informados, imagem não vazia, captura de região, JPEG, cursor, erro para monitor inexistente e capturas consecutivas. A janela de teste é usada para verificar a captura. Imagens de tela não são incluídas neste pacote.

Estágio 3, controle. Janelas (listar, filtrar, ativar, minimizar, maximizar, restaurar, fechar, mover, redimensionar e aguardar com prazo). Mouse (mover, clique simples e duplo, botão direito, pressionar e soltar, arrastar, rolagem e modificador) confirmado pela janela de teste. Teclado (texto Unicode, atalhos, repetição e sequência com tempo) também confirmado pela janela de teste. O foco é conferido antes de digitar. Área de transferência (escrever, ler e colar com Ctrl+V; o conteúdo anterior é restaurado). Aplicativos (listar, obter informações, encerrar e aplicar a política de abertura).

Estágio 4, acessibilidade. Árvore, limites de profundidade e elementos, busca por id, nome e tipo, propriedades, invocar, alternar estado, definir texto, selecionar itens e abas, expandir menus, aguardar elementos e tratar referências expiradas. Os efeitos são confirmados pela janela de teste.

Estágio 5, estabilidade. Chamadas consecutivas e simultâneas, serialização de movimentos do mouse, prazos, cancelamento, reinício de processo auxiliar, isolamento de erros, recusa de parâmetros inválidos, modo somente leitura e soltura automática de teclas e botões após cancelamento.

Estágio 6, Smart App Control. O roteiro inclui consultas independentes para verificar o estado informado pelo servidor, consultar o log Code Integrity com Get-WinEvent, ler o Registro sem alterações e examinar estaticamente o código em busca de mudanças de política ou proteção. O resultado depende da configuração do computador onde o teste for executado.

As novas ferramentas de arquivos, a seleção de PowerShell e as opções do manifesto MCPB também têm cobertura unitária de política: raízes permitidas, links para fora da raiz, caminhos UNC, fluxos alternativos, pastas de credenciais, seleção de versões, fallback, placeholders sem valor e tamanho padrão de captura. O teste end-to-end de `winctl_fs_*`, `winctl_system_query` e `winctl_powershell` deve ser repetido em uma sessão Windows normal antes de declarar a release validada.

Os testes também conferem que o log do servidor é JSON válido, registra horário, ferramenta, duração e resultado, não grava textos digitados nem o conteúdo da área de transferência, e que o encerramento não deixa processos auxiliares órfãos.

## Validação por cliente MCP

A conexão com um cliente MCP foi conferida: o servidor iniciou, registrou as ferramentas e respondeu ao diagnóstico. A captura de tela foi exercitada e validada como imagem. As ferramentas que escrevem na tela, acessibilidade e abertura de aplicativos foram validadas separadamente com a janela de teste; não foram exercitadas pelo cliente MCP durante essa validação.

## O que não foi testado

* Ferramentas de arquivos, sistema e PowerShell acionadas end-to-end diretamente pelo cliente MCP.
* Vários monitores, escalas de DPI diferentes, Windows 10.
* Janelas elevadas, tela bloqueada e UAC.
* Aplicativos Chromium e Electron, cuja árvore de acessibilidade depende da configuração do próprio aplicativo.
* Janelas muito grandes, uso contínuo por horas e muitos reinícios de processos auxiliares.
* Compatibilidade universal com Smart App Control. Atualizações do Windows, Node.js ou PowerShell podem alterar o resultado.

## Como repetir

npm test
npm run check:native
npm run test:integration

Durante o teste de integração, o cursor se move dentro da janela de teste, e o teclado só é usado após confirmar o foco nela. A janela de teste é um programa WPF em PowerShell, que usa assemblies do .NET Framework assinados pela Microsoft.
