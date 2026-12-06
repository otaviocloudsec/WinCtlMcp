# =============================================================================
# uia.ps1: inspeção e interação com a UI Automation do Windows.
# Usa somente UIAutomationClient/UIAutomationTypes (assemblies do .NET Framework, assinados pela Microsoft).
# Roda em um worker próprio: se este processo travar, captura de tela, mouse e teclado seguem funcionando.
# Princípios: inspeção sob demanda, limites de profundidade, de nós e de tempo, resultados compactos.
# =============================================================================
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase

$script:AE = [System.Windows.Automation.AutomationElement]
$script:TS = [System.Windows.Automation.TreeScope]
$script:Walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:Refs = @{}
$script:RefSeq = 0
$script:RefLimit = 5000
$script:PatternProps = [ordered]@{
  Invoke         = $script:AE::IsInvokePatternAvailableProperty
  Value          = $script:AE::IsValuePatternAvailableProperty
  Toggle         = $script:AE::IsTogglePatternAvailableProperty
  SelectionItem  = $script:AE::IsSelectionItemPatternAvailableProperty
  ExpandCollapse = $script:AE::IsExpandCollapsePatternAvailableProperty
  ScrollItem     = $script:AE::IsScrollItemPatternAvailableProperty
  Scroll         = $script:AE::IsScrollPatternAvailableProperty
  RangeValue     = $script:AE::IsRangeValuePatternAvailableProperty
  Window         = $script:AE::IsWindowPatternAvailableProperty
  Text           = $script:AE::IsTextPatternAvailableProperty
}

function New-Ref($el) {
  if ($script:Refs.Count -ge $script:RefLimit) { $script:Refs.Clear() }
  $script:RefSeq++
  $id = "e$($script:RefSeq)"
  $script:Refs[$id] = $el
  return $id
}

function Get-Ref([string]$id) {
  if (-not $script:Refs.ContainsKey($id)) {
    throw "A referência '$id' é desconhecida ou expirou. Execute ui_tree ou ui_find novamente para obter referências atuais."
  }
  return $script:Refs[$id]
}

function New-UiaCacheRequest {
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($script:AE::NameProperty, $script:AE::ControlTypeProperty, $script:AE::AutomationIdProperty, $script:AE::ClassNameProperty,
      $script:AE::BoundingRectangleProperty, $script:AE::IsEnabledProperty, $script:AE::IsOffscreenProperty,
      $script:AE::HasKeyboardFocusProperty, $script:AE::IsKeyboardFocusableProperty, $script:AE::NativeWindowHandleProperty)) { $cr.Add($p) }
  foreach ($p in $script:PatternProps.Values) { $cr.Add($p) }
  $cr.TreeScope = $script:TS::Element
  return $cr
}

function Resolve-UiaRoot($a) {
  $ref = [string](Get-Arg $a 'root_ref' '')
  if ($ref) { return (Get-Ref $ref) }
  $h = [long](Get-Arg $a 'hwnd' 0)
  if ($h -eq 0) { $h = Get-Foreground }
  if ($h -eq 0) { throw 'Nenhuma janela está em primeiro plano. Informe hwnd (veja window_list).' }
  if (-not (Test-WinValid $h)) { throw "A janela $h não existe. Use window_list para obter um identificador atual." }
  return $script:AE::FromHandle([IntPtr]$h)
}

function ConvertTo-UiaNode($el, [int]$depth) {
  $c = $el.Cached
  $name = [string]$c.Name
  if ($name.Length -gt 120) { $name = $name.Substring(0, 120) + '...' }
  $name = $name -replace '[\r\n\t]+', ' '
  $pats = New-Object System.Collections.ArrayList
  foreach ($k in $script:PatternProps.Keys) {
    if ([bool]$el.GetCachedPropertyValue($script:PatternProps[$k])) { [void]$pats.Add([string]$k) }
  }
  $node = [ordered]@{
    ref = ''
    depth = $depth
    type = ([string]$c.ControlType.ProgrammaticName -replace '^ControlType\.', '')
    name = $name
    id = [string]$c.AutomationId
    class = [string]$c.ClassName
    x = $null; y = $null; w = $null; h = $null
    enabled = [bool]$c.IsEnabled
    offscreen = [bool]$c.IsOffscreen
    focused = [bool]$c.HasKeyboardFocus
    focusable = [bool]$c.IsKeyboardFocusable
    patterns = $pats.ToArray()
    has_more = $false
  }
  $r = $c.BoundingRectangle
  if (-not $r.IsEmpty -and -not [double]::IsInfinity($r.X) -and -not [double]::IsInfinity($r.Width)) {
    $node.x = [int][Math]::Round($r.X); $node.y = [int][Math]::Round($r.Y)
    $node.w = [int][Math]::Round($r.Width); $node.h = [int][Math]::Round($r.Height)
  }
  return $node
}

