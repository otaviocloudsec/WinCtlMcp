# Ferramentas MCP do winctl

Gerado automaticamente por `npm run docs` a partir das definições reais do servidor (winctl 1.2.0). Não edite à mão.

Total: **42 ferramentas**.

## Convenções válidas para todas as ferramentas

* **Coordenadas** são sempre pixels físicos da área de trabalho virtual (origem no canto superior esquerdo do monitor principal). A resposta de `winctl_screenshot` informa a escala para converter coordenadas da imagem em coordenadas reais.
* **`timeout_ms`** existe em todas as ferramentas: prazo máximo da chamada. Nenhuma chamada fica pendente além dele; se o processo auxiliar travar, ele é encerrado e reiniciado e as outras ferramentas seguem funcionando.
* **`response_format`** (`markdown` ou `json`) existe nas ferramentas de consulta. Use `json` quando for processar o resultado.
* **Erros** voltam como resultado com `isError: true`, em português, com a causa e o próximo passo sugerido.
* **Somente leitura**: com `WINCTL_READONLY=1`, as ferramentas marcadas como "altera o estado" recusam a execução.
* **Referências de elementos** (`e1`, `e2`...) são válidas enquanto o processo de UI Automation estiver ativo e são renovadas a cada `winctl_ui_tree` ou `winctl_ui_find`. Se expirarem, repita a busca.

## Captura de tela

### `winctl_screen_info`

**Informações da tela** | somente leitura | idempotente

Lista os monitores (resolução, posição, monitor principal, área útil) e o DPI.
Todas as coordenadas do servidor usam pixels físicos da área de trabalho virtual, com origem no canto superior esquerdo do monitor principal.
Use antes de winctl_screenshot para escolher o monitor.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

### `winctl_screenshot`

**Captura de tela** | somente leitura | idempotente

Captura a tela (padrão: monitor principal, maior lado até 1280 px). O resultado traz a escala e a fórmula para converter coordenadas da imagem em coordenadas reais.
Para economizar tokens, prefira region={x,y,width,height} de uma área pequena, ou winctl_ui_find/winctl_window_list quando não precisar ver a tela.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `monitor` | inteiro (mín. 1, máx. 16) ou `"all"` | não |  | Monitor (1, 2...) ou 'all' |
| `region` | objeto | não |  | Só esta região (prioridade sobre monitor) |
| `max_dimension` | inteiro (mín. 100, máx. 8000) | não | `1280` | Maior lado da imagem, em px (menor = menos tokens) |
| `format` | `"png"` ou `"jpeg"` | não | `"png"` | 'png' (nítido) ou 'jpeg' (menor) |
| `quality` | inteiro (mín. 30, máx. 95) | não | `80` | Qualidade JPEG |
| `include_cursor` | verdadeiro/falso | não | `false` | Desenha uma mira na posição do mouse |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

## Janelas

### `winctl_window_list`

**Listar janelas** | somente leitura | idempotente

Lista as janelas de nível superior visíveis e com título, da mais à frente para a mais ao fundo.
Cada linha traz hwnd, estado (normal, minimized, maximized), se está em primeiro plano, processo, tamanho e posição em pixels físicos.
Use o hwnd nas demais ferramentas (winctl_window_action, winctl_ui_tree...). Filtros: title_contains, title_regex, process_name, pid.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `title_contains` | texto (até 200 caracteres) | não |  | Trecho do título (sem diferenciar maiúsculas) |
| `title_regex` | texto (até 200 caracteres) | não |  | Expressão regular aplicada ao título (sem diferenciar maiúsculas) |
| `process_name` | texto (até 100 caracteres) | não |  | Nome do processo, com ou sem .exe (ex.: 'notepad') |
| `pid` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador do processo |
| `include_hidden` | verdadeiro/falso | não | `false` | Inclui janelas ocultas e sem título (útil só para diagnóstico) |
| `limit` | inteiro (mín. 1, máx. 200) | não | `50` | Máximo de janelas retornadas |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_window_active`

**Janela ativa** | somente leitura | idempotente

Retorna a janela em primeiro plano (hwnd, título, processo, estado, tamanho e posição). Se nenhuma estiver, informa o motivo provável (tela bloqueada ou área de trabalho segura).

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_window_action`

**Controlar janela** | altera o estado | idempotente

