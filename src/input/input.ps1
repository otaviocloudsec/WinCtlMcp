# =============================================================================
# input.ps1: mouse e teclado via SendInput.
# A estrutura INPUT e o método SendInput são os que o próprio System.Windows.Forms
# (assinado pela Microsoft) já contém; nada é compilado nem carregado de terceiros.
# As coordenadas são pixels físicos da área de trabalho virtual.
# =============================================================================

$script:MouseFlags = @{
  left   = @{ down = 0x0002; up = 0x0004 }
  right  = @{ down = 0x0008; up = 0x0010 }
  middle = @{ down = 0x0020; up = 0x0040 }
}
$script:MOUSEEVENTF_WHEEL = 0x0800
$script:MOUSEEVENTF_HWHEEL = 0x1000

function Set-CursorChecked([int]$x, [int]$y) {
  $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($x -lt $v.Left -or $x -ge $v.Right -or $y -lt $v.Top -or $y -ge $v.Bottom) {
    throw "A coordenada ($x, $y) está fora da tela. Área válida: x de $($v.Left) a $($v.Right - 1), y de $($v.Top) a $($v.Bottom - 1)."
  }
  [System.Windows.Forms.Cursor]::Position = [System.Drawing.Point]::new($x, $y)
  return [System.Windows.Forms.Cursor]::Position
}

function Get-PointArg($a, [string]$prefix) {
  $x = Get-Arg $a "${prefix}x" $null
  $y = Get-Arg $a "${prefix}y" $null
  if ($null -eq $x -and $null -eq $y) { return $null }
  if ($null -eq $x -or $null -eq $y) { throw "Informe x e y juntos." }
  return @{ x = [int]$x; y = [int]$y }
}

function Get-ButtonFlags([string]$button) {
  $b = $button.ToLowerInvariant()
  if (-not $script:MouseFlags.ContainsKey($b)) { throw "Botão inválido: $button (use left, right ou middle)." }
  return $script:MouseFlags[$b]
}

function New-KeyEvents($combo, [bool]$down) {
  $list = New-Object System.Collections.ArrayList
  $keys = @($combo)
  if (-not $down) { [array]::Reverse($keys) }
  foreach ($k in $keys) {
    $flags = 0
    if ([bool]$k['ext']) { $flags = $flags -bor 1 }
    if (-not $down) { $flags = $flags -bor 2 }
    [void]$list.Add((New-KeyInput ([int]$k['vk']) 0 $flags))
  }
  return , $list
}

function Send-KeyCombo($combo, [int]$holdMs, [int]$repeat, [int]$intervalMs) {
  $total = 0
  for ($i = 0; $i -lt $repeat; $i++) {
    $total += Send-Inputs (New-KeyEvents $combo $true)
    if ($holdMs -gt 0) { Start-Sleep -Milliseconds $holdMs }
    $total += Send-Inputs (New-KeyEvents $combo $false)
    if ($i -lt ($repeat - 1) -and $intervalMs -gt 0) { Start-Sleep -Milliseconds $intervalMs }
  }
  return $total
}

function Send-Text([string]$text, [int]$delayMs) {
  $batch = New-Object System.Collections.ArrayList
  $sent = 0
  $chars = $text.ToCharArray()
  for ($i = 0; $i -lt $chars.Length; $i++) {
    $c = $chars[$i]
    $code = [int]$c
    if ($code -eq 13) {
      if (($i + 1) -lt $chars.Length -and [int]$chars[$i + 1] -eq 10) { continue }
      [void]$batch.Add((New-KeyInput 0x0D 0 0)); [void]$batch.Add((New-KeyInput 0x0D 0 2))
    } elseif ($code -eq 10) {
      [void]$batch.Add((New-KeyInput 0x0D 0 0)); [void]$batch.Add((New-KeyInput 0x0D 0 2))
    } elseif ($code -eq 9) {
      [void]$batch.Add((New-KeyInput 0x09 0 0)); [void]$batch.Add((New-KeyInput 0x09 0 2))
    } else {
      [void]$batch.Add((New-KeyInput 0 $code 4)); [void]$batch.Add((New-KeyInput 0 $code 6))
    }
    if ($delayMs -gt 0 -or $batch.Count -ge 128) {
      $sent += Send-Inputs $batch
      $batch.Clear()
      if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
    }
  }
  if ($batch.Count -gt 0) { $sent += Send-Inputs $batch }
  return $sent
}

$script:Handlers['mouse.position'] = {
  param($a)
  $p = [System.Windows.Forms.Cursor]::Position
  $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; screen = [ordered]@{ x = [int]$v.X; y = [int]$v.Y; width = [int]$v.Width; height = [int]$v.Height } }
}

