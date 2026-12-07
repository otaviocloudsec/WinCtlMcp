# =============================================================================
# applications.ps1: processos com janelas, informações de execução e abertura de aplicativos.
# A validação de segurança do que pode ser aberto fica em applications/index.js.
# =============================================================================

function Get-WindowsByProcess {
  $map = @{}
  foreach ($h in (Get-AllWindowHandles)) {
    if (-not [bool](Invoke-Api 'IsVisible' ([object[]]@((New-HRef $h))))) { continue }
    $title = Get-WinTitle $h
    if ($title -eq '') { continue }
    $procId = Get-WinPid $h
    if (-not $map.ContainsKey($procId)) { $map[$procId] = New-Object System.Collections.ArrayList }
    [void]$map[$procId].Add([ordered]@{ hwnd = [long]$h; title = $title })
  }
  return $map
}

function Get-ProcessBrief($p, $wins) {
  $path = $null
  try { $path = $p.MainModule.FileName } catch { $path = $null }
  $start = $null
  try { $start = $p.StartTime.ToString('o') } catch { $start = $null }
  $resp = $null
  try { $resp = [bool]$p.Responding } catch { $resp = $null }
  $w = @()
  if ($null -ne $wins -and $wins.ContainsKey($p.Id)) { $w = $wins[$p.Id].ToArray() }
  return [ordered]@{
    pid = [int]$p.Id
    name = [string]$p.ProcessName
    path = $path
    start_time = $start
    responding = $resp
    memory_mb = [Math]::Round($p.WorkingSet64 / 1MB, 1)
    session_id = [int]$p.SessionId
    window_count = $w.Count
    windows = $w
  }
}