Ativa, minimiza, maximiza, restaura, fecha (close: como clicar no X; o app pode pedir para salvar) ou move/redimensiona (move_resize com x, y, width, height) uma janela e confirma o resultado.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `hwnd` | inteiro (mín. 1, máx. 9007199254740991) | sim |  | Identificador da janela (hwnd), obtido em winctl_window_list |
| `action` | `"activate"` ou `"minimize"` ou `"maximize"` ou `"restore"` ou `"close"` ou `"move_resize"` | sim |  | Ação a executar |
| `x` | inteiro (mín. -32768, máx. 32767) | não |  | move_resize: nova posição X |
| `y` | inteiro (mín. -32768, máx. 32767) | não |  | move_resize: nova posição Y |
| `width` | inteiro (mín. 50, máx. 32767) | não |  | move_resize: nova largura |
| `height` | inteiro (mín. 50, máx. 32767) | não |  | move_resize: nova altura |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_window_wait`

**Aguardar janela** | somente leitura | idempotente

Aguarda até que apareça uma janela visível que corresponda aos filtros (title_contains, title_regex, process_name, pid) e a devolve.
Retorna erro de tempo esgotado, com dica, se nenhuma surgir. Use depois de winctl_app_launch ou de uma ação que abre uma janela.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `title_contains` | texto (até 200 caracteres) | não |  | Trecho do título (sem diferenciar maiúsculas) |
| `title_regex` | texto (até 200 caracteres) | não |  | Expressão regular aplicada ao título (sem diferenciar maiúsculas) |
| `process_name` | texto (até 100 caracteres) | não |  | Nome do processo, com ou sem .exe (ex.: 'notepad') |
| `pid` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador do processo |
| `poll_ms` | inteiro (mín. 200, máx. 5000) | não | `400` | Intervalo entre verificações |
| `timeout_ms` | inteiro (mín. 500, máx. 60000) | não |  | Prazo em ms (padrão 10000, máx. 60000) |

## Acessibilidade (UI Automation)

### `winctl_ui_tree`

**Árvore de acessibilidade** | somente leitura | idempotente

Árvore de elementos (UI Automation) de uma janela, com refs para as outras ferramentas winctl_ui_*. Linha: [ref] Tipo "nome" id tamanho em (x,y) {padrões}; "+" = há filhos além do limite. Comece raso e expanda um ramo com root_ref.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `hwnd` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador da janela (hwnd). Se omitido, usa a janela em primeiro plano. |
| `root_ref` | texto | não |  | Começa a busca neste elemento (ref) em vez da janela inteira; útil para expandir um ramo |
| `max_depth` | inteiro (mín. 1, máx. 8) | não | `3` | Profundidade máxima (1 = só a raiz e os filhos diretos) |
| `max_nodes` | inteiro (mín. 1, máx. 600) | não | `100` | Máximo de elementos retornados |
| `include_offscreen` | verdadeiro/falso | não | `false` | Inclui elementos fora da tela |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

### `winctl_ui_find`

**Encontrar elementos** | somente leitura | idempotente

Procura elementos por name, automation_id, class_name ou control_type e devolve refs. Ex.: name="Salvar", control_type="Button".

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `hwnd` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador da janela (hwnd). Se omitido, usa a janela em primeiro plano. |
| `root_ref` | texto | não |  | Começa a busca neste elemento (ref) em vez da janela inteira; útil para expandir um ramo |
| `name` | texto (até 200 caracteres) | não |  | Nome (rótulo) do elemento |
| `name_match` | `"contains"` ou `"exact"` ou `"regex"` | não | `"contains"` | Como comparar o nome: 'contains' (padrão), 'exact' ou 'regex' |
| `automation_id` | texto (até 200 caracteres) | não |  | AutomationId (identificador estável, o mais confiável quando existe) |
| `class_name` | texto (até 200 caracteres) | não |  | Nome da classe do controle |
| `control_type` | texto | não |  | Tipo do controle: Button, CheckBox, ComboBox, Edit, Hyperlink, List, ListItem, Menu, MenuItem, Tab, TabItem, Text, Tree, TreeItem, Window, Pane, Document, DataGrid... |
| `enabled_only` | verdadeiro/falso | não | `false` | Só elementos habilitados |
| `limit` | inteiro (mín. 1, máx. 100) | não | `20` | Máximo de resultados |
| `include_offscreen` | verdadeiro/falso | não | `false` | Inclui elementos fora da tela |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

### `winctl_ui_info`

**Propriedades do elemento** | somente leitura | idempotente

Detalhes de um elemento: propriedades, estados, retângulo, padrões e valores atuais (senhas nunca são expostas). max_text>0 lê o texto do documento.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `ref` | texto | sim |  | Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado |
| `max_text` | inteiro (mín. 0, máx. 20000) | não | `0` | Se maior que 0, lê até este número de caracteres do texto do documento (TextPattern) |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

### `winctl_ui_action`

**Agir sobre um elemento** | altera o estado

Ação direta de UI Automation, sem mouse: invoke, toggle (state on/off), expand, collapse, select, focus, scroll_into_view. Se o padrão não existir, use winctl_ui_click.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `ref` | texto | sim |  | Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado |
| `action` | `"invoke"` ou `"toggle"` ou `"expand"` ou `"collapse"` ou `"select"` ou `"focus"` ou `"scroll_into_view"` | sim |  | Ação |
| `state` | `"on"` ou `"off"` | não |  | Somente para toggle: estado desejado |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_ui_set_text`