$script:Handlers['mouse.move'] = {
  param($a)
  $pt = Get-PointArg $a ''
  if ($null -eq $pt) { throw 'Informe x e y de destino.' }
  $p = Set-CursorChecked $pt.x $pt.y
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; requested_x = $pt.x; requested_y = $pt.y }
}

$script:Handlers['mouse.click'] = {
  param($a)
  $button = [string](Get-Arg $a 'button' 'left')
  $clicks = [int](Get-Arg $a 'clicks' 1)
  $hold = [int](Get-Arg $a 'hold_ms' 30)
  $interval = [int](Get-Arg $a 'interval_ms' 60)
  $mods = Get-Arg $a 'modifiers' $null
  $fl = Get-ButtonFlags $button
  $pt = Get-PointArg $a ''
  if ($null -ne $pt) { $null = Set-CursorChecked $pt.x $pt.y; Start-Sleep -Milliseconds 25 }
  $sent = 0
  if ($null -ne $mods -and @($mods).Count -gt 0) { $sent += Send-Inputs (New-KeyEvents $mods $true) }
  try {
    for ($i = 0; $i -lt $clicks; $i++) {
      $sent += Send-Inputs @((New-MouseInput $fl.down 0))
      if ($hold -gt 0) { Start-Sleep -Milliseconds $hold }
      $sent += Send-Inputs @((New-MouseInput $fl.up 0))
      if ($i -lt ($clicks - 1) -and $interval -gt 0) { Start-Sleep -Milliseconds $interval }
    }
  } finally {
    if ($null -ne $mods -and @($mods).Count -gt 0) { $null = Send-Inputs (New-KeyEvents $mods $false) }
  }
  $p = [System.Windows.Forms.Cursor]::Position
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; button = $button; clicks = $clicks; events = $sent }
}

$script:Handlers['mouse.button'] = {
  param($a)
  $button = [string](Get-Arg $a 'button' 'left')
  $action = [string](Get-Arg $a 'action' '')
  $fl = Get-ButtonFlags $button
  $pt = Get-PointArg $a ''
  if ($null -ne $pt) { $null = Set-CursorChecked $pt.x $pt.y; Start-Sleep -Milliseconds 25 }
  if ($action -eq 'down') { $null = Send-Inputs @((New-MouseInput $fl.down 0)) }
  elseif ($action -eq 'up') { $null = Send-Inputs @((New-MouseInput $fl.up 0)) }
  else { throw "Ação inválida: $action (use down ou up)." }
  $p = [System.Windows.Forms.Cursor]::Position
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; button = $button; action = $action }
}

$script:Handlers['mouse.drag'] = {
  param($a)
  $button = [string](Get-Arg $a 'button' 'left')
  $steps = [int](Get-Arg $a 'steps' 15)
  $duration = [int](Get-Arg $a 'duration_ms' 300)
  $fl = Get-ButtonFlags $button
  $from = Get-PointArg $a 'from_'
  $to = Get-PointArg $a 'to_'
  if ($null -eq $from -or $null -eq $to) { throw 'Informe from_x, from_y, to_x e to_y.' }
  $null = Set-CursorChecked $from.x $from.y
  Start-Sleep -Milliseconds 40
  $null = Send-Inputs @((New-MouseInput $fl.down 0))
  try {
    Start-Sleep -Milliseconds 40
    $delay = [int][Math]::Max(1, $duration / [Math]::Max(1, $steps))
    for ($i = 1; $i -le $steps; $i++) {
      $x = [int][Math]::Round($from.x + ($to.x - $from.x) * $i / $steps)
      $y = [int][Math]::Round($from.y + ($to.y - $from.y) * $i / $steps)
      $null = Set-CursorChecked $x $y
      Start-Sleep -Milliseconds $delay
    }
    Start-Sleep -Milliseconds 40
  } finally {
    $null = Send-Inputs @((New-MouseInput $fl.up 0))
  }
  $p = [System.Windows.Forms.Cursor]::Position
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; button = $button; steps = $steps }
}

