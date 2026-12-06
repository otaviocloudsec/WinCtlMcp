# =============================================================================
# diagnostics.ps1: diagnóstico SOMENTE LEITURA da segurança do sistema.
# Nada aqui altera registro, políticas ou configurações: apenas lê o estado do
# Smart App Control e os eventos do Code Integrity.
# =============================================================================

function Get-SacState {
  $value = $null
  try {
    $p = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -ErrorAction Stop
    $value = [int]$p.VerifiedAndReputablePolicyState
  } catch { $value = $null }
  $text = 'não foi possível ler'
  switch ($value) {
    0 { $text = 'desativado' }
    1 { $text = 'ativado (modo de imposição)' }
    2 { $text = 'em modo de avaliação' }
    default { if ($null -ne $value) { $text = "valor desconhecido ($value)" } }
  }
  return @{ value = $value; text = $text }
}

$script:Handlers['diag.security'] = {
  param($a)
  $sinceMin = [int](Get-Arg $a 'since_minutes' 60)
  $pathContains = [string](Get-Arg $a 'path_contains' '')
  $maxEvents = [int](Get-Arg $a 'max_events' 20)
  $sac = Get-SacState
  $admin = $false
  try { $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { }

  $raw = @()
  $readError = $null
  try {
    $filter = @{ LogName = 'Microsoft-Windows-CodeIntegrity/Operational'; Id = 3033, 3034, 3076, 3077, 3118; StartTime = (Get-Date).AddMinutes(-$sinceMin) }
    $raw = @(Get-WinEvent -FilterHashtable $filter -MaxEvents 300 -ErrorAction Stop)
  } catch {
    if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') { $raw = @() }
    else { $readError = [string]$_.Exception.Message; $raw = @() }
  }

  # O Code Integrity registra caminhos de dispositivo (\Device\HarddiskVolume3\Users\...), sem a letra da unidade.
  # Por isso também procura o caminho sem "C:" (ex.: \Users\voce\WinCtlMcp); senão nenhum bloqueio seria atribuído ao projeto.
  $needles = New-Object System.Collections.ArrayList
  if ($pathContains) {
    [void]$needles.Add($pathContains)
    if ($pathContains -match '^[A-Za-z]:(\\.+)$') { [void]$needles.Add($Matches[1]) }
  }
  $matching = New-Object System.Collections.ArrayList
  $all = New-Object System.Collections.ArrayList
  foreach ($e in $raw) {
    $msg = ([string]$e.Message -replace '\s+', ' ')
    $item = [ordered]@{ time = $e.TimeCreated.ToString('o'); id = [int]$e.Id; message = $(if ($msg.Length -gt 320) { $msg.Substring(0, 320) + '...' } else { $msg }) }
    [void]$all.Add($item)
    foreach ($n in $needles) {
      if ($msg.IndexOf($n, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { [void]$matching.Add($item); break }
    }
  }
  $shown = $(if ($pathContains) { $matching } else { $all })
  $sample = @($shown | Select-Object -First $maxEvents)
  return [ordered]@{
    smart_app_control = $sac.text
    smart_app_control_value = $sac.value
    is_admin = [bool]$admin
    window_minutes = $sinceMin
    block_events_total = [int]$all.Count
    block_events_matching_path = $(if ($pathContains) { [int]$matching.Count } else { $null })
    path_filter = $pathContains
    sample = $sample
    read_error = $readError
    note = 'Eventos considerados: 3033, 3034, 3076, 3077 e 3118 do log Microsoft-Windows-CodeIntegrity/Operational.'
  }
}
