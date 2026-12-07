# Instalação, manutenção, atualização e desinstalação

## Requisitos

* Windows 11. Outras configurações podem variar. O Smart App Control pode permanecer ligado.
* Node.js 20.3 ou mais novo, instalado a partir do instalador oficial (o `node.exe` é assinado pela OpenJS Foundation). Neste computador: Node 26.13.1 em `C:\Program Files\nodejs\node.exe`.
* Windows PowerShell 5.1, que já vem no Windows (`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`).
* Nenhum privilégio de administrador, em nenhuma etapa.
* Acesso ao registro npm somente para o `npm ci` (instala pacotes de JavaScript puro).

## Método 1: arrastar o .mcpb ou .dxt (sem terminal)

1. Baixe o `.mcpb` (ou `.dxt`, idêntico) da página de releases do projeto.
2. No Claude Desktop, abra Configurações, aba Extensões, e arraste o arquivo para a área de instalação.
3. Confirme, ajuste as opções e ative a extensão.

O pacote é autocontido: leva o código, as dependências de produção (somente JavaScript) e o ícone. Não há `npm ci`, build nem `claude:install`. Para atualizar, instale o arquivo da versão nova por cima. Para remover, use o botão de remover da própria aba Extensões.

Para gerar o pacote a partir do código: `npm ci` e `npm run package`. A saída fica em `release/`. A verificação automática (`npm run verify:mcpb`) extrai numa pasta limpa, confere manifesto, ícone, dependências, ausência de binários, BOM dos `.ps1` e ausência de `.env`, `winctl.config.json` e logs, e faz o handshake MCP.

## Método 2: instalação pelo terminal

Atalho: `npm run setup` executa `npm ci`, `npm run build` e `npm run claude:install` em sequência. O passo a passo abaixo detalha cada etapa.

### Passo a passo

1. A pasta do projeto fica em `%USERPROFILE%\WinCtlMcp`. Abra o PowerShell nela.
2. Instale as dependências a partir do `package-lock.json`, que fixa as versões exatas:

   ```
   npm ci
   ```

3. Confirme que nenhuma dependência traz código nativo (o que o Smart App Control bloquearia):

   ```
   npm run check:native
   ```

   O esperado é `RESULTADO: OK, somente JavaScript e dados.`

4. Rode os testes unitários:

   ```
   npm test
   ```

5. Rode o teste de integração dos 6 estágios. Ele abre uma janela de teste própria e usa mouse e teclado só dentro dela, mas por cerca de um minuto o cursor vai se mexer, então não use o mouse nesse período:

   ```
   npm run test:integration
   ```

   O relatório fica em `logs\relatorio_integracao.md` e o log do servidor de teste em `logs\integration_server.log`.

6. Registre o servidor no Claude Desktop (faz backup e preserva os outros servidores, inclusive o CursorTouch `windows-mcp`):

   ```
   npm run claude:install
   ```

   Para só simular: `node scripts/claude_desktop_config.mjs install --dry-run`.

7. **Reinicie o Claude Desktop por completo**: feche pela bandeja do sistema (ícone perto do relógio, opção de sair) e abra de novo. O aplicativo só lê a configuração ao iniciar.

8. Em uma conversa nova, peça por exemplo: "tire um screenshot da minha tela e liste as janelas abertas". O servidor `winctl` deve aparecer na lista de ferramentas e a captura deve voltar como imagem.

## Qual arquivo de configuração é alterado

O Claude Desktop deste computador (versão 18.x, instalado como MSIX, pacote `claude_<id-da-instalacao>`) guarda e lê a configuração em:

```
%USERPROFILE%\AppData\Local\Claude-Data\<id-da-instalacao>\claude_desktop_config.json
```

Isso foi comprovado pelo log do próprio aplicativo (`%USERPROFILE%\AppData\Local\Claude\Logs\mcp.log`): ao iniciar, ele só subiu os servidores listados nesse arquivo. O arquivo é reescrito pelo aplicativo a cada inicialização, por isso a gravação é feita com o aplicativo aberto apenas se for seguida de um reinício completo.

Existem dois caminhos mais antigos que **o aplicativo não lê**: `%USERPROFILE%\AppData\Local\Packages\claude_<id-da-instalacao>\LocalCache\Roaming\Claude\claude_desktop_config.json` e `%USERPROFILE%\AppData\Roaming\Claude\claude_desktop_config.json` (o segundo é um redirecionamento do Windows para o primeiro). O instalador procura primeiro o arquivo de `Claude-Data`. Para usar outro arquivo: `node scripts/claude_desktop_config.mjs install --config <caminho>`.

Entrada que é adicionada, com caminhos absolutos:

```json
"winctl": {
  "command": "C:\\Program Files\\nodejs\\node.exe",
  "args": ["C:\\caminho\\para\\WinCtlMcp\\src\\index.js"]
}
```

O CursorTouch (`windows-mcp`) **não é removido nem alterado**. As duas entradas podem coexistir; se preferir usar só o `winctl`, desative o outro pelas configurações do Claude Desktop, por sua conta.

Para mudar o comportamento (somente leitura, prazos, atalhos destrutivos), acrescente um bloco `"env"` à entrada, por exemplo `"env": { "WINCTL_READONLY": "1" }`, ou crie `winctl.config.json` na pasta do projeto (modelo em `winctl.config.example.json`). Depois, reinicie o Claude Desktop.

