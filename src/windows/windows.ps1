# =============================================================================
# windows.ps1: listagem e controle de janelas de nível superior.
# Usa as APIs do Windows já presentes no Windows Forms (sem UI Automation).
# =============================================================================

function Test-ProcessMatch([string]$actual, [string]$wanted) {
  if (-not $wanted) { return $true }
  $w = $wanted.ToLowerInvariant()
  if ($w.EndsWith('.exe')) { $w = $w.Substring(0, $w.Length - 4) }
  return ($actual.ToLowerInvariant() -eq $w)
}

function Get-FilteredWindows($a) {
  $includeHidden = [bool](Get-Arg $a 'include_hidden' $false)
  $includeUntitled = [bool](Get-Arg $a 'include_untitled' $false)
  $titleContains = [string](Get-Arg $a 'title_contains' '')
  $titleRegex = [string](Get-Arg $a 'title_regex' '')
  $procName = [string](Get-Arg $a 'process_name' '')
  $pidFilter = [int](Get-Arg $a 'pid' 0)
  $hwndFilter = [long](Get-Arg $a 'hwnd' 0)
  $limit = [int](Get-Arg $a 'limit' 200)
  $fg = Get-Foreground
  $rx = $null
  if ($titleRegex) { $rx = [regex]::new($titleRegex, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase, [TimeSpan]::FromMilliseconds(500)) }
  $result = New-Object System.Collections.ArrayList
  $z = 0
  $total = 0
  foreach ($h in (Get-AllWindowHandles)) {
    $z++
    if ($hwndFilter -ne 0 -and [long]$h -ne $hwndFilter) { continue }
    $visible = [bool](Invoke-Api 'IsVisible' ([object[]]@((New-HRef $h))))
    if (-not $includeHidden -and -not $visible) { continue }
    $title = Get-WinTitle $h
    if (-not $includeUntitled -and $title -eq '') { continue }
    if ($titleContains -and $title.IndexOf($titleContains, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    if ($null -ne $rx -and -not $rx.IsMatch($title)) { continue }
    $info = Get-WinInfo $h $fg
    if ($pidFilter -ne 0 -and $info.pid -ne $pidFilter) { continue }
    if (-not (Test-ProcessMatch $info.process $procName)) { continue }
    if (-not $includeHidden -and $null -ne $info.width -and ($info.width -le 0 -or $info.height -le 0)) { continue }
    $info.z = $z
    $total++
    if ($result.Count -lt $limit) { [void]$result.Add($info) }
  }
  return [ordered]@{ windows = $result.ToArray(); total_matches = $total; truncated = ($total -gt $result.Count); foreground_hwnd = $fg }
}

function Invoke-ShowWindow($h, [int]$cmd) {
  $null = Invoke-Api 'ShowWindow' ([object[]]@((New-HRef $h), [int]$cmd))
}

function Invoke-ActivateWindow($h) {
  $rect = Get-WinRect $h
  if ((Get-WinState $h $rect) -eq 'minimized') { Invoke-ShowWindow $h 9; Start-Sleep -Milliseconds 120 }
  $null = Invoke-Api 'SetForeground' ([object[]]@((New-HRef $h)))
  Start-Sleep -Milliseconds 80
  if ((Get-Foreground) -eq [long]$h) { return 'SetForegroundWindow' }
  try {
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.Interaction]::AppActivate([int](Get-WinPid $h))
    Start-Sleep -Milliseconds 100
  } catch { }
  if ((Get-Foreground) -eq [long]$h) { return 'AppActivate' }
  # Último recurso: um toque na tecla Alt libera a troca de janela em primeiro plano.
  try { $null = Send-Inputs @((New-KeyInput 0x12 0 0), (New-KeyInput 0x12 0 2)) } catch { }
  $null = Invoke-Api 'SetForeground' ([object[]]@((New-HRef $h)))
  Start-Sleep -Milliseconds 100
  if ((Get-Foreground) -eq [long]$h) { return 'Alt+SetForegroundWindow' }
  return 'falhou'
}

$script:Handlers['win.list'] = {
  param($a)
  return Get-FilteredWindows $a
}

$script:Handlers['win.active'] = {
  param($a)
  $fg = Get-Foreground
  if ($fg -eq 0) { return [ordered]@{ window = $null; note = 'Nenhuma janela está em primeiro plano (área de trabalho segura ou bloqueio de tela).' } }
  return [ordered]@{ window = (Get-WinInfo $fg $fg) }
}

$script:Handlers['win.action'] = {
  param($a)
  $h = [long](Get-Arg $a 'hwnd' 0)
  $action = [string](Get-Arg $a 'action' '')
  if ($h -eq 0 -or -not (Test-WinValid $h)) { throw "A janela $h não existe mais. Use window_list para obter um identificador atual." }
  $method = ''
  switch ($action) {
    'minimize' { Invoke-ShowWindow $h 6 }
    'maximize' { Invoke-ShowWindow $h 3 }
    'restore' { Invoke-ShowWindow $h 9 }
    'activate' { $method = Invoke-ActivateWindow $h }
    default { throw "Ação inválida: $action (use activate, minimize, maximize ou restore)." }
  }
  Start-Sleep -Milliseconds 150
  $fg = Get-Foreground
  $info = Get-WinInfo $h $fg
  $ok = $false
  switch ($action) {
    'minimize' { $ok = ($info.state -eq 'minimized') }
    'maximize' { $ok = ($info.state -eq 'maximized') }
    'restore' { $ok = ($info.state -eq 'normal') }
    'activate' { $ok = ($fg -eq $h) }
  }
  return [ordered]@{ action = $action; success = $ok; method = $method; window = $info }
}