$script:Handlers['app.list'] = {
  param($a)
  $only = [bool](Get-Arg $a 'only_with_windows' $true)
  $nameContains = [string](Get-Arg $a 'name_contains' '')
  $limit = [int](Get-Arg $a 'limit' 200)
  $wins = Get-WindowsByProcess
  $list = New-Object System.Collections.ArrayList
  $total = 0
  foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
    try {
      $has = $wins.ContainsKey($p.Id)
      if ($only -and -not $has) { continue }
      if ($nameContains -and $p.ProcessName.IndexOf($nameContains, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
      $total++
      if ($list.Count -lt $limit) { [void]$list.Add((Get-ProcessBrief $p $wins)) }
    } finally { $p.Dispose() }
  }
  return [ordered]@{ processes = $list.ToArray(); total_matches = $total; truncated = ($total -gt $list.Count) }
}

$script:Handlers['app.info'] = {
  param($a)
  $procId = [int](Get-Arg $a 'pid' 0)
  $hwnd = [long](Get-Arg $a 'hwnd' 0)
  if ($procId -eq 0 -and $hwnd -ne 0) {
    if (-not (Test-WinValid $hwnd)) { throw "A janela $hwnd não existe mais." }
    $procId = Get-WinPid $hwnd
  }
  if ($procId -eq 0) { throw 'Informe pid ou hwnd.' }
  $p = $null
  try { $p = [System.Diagnostics.Process]::GetProcessById($procId) } catch { throw "O processo $procId não existe." }
  $wins = Get-WindowsByProcess
  $brief = Get-ProcessBrief $p $wins
  $cpu = $null
  try { $cpu = [Math]::Round($p.TotalProcessorTime.TotalSeconds, 2) } catch { $cpu = $null }
  $brief.cpu_seconds = $cpu
  $brief.threads = $(try { [int]$p.Threads.Count } catch { $null })
  $brief.handles = $(try { [int]$p.HandleCount } catch { $null })
  $brief.main_window_title = [string]$p.MainWindowTitle
  $cmdline = $null
  $parent = $null
  $session = $null
  try {
    $cim = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$procId" -ErrorAction Stop
    if ($null -ne $cim) { $cmdline = [string]$cim.CommandLine; $parent = [int]$cim.ParentProcessId }
  } catch { $cmdline = $null }
  $brief.command_line = $cmdline
  $brief.parent_pid = $parent
  $p.Dispose()
  return $brief
}

$script:Handlers['app.launch'] = {
  param($a)
  $target = [string](Get-Arg $a 'target' '')
  $arguments = [string](Get-Arg $a 'arguments' '')
  $wd = [string](Get-Arg $a 'working_dir' '')
  $style = [string](Get-Arg $a 'window_style' 'normal')
  $waitIdle = [int](Get-Arg $a 'wait_idle_ms' 0)
  if (-not $target) { throw 'Informe o aplicativo, documento ou endereço a abrir.' }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $target
  $psi.Arguments = $arguments
  $psi.UseShellExecute = $true
  if ($wd) { $psi.WorkingDirectory = $wd }
  switch ($style) {
    'minimized' { $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Minimized }
    'maximized' { $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Maximized }
    default { $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Normal }
  }
  $proc = [System.Diagnostics.Process]::Start($psi)
  $procId = 0
  $name = ''
  $idle = $null
  if ($null -ne $proc) {
    try { $procId = [int]$proc.Id; $name = [string]$proc.ProcessName } catch { }
    if ($waitIdle -gt 0) {
      try { $idle = [bool]$proc.WaitForInputIdle($waitIdle) } catch { $idle = $null }
    }
  }
  return [ordered]@{ started = $true; pid = $procId; process = $name; input_idle = $idle; note = $(if ($procId -eq 0) { 'O Windows entregou o pedido a um aplicativo já em execução ou ao programa associado; não há PID próprio.' } else { '' }) }
}

# Encerra processos. Padrão: fechamento educado (CloseMainWindow, como clicar no X: o aplicativo pode pedir para salvar).
# force=true usa Kill (a checagem de allowDestructive é feita no Node). Processos protegidos nunca são tocados.
$script:Handlers['app.stop'] = {
  param($a)
  $procId = [int](Get-Arg $a 'pid' 0)
  $name = [string](Get-Arg $a 'name' '')
  $all = [bool](Get-Arg $a 'all_matches' $false)
  $force = [bool](Get-Arg $a 'force' $false)
  $waitMs = [int](Get-Arg $a 'wait_ms' 3000)
  $budgetMs = [int](Get-Arg $a 'budget_ms' 4000)
  $protectedPids = @(Get-Arg $a 'protected_pids' @()) | ForEach-Object { [int]$_ }
  $protectedNames = @(Get-Arg $a 'protected_names' @()) | ForEach-Object { ([string]$_).ToLowerInvariant() }

  $targets = @()
  if ($procId -ne 0) {
    try { $targets = @([System.Diagnostics.Process]::GetProcessById($procId)) } catch { throw "O processo $procId não existe." }
  } elseif ($name) {
    $n = $name
    if ($n.ToLowerInvariant().EndsWith('.exe')) { $n = $n.Substring(0, $n.Length - 4) }
    $targets = @([System.Diagnostics.Process]::GetProcessesByName($n))
    if ($targets.Count -eq 0) { throw "Nenhum processo chamado $name está em execução." }
    if ($targets.Count -gt 1 -and -not $all) {
      $ids = ($targets | ForEach-Object { $_.Id }) -join ', '
      foreach ($t in $targets) { $t.Dispose() }
      throw "Há $($targets.Count) processos chamados ${name} (pids $ids). Informe pid, ou all_matches=true para encerrar todos."
    }
  } else { throw 'Informe pid ou name.' }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $results = New-Object System.Collections.ArrayList
  foreach ($p in $targets) {
    try {
      $pn = [string]$p.ProcessName
      $r = [ordered]@{ pid = [int]$p.Id; name = $pn; result = '' }
      if ($protectedPids -contains [int]$p.Id -or $protectedNames -contains $pn.ToLowerInvariant()) {
        $r.result = 'protegido (não encerrado)'
      } elseif ($p.HasExited) {
        $r.result = 'já tinha terminado'
      } else {
        $left = [Math]::Max(0, [Math]::Min($waitMs, $budgetMs - [int]$sw.ElapsedMilliseconds))
        if ($force) {
          $p.Kill()
          $r.result = $(if ($p.WaitForExit([Math]::Max(200, $left))) { 'encerrado à força' } else { 'encerramento forçado pedido, ainda finalizando' })
        } else {
          $sent = $false
          try { $sent = $p.CloseMainWindow() } catch { $sent = $false }
          if (-not $sent) { $r.result = 'sem janela principal: não dá para fechar de forma educada (use force=true)' }
          elseif ($p.WaitForExit($left)) { $r.result = 'fechado' }
          else { $r.result = 'pedido de fechamento enviado, mas ainda aberto (pode estar perguntando se deseja salvar)' }
        }
      }
      [void]$results.Add($r)
    } catch {
      [void]$results.Add([ordered]@{ pid = [int]$p.Id; name = [string]$p.ProcessName; result = "erro: $((Get-RootException $_.Exception).Message)" })
    } finally { $p.Dispose() }
  }
  return [ordered]@{ results = $results.ToArray() }
}