function Get-UiaChildren($el, $cr) {
  $list = New-Object System.Collections.ArrayList
  $c = $script:Walker.GetFirstChild($el, $cr)
  $guard = 0
  while ($null -ne $c -and $guard -lt 3000) {
    [void]$list.Add($c)
    $c = $script:Walker.GetNextSibling($c, $cr)
    $guard++
  }
  return , $list
}

function Get-UiaWindowSummary($h) {
  $rect = Get-WinRect $h
  $procId = Get-WinPid $h
  return [ordered]@{ hwnd = [long]$h; title = (Get-WinTitle $h); process = (Get-ProcName $procId); pid = $procId }
}

function Get-UiaTree($root, [int]$maxDepth, [int]$maxNodes, [int]$budgetMs, [bool]$includeOffscreen) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $cr = New-UiaCacheRequest
  $rootC = $root.GetUpdatedCache($cr)
  $nodes = New-Object System.Collections.ArrayList
  $trunc = New-Object System.Collections.ArrayList
  $stack = New-Object System.Collections.Stack
  $stack.Push(@{ el = $rootC; depth = 0 })
  while ($stack.Count -gt 0) {
    if ($sw.ElapsedMilliseconds -gt $budgetMs) { [void]$trunc.Add('time'); break }
    $item = $stack.Pop()
    $el = $item.el
    $d = [int]$item.depth
    if (-not $includeOffscreen -and $d -gt 0 -and [bool]$el.Cached.IsOffscreen) { continue }
    if ($nodes.Count -ge $maxNodes) { [void]$trunc.Add('nodes'); break }
    $node = ConvertTo-UiaNode $el $d
    $node.ref = New-Ref $el
    if ($d -ge $maxDepth) {
      $fc = $script:Walker.GetFirstChild($el, $cr)
      if ($null -ne $fc) { $node.has_more = $true; if (-not $trunc.Contains('depth')) { [void]$trunc.Add('depth') } }
    } else {
      $kids = Get-UiaChildren $el $cr
      for ($i = $kids.Count - 1; $i -ge 0; $i--) { $stack.Push(@{ el = $kids[$i]; depth = ($d + 1) }) }
    }
    [void]$nodes.Add($node)
  }
  return [ordered]@{ nodes = $nodes.ToArray(); count = $nodes.Count; truncated = $trunc.ToArray(); elapsed_ms = [int]$sw.ElapsedMilliseconds }
}

function Test-UiaMatch($el, $f) {
  $c = $el.Cached
  if ($f.enabled_only -and -not [bool]$c.IsEnabled) { return $false }
  if ($f.id -ne '' -and [string]$c.AutomationId -ne $f.id) { return $false }
  if ($f.class -ne '' -and [string]$c.ClassName -ne $f.class) { return $false }
  if ($f.type -ne '') {
    $t = ([string]$c.ControlType.ProgrammaticName -replace '^ControlType\.', '').ToLowerInvariant()
    if ($t -ne $f.type) { return $false }
  }
  if ($f.name -ne '') {
    $n = [string]$c.Name
    switch ($f.name_match) {
      'exact' { if (-not [string]::Equals($n, $f.name, [System.StringComparison]::OrdinalIgnoreCase)) { return $false } }
      'regex' { if (-not $f.rx.IsMatch($n)) { return $false } }
      default { if ($n.IndexOf($f.name, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false } }
    }
  }
  return $true
}

function Find-UiaElements($root, $f, [int]$limit, [int]$scanMax, [int]$budgetMs, [bool]$includeOffscreen) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $cr = New-UiaCacheRequest
  $rootC = $root.GetUpdatedCache($cr)
  $queue = [System.Collections.Generic.Queue[object]]::new()
  $queue.Enqueue(@{ el = $rootC; depth = 0 })
  $found = New-Object System.Collections.ArrayList
  $scanned = 0
  $trunc = ''
  while ($queue.Count -gt 0) {
    if ($sw.ElapsedMilliseconds -gt $budgetMs) { $trunc = 'time'; break }
    if ($scanned -ge $scanMax) { $trunc = 'scan_limit'; break }
    $item = $queue.Dequeue()
    $el = $item.el
    $scanned++
    if (Test-UiaMatch $el $f) {
      $node = ConvertTo-UiaNode $el ([int]$item.depth)
      $node.ref = New-Ref $el
      [void]$found.Add($node)
      if ($found.Count -ge $limit) { $trunc = 'limit'; break }
    }
    $kids = Get-UiaChildren $el $cr
    foreach ($k in $kids) {
      if (-not $includeOffscreen -and [bool]$k.Cached.IsOffscreen) { continue }
      $queue.Enqueue(@{ el = $k; depth = ([int]$item.depth + 1) })
    }
  }
  return [ordered]@{ matches = $found.ToArray(); count = $found.Count; scanned = $scanned; truncated = $trunc; elapsed_ms = [int]$sw.ElapsedMilliseconds }
}

