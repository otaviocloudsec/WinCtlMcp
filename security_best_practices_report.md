# Auditoria de segurança — WinCtl MCP

## Resumo executivo

Foi feita uma revisão estática do projeto Node.js/JavaScript, módulos `.mjs`, scripts PowerShell, documentação, configuração e manifesto npm extraídos do ZIP. Não foram encontrados tokens, chaves privadas, credenciais, arquivos `.env`, logs ou dados pessoais no conteúdo distribuído. Também não há dependências nativas ou scripts de instalação declarados no lockfile original.

O principal risco residual é intencional: o servidor pode controlar a sessão gráfica do Windows. As proteções existentes reduzem a superfície de execução de processos, mas não transformam um cliente MCP conectado em um agente de baixa confiança.

## Escopo e método

- Linguagens: JavaScript/ESM, módulos `.mjs` e PowerShell 5.1.
- Frameworks: SDK MCP oficial e Zod; não há framework web.
- Busca por segredos: nomes e conteúdos com padrões de API keys, tokens, senhas, chaves privadas, `.env` e logs.
- Revisão de execução: criação de processos, argumentos, caminhos, esquemas de URL, entrada de teclado/mouse e logs.
- Revisão de publicação: arquivos temporários, caches, dependências vendorizadas e caminhos locais.

## Achados

### SEC-001 — Nenhum segredo ou dado pessoal exposto

**Severidade:** Informativo — nenhum problema identificado.

Não foram localizados arquivos `.env`, logs, dumps, certificados, chaves privadas ou credenciais. A configuração usa apenas flags e limites locais em `src/config.js:73-101`; o projeto não exige API key ou token.

### SEC-002 — Controle amplo da sessão gráfica por design

**Severidade:** Alta — risco operacional dependente do cliente MCP.

**Impacto:** Um cliente comprometido ou autorizado pode observar a tela, ler/alterar a área de transferência, digitar, mover o mouse e abrir aplicativos na sessão do Windows.

**Evidência:** As tools são registradas pelo runtime em `src/server/toolRuntime.js:105-136`; as entradas são encaminhadas a workers PowerShell em `src/server/WorkerClient.js:104-110`; o modo somente leitura é aplicado em `src/server/toolRuntime.js:111` e configurado em `src/config.js:87-89`.

**Mitigações já presentes:** `WINCTL_READONLY=1`, bloqueio de atalhos destrutivos, validação estrita de esquemas e limites de tamanho/tempo. A documentação pública também recomenda clientes confiáveis e modo somente leitura.

**Recomendação:** manter o transporte STDIO local, usar `WINCTL_READONLY=1` sempre que possível e só liberar escrita para clientes revisados. Não habilitar `WINCTL_ALLOW_DESTRUCTIVE` ou `WINCTL_ALLOW_UNRESTRICTED_LAUNCH` por padrão.

### SEC-003 — Abertura de aplicativos restringida por política

**Severidade:** Informativo — controle positivo identificado.

`src/applications/policy.js:35-55` bloqueia interpretadores e ferramentas de sistema; `src/applications/policy.js:77-84` recusa argumentos que poderiam carregar comandos, scripts, extensões externas ou caminhos de rede; e `src/applications/policy.js:202-230` valida extensão, caminho real e raízes permitidas.

## Limitações e risco residual

- Uma sessão Windows já desbloqueada concede ao servidor o mesmo alcance prático que uma pessoa usando a interface. Isso é uma característica do produto, não um vazamento de segredo.
- `WINCTL_ALLOW_UNRESTRICTED_LAUNCH=1` relaxa parte da política de caminhos e extensões; deve ser tratado como opção avançada e temporária.
- Logs locais e relatórios de teste podem conter metadados do sistema; a pasta `logs/` foi adicionada ao `.gitignore` e deve ser revisada antes de qualquer publicação.

## Resultado

O repositório está adequado para publicação do ponto de vista de exposição acidental de segredos, com o risco operacional do produto documentado e mitigado por padrões seguros. Recomenda-se repetir a auditoria em cada alteração que adicionar dependências, transporte remoto, autenticação ou novas tools.

## Revisões posteriores

### Revisão de 06/12/2026 (PR fix/ps-encoding-bom)

Escopo: restauração do BOM UTF8 nos 14 scripts `.ps1`, `.gitattributes` e `test/unit/encoding.test.js`. Tudo abaixo foi verificado na máquina Windows de desenvolvimento.

1. Nenhum segredo: a varredura de padrões de token (GitHub, AWS, chave privada, `sk-`, `xox`) nos arquivos rastreados e novos retornou 0 ocorrências.
2. Nenhum arquivo local versionado: `.env`, `winctl.config.json`, `logs/`, `*.log` e `*.zip` seguem no `.gitignore`; só `.env.example` é rastreado.
3. Nenhum caminho ou email pessoal nos arquivos rastreados.
4. `npm audit --omit=dev`: 0 vulnerabilidades.

### SEC-004: scripts PowerShell sem BOM

**Severidade:** Baixa (robustez, sem evidência de exploração).

Sem BOM, o Windows PowerShell 5.1 lê o `.ps1` como ANSI e corrompe literais acentuados, o que pode alterar mensagens e comparações de texto dentro dos workers. A correção restaura o BOM nos 14 arquivos e adiciona `test/unit/encoding.test.js`, que falha se qualquer `.ps1` perder o BOM ou tiver erro de sintaxe ou acento corrompido no 5.1 e no PowerShell 7. Prova de regressão: removendo o BOM de `src/workers/common.ps1`, 2 dos 5 testes do arquivo falharam; com o BOM restaurado, os 5 passaram.