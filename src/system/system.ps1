# =============================================================================
# system.ps1: consultas SOMENTE LEITURA do sistema (roda no worker de diagnóstico).
# Informações do Windows, uso de recursos, serviços e logs de eventos, via CIM e Get-WinEvent.
# =============================================================================

$script:Handlers['sys.info'] = {
  param($a)
  $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
  $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
  $cpus = @(Get-CimInstance -ClassName Win32_Processor -ErrorAction Stop)
  $disks = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction SilentlyContinue)
  $totalKb = [double]$os.TotalVisibleMemorySize
  $freeKb = [double]$os.FreePhysicalMemory
  return [ordered]@{
    os = [string]$os.Caption
    version = [string]$os.Version
    build = [string]$os.BuildNumber
    architecture = [string]$os.OSArchitecture
    uptime_hours = [Math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
    model = ("{0} {1}" -f $cs.Manufacturer, $cs.Model).Trim()
    cpu = [string]$cpus[0].Name.Trim()
    cores = [int](($cpus | Measure-Object -Property NumberOfCores -Sum).Sum)
    logical_processors = [int](($cpus | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum)
    cpu_load_percent = [int](($cpus | Measure-Object -Property LoadPercentage -Average).Average)
    memory_total_gb = [Math]::Round($totalKb / 1MB, 1)
    memory_used_percent = [int][Math]::Round(100 * ($totalKb - $freeKb) / [Math]::Max(1, $totalKb))
    disks = @($disks | ForEach-Object { [ordered]@{ drive = [string]$_.DeviceID; label = [string]$_.VolumeName; size_gb = [Math]::Round([double]$_.Size / 1GB, 1); free_gb = [Math]::Round([double]$_.FreeSpace / 1GB, 1) } })
  }
}

# Processos que mais usam CPU ou memória agora (contadores de desempenho, sem amostragem manual).
$script:Handlers['sys.top'] = {
  param($a)
  $sortBy = [string](Get-Arg $a 'sort_by' 'cpu')
  $limit = [int](Get-Arg $a 'limit' 15)
  $cores = [Math]::Max(1, [Environment]::ProcessorCount)
  $rows = @(Get-CimInstance -ClassName Win32_PerfFormattedData_PerfProc_Process -ErrorAction Stop |
    Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } |
    ForEach-Object { [ordered]@{ pid = [int]$_.IDProcess; name = ([string]$_.Name -replace '#\d+$', ''); cpu_percent = [Math]::Round([double]$_.PercentProcessorTime / $cores, 1); memory_mb = [Math]::Round([double]$_.WorkingSetPrivate / 1MB, 1) } })
  $key = $(if ($sortBy -eq 'memory') { 'memory_mb' } else { 'cpu_percent' })
  $sorted = @($rows | Sort-Object -Property @{ Expression = { $_[$key] } } -Descending | Select-Object -First $limit)
  return [ordered]@{ sort_by = $key; processes = $sorted }
}

$script:Handlers['sys.services'] = {
  param($a)
  $nameContains = [string](Get-Arg $a 'name_contains' '')
  $state = [string](Get-Arg $a 'state' '')
  $limit = [int](Get-Arg $a 'limit' 50)
  $all = @(Get-CimInstance -ClassName Win32_Service -ErrorAction Stop)
  $list = @($all | Where-Object {
      (-not $nameContains -or $_.Name.IndexOf($nameContains, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or ([string]$_.DisplayName).IndexOf($nameContains, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -and
      (-not $state -or [string]::Equals([string]$_.State, $state, [System.StringComparison]::OrdinalIgnoreCase))
    } | Sort-Object Name)
  return [ordered]@{
    total_matches = $list.Count
    services = @($list | Select-Object -First $limit | ForEach-Object { [ordered]@{ name = [string]$_.Name; display = [string]$_.DisplayName; state = [string]$_.State; start = [string]$_.StartMode; pid = [int]$_.ProcessId } })
  }
}

$script:Handlers['sys.events'] = {
  param($a)
  $log = [string](Get-Arg $a 'log' 'System')
  $levels = @(Get-Arg $a 'levels' @(1, 2, 3)) | ForEach-Object { [int]$_ }
  $since = [int](Get-Arg $a 'since_minutes' 1440)
  $max = [int](Get-Arg $a 'limit' 20)
  $source = [string](Get-Arg $a 'source' '')
  $filter = @{ LogName = $log; StartTime = (Get-Date).AddMinutes(-$since) }
  if ($levels.Count -gt 0) { $filter.Level = $levels }
  if ($source) { $filter.ProviderName = $source }
  $events = @()
  try {
    $events = @(Get-WinEvent -FilterHashtable $filter -MaxEvents $max -ErrorAction Stop)
  } catch {
    if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { throw }
  }
  return [ordered]@{
    log = $log
    events = @($events | ForEach-Object {
        $m = ([string]$_.Message -replace '\s+', ' ').Trim()
        if ($m.Length -gt 300) { $m = $m.Substring(0, 300) + '...' }
        [ordered]@{ time = $_.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss'); level = [string]$_.LevelDisplayName; id = [int]$_.Id; source = [string]$_.ProviderName; message = $m }
      })
  }
}

$script:Handlers['sys.logs'] = {
  param($a)
  $nameContains = [string](Get-Arg $a 'name_contains' '')
  $logs = @(Get-WinEvent -ListLog * -ErrorAction SilentlyContinue | Where-Object { $_.RecordCount -gt 0 -and (-not $nameContains -or $_.LogName.IndexOf($nameContains, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) } | Sort-Object RecordCount -Descending | Select-Object -First 40)
  return [ordered]@{ logs = @($logs | ForEach-Object { [ordered]@{ name = [string]$_.LogName; records = [long]$_.RecordCount } }) }
}