**Definir texto de um campo** | altera o estado | idempotente

Substitui o texto de um campo (padrão Value) e confere lendo de volta. Se falhar, foque o campo e use winctl_key_type.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `ref` | texto | sim |  | Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado |
| `text` | texto (até 50000 caracteres) | sim |  | Novo texto completo do campo |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_ui_select_option`

**Selecionar opção** | altera o estado | idempotente

Seleciona uma opção de lista/caixa de combinação por nome (option) ou posição (index, a partir de 0). Se não achar, lista as opções.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `ref` | texto | sim |  | Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado |
| `option` | texto (até 200 caracteres) | não |  | Nome da opção |
| `index` | inteiro (mín. 0, máx. 10000) | não |  | Posição da opção, a partir de 0 |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_ui_click`

**Clicar em um elemento** | altera o estado

Clica com o mouse real no centro de um elemento (para controles sem padrão Invoke). clicks=2 = duplo. Ative a janela antes se houver outra por cima.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `ref` | texto | sim |  | Referência do elemento (ex.: 'e12'), válida enquanto o processo de acessibilidade não for reiniciado |
| `button` | `"left"` ou `"right"` ou `"middle"` | não | `"left"` |  |
| `clicks` | inteiro (mín. 1, máx. 3) | não | `1` | 1 = clique, 2 = duplo |
| `force` | verdadeiro/falso | não | `false` | Clica mesmo se outro elemento estiver por cima |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_ui_from_point`

**Elemento em um ponto** | somente leitura | idempotente

Retorna o elemento de interface que está em uma coordenada da tela, com um ref utilizável e a cadeia de ancestrais. Útil depois de winctl_screenshot para descobrir o que há sob um ponto.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `x` | inteiro (mín. -32768, máx. 32767) | sim |  | X em pixels físicos |
| `y` | inteiro (mín. -32768, máx. 32767) | sim |  | Y em pixels físicos |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

### `winctl_ui_wait`

**Aguardar elemento** | somente leitura | idempotente

Aguarda uma condição sobre um elemento (mesmos critérios de winctl_ui_find): exists, gone, enabled ou value_contains (com text).

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `hwnd` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador da janela (hwnd). Se omitido, usa a janela em primeiro plano. |
| `root_ref` | texto | não |  | Começa a busca neste elemento (ref) em vez da janela inteira; útil para expandir um ramo |
| `name` | texto (até 200 caracteres) | não |  | Nome (rótulo) do elemento |
| `name_match` | `"contains"` ou `"exact"` ou `"regex"` | não | `"contains"` | Como comparar o nome: 'contains' (padrão), 'exact' ou 'regex' |
| `automation_id` | texto (até 200 caracteres) | não |  | AutomationId (identificador estável, o mais confiável quando existe) |
| `class_name` | texto (até 200 caracteres) | não |  | Nome da classe do controle |
| `control_type` | texto | não |  | Tipo do controle: Button, CheckBox, ComboBox, Edit, Hyperlink, List, ListItem, Menu, MenuItem, Tab, TabItem, Text, Tree, TreeItem, Window, Pane, Document, DataGrid... |
| `enabled_only` | verdadeiro/falso | não | `false` | Só elementos habilitados |
| `condition` | `"exists"` ou `"gone"` ou `"enabled"` ou `"value_contains"` | não | `"exists"` | Condição esperada |
| `text` | texto (até 500 caracteres) | não |  | Texto procurado no valor, para condition='value_contains' |
| `poll_ms` | inteiro (mín. 200, máx. 5000) | não | `500` | Intervalo entre verificações |
| `timeout_ms` | inteiro (mín. 500, máx. 60000) | não |  | Prazo em ms (padrão 10000, máx. 60000) |

## Mouse

### `winctl_mouse_position`

**Posição do mouse** | somente leitura | idempotente

Retorna a posição atual do cursor e os limites da tela virtual, em pixels físicos.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_mouse_move`