function Get-UiaPattern($el, $patternId, [string]$label) {
  $pat = $null
  if ($el.TryGetCurrentPattern($patternId, [ref]$pat)) { return $pat }
  $supported = @()
  try { $supported = @($el.GetSupportedPatterns() | ForEach-Object { ([string]$_.ProgrammaticName -replace 'PatternIdentifiers\.Pattern$', '') }) } catch { }
  throw "O elemento não oferece o padrão $label. Padrões suportados: $(if ($supported.Count) { $supported -join ', ' } else { 'nenhum' })."
}

function Get-UiaBrief($el) {
  $cur = $el.Current
  $b = [ordered]@{
    name = [string]$cur.Name
    type = ([string]$cur.ControlType.ProgrammaticName -replace '^ControlType\.', '')
    enabled = [bool]$cur.IsEnabled
  }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) { $b.toggle_state = [string]$pat.Current.ToggleState }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pat)) { $b.expand_state = [string]$pat.Current.ExpandCollapseState }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) { $b.selected = [bool]$pat.Current.IsSelected }
  $pat = $null
  if (-not [bool]$cur.IsPassword -and $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pat)) {
    $v = [string]$pat.Current.Value
    if ($v.Length -gt 300) { $v = $v.Substring(0, 300) + '...' }
    $b.value = $v
  }
  return $b
}

$script:Handlers['ui.health'] = {
  param($a)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $root = $script:AE::RootElement
  $r = $root.Current.BoundingRectangle
  return [ordered]@{ ok = $true; desktop = [ordered]@{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height }; elapsed_ms = [int]$sw.ElapsedMilliseconds; apartment = [System.Threading.Thread]::CurrentThread.GetApartmentState().ToString() }
}

$script:Handlers['ui.tree'] = {
  param($a)
  $root = Resolve-UiaRoot $a
  $depth = [int](Get-Arg $a 'max_depth' 3)
  $maxNodes = [int](Get-Arg $a 'max_nodes' 150)
  $budget = [int](Get-Arg $a 'budget_ms' 7000)
  $incOff = [bool](Get-Arg $a 'include_offscreen' $false)
  $res = Get-UiaTree $root $depth $maxNodes $budget $incOff
  $h = [long](Get-Arg $a 'hwnd' 0)
  if ($h -eq 0 -and [string](Get-Arg $a 'root_ref' '') -eq '') { $h = Get-Foreground }
  if ($h -ne 0) { $res.window = Get-UiaWindowSummary $h }
  return $res
}

$script:Handlers['ui.find'] = {
  param($a)
  $root = Resolve-UiaRoot $a
  $f = @{
    name = [string](Get-Arg $a 'name' '')
    name_match = [string](Get-Arg $a 'name_match' 'contains')
    id = [string](Get-Arg $a 'automation_id' '')
    class = [string](Get-Arg $a 'class_name' '')
    type = ([string](Get-Arg $a 'control_type' '')).ToLowerInvariant()
    enabled_only = [bool](Get-Arg $a 'enabled_only' $false)
    rx = $null
  }
  if ($f.name_match -eq 'regex' -and $f.name -ne '') {
    $f.rx = [regex]::new($f.name, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase, [TimeSpan]::FromMilliseconds(250))
  }
  $limit = [int](Get-Arg $a 'limit' 20)
  $scan = [int](Get-Arg $a 'scan_nodes' 4000)
  $budget = [int](Get-Arg $a 'budget_ms' 7000)
  $incOff = [bool](Get-Arg $a 'include_offscreen' $false)
  return Find-UiaElements $root $f $limit $scan $budget $incOff
}