Ao empacotar como extensão MCPB, as mesmas opções aparecem em `manifest.json`: modo somente leitura, PowerShell opcional, ações destrutivas, raízes de arquivos, pastas sensíveis, ferramentas desligadas, tamanho padrão das capturas e nível de log. As pastas selecionadas são passadas como argumentos ao servidor. Placeholders de opções sem valor são ignorados; não é necessário editar `src/index.js` ou criar uma segunda ferramenta para aplicar essas preferências.

## Backups e restauração

Cada `install` e `uninstall` cria dois backups com a data e a hora no nome: um ao lado do arquivo de configuração e outro em `%USERPROFILE%\WinCtlMcp\backups\<código do arquivo>\`. O código (8 caracteres) identifica de qual arquivo de configuração o backup veio, e o arquivo `ORIGEM.txt` na pasta diz qual é. Assim, restaurar um arquivo nunca usa o backup de outro. O estado original (sem o `winctl`) usa o prefixo `winctl-backup`; cópias de segurança tiradas antes de uma restauração ou remoção usam `winctl-prev`.

O backup do arquivo de configuração usado pelo aplicativo segue este formato:

```
%USERPROFILE%\WinCtlMcp\backups\<codigo-do-arquivo>\claude_desktop_config.json.winctl-backup-<data-hora>
```

Uma cópia idêntica fica ao lado do arquivo de configuração, na pasta `Claude-Data`.

Para voltar ao estado anterior ao `winctl`:

```
node scripts/claude_desktop_config.mjs restore --yes
```

Sem `--yes` ele só mostra qual backup usaria. O estado atual é salvo antes de ser substituído. Restauração manual: copie o arquivo de backup por cima do `claude_desktop_config.json` e reinicie o Claude Desktop.

Para ver o estado atual (sem mostrar valores de variáveis de ambiente): `npm run claude:status`.

## Atualização

1. Feche o Claude Desktop.
2. Substitua os arquivos do projeto pela nova versão, preservando `winctl.config.json` e a pasta `logs`.
3. `npm ci` (instala exatamente o que o novo `package-lock.json` define).
4. `npm run check:native`, `npm test` e `npm run test:integration`.
5. `npm run docs` para regenerar `docs\FERRAMENTAS.md`.
6. Se o caminho do Node ou do projeto mudou, rode `npm run claude:install` de novo (ele atualiza a entrada).
7. Abra o Claude Desktop.

Para atualizar o SDK do MCP: altere a versão no `package.json`, rode `npm install`, confira o `package-lock.json`, rode `npm run check:native` e todos os testes. Só considere a atualização aceita se o teste de integração continuar com todas as verificações passando e sem eventos do Code Integrity.

## Desinstalação

1. `npm run claude:uninstall` (remove somente a entrada `winctl`, com backup).
2. Reinicie o Claude Desktop.
3. Se quiser, apague a pasta `%USERPROFILE%\WinCtlMcp`. Não há serviço, tarefa agendada, entrada no Registro nem arquivo fora da pasta do projeto, exceto os backups ao lado do `claude_desktop_config.json`, que você pode apagar.

## Onde ficam os logs

* Servidor: `%USERPROFILE%\WinCtlMcp\logs\winctl.log` (JSON por linha, rotação automática em 5 MB, até 5 arquivos). Pelo próprio Claude: ferramenta `winctl_diag_logs`.
* Windows, bloqueios do Smart App Control: Visualizador de Eventos, `Aplicativos e Serviços > Microsoft > Windows > CodeIntegrity > Operational`. Ou pela ferramenta `winctl_security_check`.

## Solução de problemas

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| O `winctl` não aparece no Claude Desktop | O aplicativo não foi reiniciado por completo, ou o JSON ficou inválido | Feche pela bandeja e abra de novo. Rode `npm run claude:status`. |
| Erro ao iniciar um processo auxiliar citando "política de execução" | A política de execução do PowerShell bloqueou scripts locais (marca de download) | **Sem alterar nenhuma política**, remova a marca de download: `Get-ChildItem -Recurse %USERPROFILE%\WinCtlMcp -Filter *.ps1 \| Unblock-File` |
| "O Windows aceitou N de M eventos de entrada" | A janela em primeiro plano está elevada (administrador), ou a tela está bloqueada, ou há um aviso do UAC | Ative uma janela comum. O Windows não permite entrada em janelas elevadas por processos comuns, e isso não é contornado. |
| "A referência 'eN' é desconhecida ou expirou" | O processo de UI Automation foi reiniciado | Repita `winctl_ui_find` ou `winctl_ui_tree`. |
| Uma chamada terminou com "excedeu N ms e foi cancelada" | O aplicativo alvo não respondeu a tempo | O processo auxiliar já foi reiniciado. Tente de novo, com `timeout_ms` maior se fizer sentido, ou confira se o aplicativo travou. |
| Controles aparecem como "Pane" sem padrões | Aplicativo antigo (Windows Forms, MSAA) | Use `winctl_ui_click` (coordenadas) ou mouse e teclado. |
| Bloqueio do Smart App Control | Algum componente sem reputação foi carregado | Rode `winctl_security_check`, identifique o componente no evento 3077, 3033 ou 3034 e **não contorne**: abandone aquela abordagem. |