**Mover o mouse** | altera o estado | idempotente

Move o cursor para uma coordenada da tela (pixels físicos da tela virtual). Coordenadas fora da tela são recusadas com os limites válidos.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `x` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada X em pixels físicos da tela virtual (origem no canto superior esquerdo do monitor principal) |
| `y` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada Y em pixels físicos da tela virtual |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_mouse_click`

**Clicar com o mouse** | altera o estado

Clica com o mouse real em x,y (ou na posição atual). clicks 2/3 = duplo/triplo; button="right" = menu de contexto; modifiers=["ctrl"] segura teclas. Prefira winctl_ui_action quando houver elemento.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `x` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada X em pixels físicos da tela virtual |
| `y` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada Y em pixels físicos da tela virtual |
| `button` | `"left"` ou `"right"` ou `"middle"` | não | `"left"` | Botão do mouse |
| `clicks` | inteiro (mín. 1, máx. 3) | não | `1` | 1 = simples, 2 = duplo, 3 = triplo |
| `modifiers` | lista de `"ctrl"` ou `"shift"` ou `"alt"` ou `"win"` (até 4) | não |  | Modificadores mantidos pressionados durante o clique, por exemplo ["ctrl"] |
| `hold_ms` | inteiro (mín. 0, máx. 1000) | não | `30` | Tempo entre pressionar e soltar |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_mouse_button`

**Pressionar ou soltar botão do mouse** | altera o estado

Pressiona (down) ou solta (up) um botão do mouse, opcionalmente em x,y. Sempre solte depois; botões presos são soltos se a chamada falhar.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `action` | `"down"` ou `"up"` | sim |  | down = pressionar, up = soltar |
| `button` | `"left"` ou `"right"` ou `"middle"` | não | `"left"` | Botão do mouse |
| `x` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada X em pixels físicos da tela virtual |
| `y` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada Y em pixels físicos da tela virtual |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_mouse_drag`

**Arrastar com o mouse** | altera o estado

Arrasta de um ponto a outro: pressiona o botão na origem, move em passos até o destino e solta. O botão é sempre solto no fim, mesmo em caso de erro.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `from_x` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada X em pixels físicos da tela virtual (origem no canto superior esquerdo do monitor principal) |
| `from_y` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada Y em pixels físicos da tela virtual |
| `to_x` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada X em pixels físicos da tela virtual (origem no canto superior esquerdo do monitor principal) |
| `to_y` | inteiro (mín. -32768, máx. 32767) | sim |  | Coordenada Y em pixels físicos da tela virtual |
| `button` | `"left"` ou `"right"` ou `"middle"` | não | `"left"` | Botão do mouse |
| `duration_ms` | inteiro (mín. 50, máx. 5000) | não | `300` | Duração do arrasto |
| `steps` | inteiro (mín. 2, máx. 100) | não | `15` | Quantidade de passos intermediários |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_mouse_scroll`

**Rolar com o mouse** | altera o estado

Gira a roda do mouse: amount positivo = cima/direita, negativo = baixo/esquerda. Com x,y move o cursor antes.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `amount` | inteiro (mín. -100, máx. 100) | sim |  | Cliques da roda: positivo = cima/direita, negativo = baixo/esquerda |
| `axis` | `"vertical"` ou `"horizontal"` | não | `"vertical"` |  |
| `x` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada X em pixels físicos da tela virtual |
| `y` | inteiro (mín. -32768, máx. 32767) | não |  | Coordenada Y em pixels físicos da tela virtual |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

## Teclado