$script:Handlers['ui.info'] = {
  param($a)
  $el = Get-Ref ([string](Get-Arg $a 'ref' ''))
  $maxText = [int](Get-Arg $a 'max_text' 0)
  $cur = $el.Current
  $r = $cur.BoundingRectangle
  $info = [ordered]@{
    ref = [string](Get-Arg $a 'ref' '')
    name = [string]$cur.Name
    type = ([string]$cur.ControlType.ProgrammaticName -replace '^ControlType\.', '')
    localized_type = [string]$cur.LocalizedControlType
    automation_id = [string]$cur.AutomationId
    class = [string]$cur.ClassName
    framework = [string]$cur.FrameworkId
    help_text = [string]$cur.HelpText
    item_status = [string]$cur.ItemStatus
    accelerator_key = [string]$cur.AcceleratorKey
    access_key = [string]$cur.AccessKey
    enabled = [bool]$cur.IsEnabled
    offscreen = [bool]$cur.IsOffscreen
    focused = [bool]$cur.HasKeyboardFocus
    focusable = [bool]$cur.IsKeyboardFocusable
    password = [bool]$cur.IsPassword
    pid = [int]$cur.ProcessId
    hwnd = [long]$cur.NativeWindowHandle
    x = $null; y = $null; w = $null; h = $null
  }
  if (-not $r.IsEmpty -and -not [double]::IsInfinity($r.X)) {
    $info.x = [int][Math]::Round($r.X); $info.y = [int][Math]::Round($r.Y); $info.w = [int][Math]::Round($r.Width); $info.h = [int][Math]::Round($r.Height)
  }
  try { $lb = $cur.LabeledBy; if ($null -ne $lb) { $info.labeled_by = [string]$lb.Current.Name } } catch { }
  $supported = @()
  try { $supported = @($el.GetSupportedPatterns() | ForEach-Object { ([string]$_.ProgrammaticName -replace 'PatternIdentifiers\.Pattern$', '') }) } catch { }
  $info.patterns = $supported
  $pat = $null
  if (-not [bool]$cur.IsPassword -and $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pat)) {
    $v = [string]$pat.Current.Value
    if ($v.Length -gt 2000) { $v = $v.Substring(0, 2000); $info.value_truncated = $true }
    $info.value = $v
    $info.read_only = [bool]$pat.Current.IsReadOnly
  }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) { $info.toggle_state = [string]$pat.Current.ToggleState }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) { $info.selected = [bool]$pat.Current.IsSelected }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pat)) { $info.expand_state = [string]$pat.Current.ExpandCollapseState }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern, [ref]$pat)) {
    $info.range = [ordered]@{ value = [double]$pat.Current.Value; minimum = [double]$pat.Current.Minimum; maximum = [double]$pat.Current.Maximum }
  }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pat)) {
    $info.window = [ordered]@{ visual_state = [string]$pat.Current.WindowVisualState; modal = [bool]$pat.Current.IsModal; topmost = [bool]$pat.Current.IsTopmost }
  }
  $pat = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern, [ref]$pat)) {
    $sel = @()
    try { $sel = @($pat.Current.GetSelection() | ForEach-Object { [string]$_.Current.Name }) } catch { }
    $info.selection = $sel
    $info.multi_select = [bool]$pat.Current.CanSelectMultiple
  }
  if ($maxText -gt 0) {
    $pat = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pat)) {
      $info.text = [string]$pat.DocumentRange.GetText($maxText)
    }
  }
  return $info
}

$script:Handlers['ui.action'] = {
  param($a)
  $el = Get-Ref ([string](Get-Arg $a 'ref' ''))
  $action = [string](Get-Arg $a 'action' 'invoke')
  switch ($action) {
    'invoke' { (Get-UiaPattern $el ([System.Windows.Automation.InvokePattern]::Pattern) 'Invoke').Invoke() }
    'toggle' {
      $p = Get-UiaPattern $el ([System.Windows.Automation.TogglePattern]::Pattern) 'Toggle'
      $want = [string](Get-Arg $a 'state' '')
      if ($want -eq '') { $p.Toggle() }
      else {
        $target = $(if ($want -eq 'on') { 'On' } elseif ($want -eq 'off') { 'Off' } else { throw "Estado inválido: $want (use on ou off)." })
        $guard = 0
        while ([string]$p.Current.ToggleState -ne $target -and $guard -lt 3) { $p.Toggle(); $guard++; Start-Sleep -Milliseconds 60 }
      }
    }
    'expand' { (Get-UiaPattern $el ([System.Windows.Automation.ExpandCollapsePattern]::Pattern) 'ExpandCollapse').Expand() }
    'collapse' { (Get-UiaPattern $el ([System.Windows.Automation.ExpandCollapsePattern]::Pattern) 'ExpandCollapse').Collapse() }
    'select' { (Get-UiaPattern $el ([System.Windows.Automation.SelectionItemPattern]::Pattern) 'SelectionItem').Select() }
    'focus' { $el.SetFocus() }
    'scroll_into_view' { (Get-UiaPattern $el ([System.Windows.Automation.ScrollItemPattern]::Pattern) 'ScrollItem').ScrollIntoView() }
    default { throw "Ação inválida: $action." }
  }
  Start-Sleep -Milliseconds 120
  $brief = $null
  try { $brief = Get-UiaBrief $el } catch { $brief = $null }
  return [ordered]@{ action = $action; done = $true; element = $brief }
}