$script:Handlers['mouse.scroll'] = {
  param($a)
  $amount = [int](Get-Arg $a 'amount' 0)
  $axis = [string](Get-Arg $a 'axis' 'vertical')
  $pt = Get-PointArg $a ''
  if ($amount -eq 0) { throw 'Informe uma quantidade diferente de zero (positivo rola para cima ou direita, negativo para baixo ou esquerda).' }
  if ($null -ne $pt) { $null = Set-CursorChecked $pt.x $pt.y; Start-Sleep -Milliseconds 25 }
  $flag = $(if ($axis -eq 'horizontal') { $script:MOUSEEVENTF_HWHEEL } else { $script:MOUSEEVENTF_WHEEL })
  $dir = $(if ($amount -gt 0) { 1 } else { -1 })
  $n = [Math]::Abs($amount)
  for ($i = 0; $i -lt $n; $i++) {
    $null = Send-Inputs @((New-MouseInput $flag (120 * $dir)))
    Start-Sleep -Milliseconds 15
  }
  $p = [System.Windows.Forms.Cursor]::Position
  return [ordered]@{ x = [int]$p.X; y = [int]$p.Y; axis = $axis; notches = $amount }
}

$script:Handlers['key.type'] = {
  param($a)
  $text = [string](Get-Arg $a 'text' '')
  $delay = [int](Get-Arg $a 'delay_ms' 0)
  if ($text.Length -eq 0) { throw 'O texto está vazio.' }
  $sent = Send-Text $text $delay
  return [ordered]@{ characters = $text.Length; events = $sent }
}

$script:Handlers['key.press'] = {
  param($a)
  $combo = Get-Arg $a 'combo' $null
  if ($null -eq $combo -or @($combo).Count -eq 0) { throw 'Combinação de teclas vazia.' }
  $sent = Send-KeyCombo $combo ([int](Get-Arg $a 'hold_ms' 20)) ([int](Get-Arg $a 'repeat' 1)) ([int](Get-Arg $a 'interval_ms' 50))
  return [ordered]@{ events = $sent }
}

$script:Handlers['key.down'] = {
  param($a)
  $combo = Get-Arg $a 'combo' $null
  if ($null -eq $combo -or @($combo).Count -eq 0) { throw 'Combinação de teclas vazia.' }
  return [ordered]@{ events = (Send-Inputs (New-KeyEvents $combo $true)) }
}

$script:Handlers['key.up'] = {
  param($a)
  $combo = Get-Arg $a 'combo' $null
  if ($null -eq $combo -or @($combo).Count -eq 0) { throw 'Combinação de teclas vazia.' }
  return [ordered]@{ events = (Send-Inputs (New-KeyEvents $combo $false)) }
}

$script:Handlers['key.sequence'] = {
  param($a)
  $steps = Get-Arg $a 'steps' $null
  if ($null -eq $steps -or @($steps).Count -eq 0) { throw 'A sequência está vazia.' }
  $events = 0
  $done = 0
  foreach ($s in $steps) {
    $op = [string]$s['op']
    switch ($op) {
      'type' { $events += Send-Text ([string]$s['text']) ([int]$(if ($s.ContainsKey('delay_ms')) { $s['delay_ms'] } else { 0 })) }
      'press' { $events += Send-KeyCombo $s['combo'] ([int]$(if ($s.ContainsKey('hold_ms')) { $s['hold_ms'] } else { 20 })) 1 0 }
      'down' { $events += Send-Inputs (New-KeyEvents $s['combo'] $true) }
      'up' { $events += Send-Inputs (New-KeyEvents $s['combo'] $false) }
      'wait' { Start-Sleep -Milliseconds ([int]$s['ms']) }
      default { throw "Passo desconhecido na sequência: $op" }
    }
    $done++
  }
  return [ordered]@{ steps = $done; events = $events }
}

# Libera modificadores e botões do mouse que ficaram pressionados (usado após falha ou timeout).
$script:Handlers['input.release_all'] = {
  param($a)
  $released = New-Object System.Collections.ArrayList
  $keys = [ordered]@{ shift = 0x10; ctrl = 0x11; alt = 0x12; lwin = 0x5B; rwin = 0x5C }
  foreach ($k in $keys.Keys) {
    $st = [int](Invoke-Api 'GetAsyncKey' ([object[]]@([int]$keys[$k])))
    if (($st -band 0x8000) -ne 0) {
      $fl = $(if ($k -eq 'lwin' -or $k -eq 'rwin') { 3 } else { 2 })
      $null = Send-Inputs @((New-KeyInput ([int]$keys[$k]) 0 $fl))
      [void]$released.Add($k)
    }
  }
  $buttons = [ordered]@{ left = 0x01; right = 0x02; middle = 0x04 }
  foreach ($b in $buttons.Keys) {
    $st = [int](Invoke-Api 'GetAsyncKey' ([object[]]@([int]$buttons[$b])))
    if (($st -band 0x8000) -ne 0) {
      $null = Send-Inputs @((New-MouseInput $script:MouseFlags[$b].up 0))
      [void]$released.Add("mouse_$b")
    }
  }
  return [ordered]@{ released = $released.ToArray() }
}