### `winctl_key_type`

**Digitar texto** | altera o estado

Digita texto Unicode no controle com foco (\n = Enter, \t = Tab). Garanta o foco antes. Para texto longo, use winctl_ui_set_text ou área de transferência + ctrl+v.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `text` | texto (até 5000 caracteres) | sim |  | Texto a digitar (até 5000 caracteres) |
| `delay_ms` | inteiro (mín. 0, máx. 200) | não | `0` | Pausa entre caracteres, para aplicativos que perdem teclas |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_key_press`

**Pressionar teclas ou atalho** | altera o estado

Pressiona uma tecla ou atalho: "ctrl+c", "alt+tab", "enter", "f5", "win+d". repeat repete. Alt+F4, Win+L, Win+R e Win+X exigem WINCTL_ALLOW_DESTRUCTIVE=1.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `keys` | texto (até 60 caracteres) | sim |  | Tecla ou combinação separada por "+" |
| `repeat` | inteiro (mín. 1, máx. 50) | não | `1` | Quantas vezes repetir |
| `hold_ms` | inteiro (mín. 0, máx. 1000) | não | `20` | Tempo com a tecla pressionada |
| `interval_ms` | inteiro (mín. 0, máx. 1000) | não | `50` | Pausa entre repetições |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_key_hold`

**Manter tecla pressionada ou soltar** | altera o estado

Segura (down) ou solta (up) teclas entre outras ações. Sempre solte depois; teclas presas são soltas se a chamada falhar. Segurar Win é bloqueado.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `keys` | texto (até 60 caracteres) | sim |  | Tecla ou combinação, como em winctl_key_press |
| `action` | `"down"` ou `"up"` | sim |  |  |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_key_sequence`

**Sequência de entrada com tempo** | altera o estado

Sequência atômica de passos de teclado: {op:"type",text}, {op:"press",keys}, {op:"down"|"up",keys}, {op:"wait",ms}. Limite: 100 passos, 30000 ms.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `steps` | lista de objeto ou objeto ou objeto ou objeto ou objeto (até 100) | sim |  | Passos, executados em ordem |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

## Área de transferência

### `winctl_clipboard_get`

**Ler área de transferência** | somente leitura | idempotente

Lê o texto da área de transferência. Informa se há texto, o tamanho total e os formatos presentes (imagem, arquivos etc.).
Se o conteúdo for muito grande, é cortado em max_chars e truncated=true. Tenta de novo em caso de uso concorrente por outro aplicativo.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `max_chars` | inteiro (mín. 1, máx. 1000000) | não | `20000` | Máximo de caracteres retornados |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_clipboard_set`

**Definir área de transferência** | altera o estado | idempotente

Substitui o conteúdo da área de transferência por um texto (Unicode) e confirma lendo de volta. Para colar, use depois winctl_key_press com "ctrl+v" no campo desejado.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `text` | texto (até 1000000 caracteres) | sim |  | Texto a copiar |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_clipboard_clear`

**Limpar área de transferência** | altera o estado | idempotente

Esvazia a área de transferência.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

## Aplicativos

### `winctl_app_list`

**Listar aplicativos** | somente leitura | idempotente

Lista os processos do usuário com seus dados básicos: pid, nome, memória, se responde e as janelas visíveis (hwnd e título).
Por padrão só mostra processos com janela visível, que são os aplicativos que o usuário enxerga. Use only_with_windows=false para ver todos.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `only_with_windows` | verdadeiro/falso | não | `true` | Só processos com janela visível e com título |
| `name_contains` | texto (até 100 caracteres) | não |  | Filtra pelo nome do processo |
| `limit` | inteiro (mín. 1, máx. 200) | não | `50` |  |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_app_info`

**Informações de um aplicativo** | somente leitura | idempotente

Detalha um processo a partir do pid ou do hwnd de uma de suas janelas: caminho do executável, linha de comando, processo pai, horário de início, memória, CPU acumulada, threads, handles, se responde e janelas.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `pid` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Identificador do processo |
| `hwnd` | inteiro (mín. 1, máx. 9007199254740991) | não |  | Janela cujo processo será descrito |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 5000, máx. 120000) |

### `winctl_app_launch`

**Abrir aplicativo** | altera o estado