$script:Handlers['ui.set_text'] = {
  param($a)
  $el = Get-Ref ([string](Get-Arg $a 'ref' ''))
  $text = [string](Get-Arg $a 'text' '')
  $pat = $null
  if (-not $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pat)) {
    throw '[SEM_VALUE_PATTERN] O elemento não aceita edição direta de texto (ValuePattern ausente).'
  }
  if ([bool]$pat.Current.IsReadOnly) { throw 'O campo é somente leitura.' }
  if (-not [bool]$el.Current.IsEnabled) { throw 'O campo está desabilitado.' }
  $pat.SetValue($text)
  Start-Sleep -Milliseconds 80
  return [ordered]@{ done = $true; element = (Get-UiaBrief $el) }
}

$script:Handlers['ui.select_option'] = {
  param($a)
  $el = Get-Ref ([string](Get-Arg $a 'ref' ''))
  $option = [string](Get-Arg $a 'option' '')
  $index = [int](Get-Arg $a 'index' -1)
  if ($option -eq '' -and $index -lt 0) { throw 'Informe option (nome) ou index (posição, começando em 0).' }
  $expanded = $false
  $ecp = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$ecp)) {
    try {
      if ([string]$ecp.Current.ExpandCollapseState -eq 'Collapsed') { $ecp.Expand(); $expanded = $true; Start-Sleep -Milliseconds 250 }
    } catch { }
  }
  try {
    $cr = New-UiaCacheRequest
    $cond = New-Object System.Windows.Automation.PropertyCondition ($script:AE::IsSelectionItemPatternAvailableProperty), $true
    $items = $el.FindAll($script:TS::Descendants, $cond)
    $names = New-Object System.Collections.ArrayList
    $target = $null
    for ($i = 0; $i -lt $items.Count; $i++) {
      $n = [string]$items[$i].Current.Name
      [void]$names.Add($n)
      if ($null -eq $target) {
        if ($index -ge 0 -and $i -eq $index) { $target = $items[$i] }
        elseif ($option -ne '' -and [string]::Equals($n, $option, [System.StringComparison]::OrdinalIgnoreCase)) { $target = $items[$i] }
      }
    }
    if ($null -eq $target -and $option -ne '') {
      for ($i = 0; $i -lt $items.Count; $i++) {
        if ($names[$i].IndexOf($option, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $target = $items[$i]; break }
      }
    }
    if ($null -eq $target) {
      $sample = @($names | Select-Object -First 25) -join ' | '
      throw "Opção não encontrada. Opções disponíveis ($($names.Count)): $sample"
    }
    $sip = Get-UiaPattern $target ([System.Windows.Automation.SelectionItemPattern]::Pattern) 'SelectionItem'
    $sip.Select()
    Start-Sleep -Milliseconds 120
    $selName = [string]$target.Current.Name
    if ($expanded) { try { $ecp.Collapse() } catch { }; $expanded = $false; Start-Sleep -Milliseconds 150 }
    return [ordered]@{ done = $true; selected = $selName; options = $names.Count; element = (Get-UiaBrief $el) }
  } finally {
    if ($expanded) { try { $ecp.Collapse() } catch { } }
  }
}