Abre um aplicativo, documento, pasta ou endereço e (por padrão) aguarda a janela aparecer.
Execução irrestrita NÃO existe: aceita apelidos seguros (notepad, calc, calculadora, calculator, paint, mspaint, explorer, explorador, snippingtool, recortes, charmap, magnify, taskmgr), executáveis instalados em Program Files/Windows/WindowsApps, documentos comuns, pastas e URLs http, https, mailto e ms-settings.
Interpretadores (cmd, PowerShell, wscript, node, python, git...), scripts e instaladores são recusados.
Argumentos que executariam outro programa ou script (ex.: --renderer-cmd-prefix, --no-sandbox, caminhos .exe/.bat/.ps1) são recusados, e explorer não recebe argumentos.
Exemplos: target="notepad"; target="C:\\Program Files\\App\\app.exe", arguments="--novo"; target="https://exemplo.com".

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `target` | texto (até 500 caracteres) | sim |  | Apelido seguro, caminho absoluto de executável/documento/pasta, ou URL |
| `arguments` | texto (até 1000 caracteres) | não |  | Argumentos de linha de comando (só para executáveis) |
| `working_dir` | texto (até 500 caracteres) | não |  | Pasta de trabalho (caminho absoluto existente) |
| `window_style` | `"normal"` ou `"minimized"` ou `"maximized"` | não | `"normal"` |  |
| `wait_for_window` | verdadeiro/falso | não | `true` | Aguarda uma janela nova aparecer |
| `wait_ms` | inteiro (mín. 500, máx. 30000) | não | `8000` | Quanto esperar pela janela (limitado pelo prazo da chamada) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 10000, máx. 120000) |

## Diagnóstico e segurança

### `winctl_diag_status`

**Estado do servidor** | somente leitura | idempotente

Mostra a saúde do servidor: versão, tempo ligado, modo (somente leitura), processos auxiliares (se estão ativos, PID, modo de linguagem do PowerShell, chamadas, erros, timeouts, reinícios), estatísticas por ferramenta e os prazos configurados.
Com deep=true, faz um teste de ida e volta em cada processo auxiliar (iniciando-os se preciso) e informa a latência: é o jeito de confirmar que NADA está travado.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `deep` | verdadeiro/falso | não | `false` | Testa cada processo auxiliar com uma chamada real e mede a latência |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 15000, máx. 120000) |

### `winctl_diag_logs`

**Ler o log do servidor** | somente leitura | idempotente

Devolve as últimas linhas do log do servidor (uma por evento: horário, nível, ferramenta, duração, resultado). Textos digitados e conteúdo da área de transferência nunca são gravados.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `lines` | inteiro (mín. 1, máx. 500) | não | `40` | Quantas linhas finais |
| `level` | `"debug"` ou `"info"` ou `"warn"` ou `"error"` | não |  | Mostra só este nível ou acima |
| `tool` | texto (até 80 caracteres) | não |  | Mostra só eventos desta ferramenta |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 15000, máx. 120000) |

### `winctl_security_check`

**Verificação de segurança (Smart App Control)** | somente leitura | idempotente

Verificação SOMENTE LEITURA: informa se o Smart App Control está ativado, se o servidor roda como administrador e quais bloqueios do Code Integrity (eventos 3033, 3034, 3076, 3077 e 3118) ocorreram na janela de tempo.
Mostra separadamente os bloqueios que citam este projeto (ou o trecho path_contains). Não altera nenhuma configuração do Windows.

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|---|---|---|---|---|
| `since_minutes` | inteiro (mín. 1, máx. 10080) | não | `60` | Janela de tempo, em minutos |
| `path_contains` | texto (até 260 caracteres) | não |  | Só conta como "do projeto" os bloqueios cuja mensagem contém este trecho (padrão: a pasta do projeto) |
| `max_events` | inteiro (mín. 1, máx. 50) | não | `10` | Eventos de amostra retornados |
| `response_format` | `"markdown"` ou `"json"` | não | `"markdown"` | 'markdown' (compacto) ou 'json' (completo) |
| `timeout_ms` | inteiro (mín. 500, máx. 120000) | não |  | Prazo em ms (padrão 15000, máx. 120000) |

<!-- ferramentas sem grupo: winctl_process_stop, winctl_fs_list, winctl_fs_search, winctl_fs_read, winctl_fs_write, winctl_fs_edit, winctl_fs_batch, winctl_system_query -->