$script:Handlers['ui.from_point'] = {
  param($a)
  $x = [double](Get-Arg $a 'x' 0)
  $y = [double](Get-Arg $a 'y' 0)
  $el = $script:AE::FromPoint([System.Windows.Point]::new($x, $y))
  $cr = New-UiaCacheRequest
  $elc = $el.GetUpdatedCache($cr)
  $node = ConvertTo-UiaNode $elc 0
  $node.ref = New-Ref $elc
  $chain = New-Object System.Collections.ArrayList
  $p = $script:Walker.GetParent($elc)
  $guard = 0
  while ($null -ne $p -and $guard -lt 8) {
    [void]$chain.Add(([string]$p.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '') + ': ' + [string]$p.Current.Name)
    $p = $script:Walker.GetParent($p)
    $guard++
  }
  return [ordered]@{ element = $node; ancestors = $chain.ToArray() }
}

# Fechar, mover e redimensionar janelas pelos padrões Window e Transform da UI Automation (API pública, sem reflexão).
$script:Handlers['ui.window_op'] = {
  param($a)
  $hwnd = [long](Get-Arg $a 'hwnd' 0)
  $op = [string](Get-Arg $a 'op' '')
  if ($hwnd -eq 0 -or -not (Test-WinValid $hwnd)) { throw "A janela $hwnd não existe mais. Use window_list para obter um identificador atual." }
  $el = $script:AE::FromHandle([IntPtr]$hwnd)
  if ($op -eq 'close') {
    $wp = Get-UiaPattern $el ([System.Windows.Automation.WindowPattern]::Pattern) 'Window'
    $wp.Close()
    $gone = $false
    for ($i = 0; $i -lt 10 -and -not $gone; $i++) { Start-Sleep -Milliseconds 100; $gone = -not (Test-WinValid $hwnd) }
    return [ordered]@{ op = 'close'; closed = $gone; note = $(if ($gone) { '' } else { 'A janela continua aberta: o aplicativo pode estar perguntando se deseja salvar. Veja com winctl_screenshot.' }) }
  }
  if ($op -ne 'move_resize') { throw "Operação inválida: $op." }
  $wp = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$wp)) {
    if ([string]$wp.Current.WindowVisualState -ne 'Normal') {
      $wp.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
      Start-Sleep -Milliseconds 200
    }
  }
  $tp = Get-UiaPattern $el ([System.Windows.Automation.TransformPattern]::Pattern) 'Transform'
  $cur = Get-WinRect $hwnd
  $x = Get-Arg $a 'x' $null; $y = Get-Arg $a 'y' $null
  $w = Get-Arg $a 'width' $null; $ht = Get-Arg $a 'height' $null
  if ($null -ne $x -or $null -ne $y) {
    if (-not $tp.Current.CanMove) { throw 'Esta janela não pode ser movida.' }
    $tp.Move([double]$(if ($null -ne $x) { $x } else { $cur.x }), [double]$(if ($null -ne $y) { $y } else { $cur.y }))
  }
  if ($null -ne $w -or $null -ne $ht) {
    if (-not $tp.Current.CanResize) { throw 'Esta janela não pode ser redimensionada.' }
    $tp.Resize([double]$(if ($null -ne $w) { $w } else { $cur.width }), [double]$(if ($null -ne $ht) { $ht } else { $cur.height }))
  }
  Start-Sleep -Milliseconds 120
  return [ordered]@{ op = 'move_resize'; bounds = (Get-WinRect $hwnd) }
}

# Confere se o ponto (x,y) realmente atinge o elemento (ou um filho dele) antes de um clique,
# e devolve a janela de nível superior do elemento para que o Node possa trazê-la à frente.
$script:Handlers['ui.hit_test'] = {
  param($a)
  $el = Get-Ref ([string](Get-Arg $a 'ref' ''))
  $x = [double](Get-Arg $a 'x' 0)
  $y = [double](Get-Arg $a 'y' 0)
  $hit = $script:AE::FromPoint([System.Windows.Point]::new($x, $y))
  $ok = $false
  $cur = $hit
  $guard = 0
  while ($null -ne $cur -and $guard -lt 25) {
    if ([System.Windows.Automation.Automation]::Compare($cur, $el)) { $ok = $true; break }
    $cur = $script:Walker.GetParent($cur)
    $guard++
  }
  $root = $script:AE::RootElement
  $top = $el
  $p = $script:Walker.GetParent($top)
  $guard = 0
  while ($null -ne $p -and -not [System.Windows.Automation.Automation]::Compare($p, $root) -and $guard -lt 50) { $top = $p; $p = $script:Walker.GetParent($p); $guard++ }
  $desc = ''
  try { $desc = ([string]$hit.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '') + ' "' + [string]$hit.Current.Name + '"' } catch { }
  return [ordered]@{ ok = $ok; top_hwnd = [long]$top.Current.NativeWindowHandle; hit = $desc }
}
