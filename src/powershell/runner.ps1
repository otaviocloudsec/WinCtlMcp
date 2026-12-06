# =============================================================================
# runner.ps1: executa os comandos de winctl_powershell (um processo novo por chamada).
# Lê do stdin um JSON {commands, cwd, stop_on_error, max_chars} e escreve no fim do stdout
# uma linha @@WCTLPS@@<json> com o resultado de cada comando.
# Os comandos rodam em sequência no MESMO escopo: variáveis e funções de um valem para os seguintes.
# As variáveis internas começam com __w para não colidir com as do usuário.
# =============================================================================
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$__wEnc = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $__wEnc
$OutputEncoding = $__wEnc

$__wReq = [Console]::In.ReadToEnd() | ConvertFrom-Json
$__wMax = [int]$__wReq.max_chars
if ($__wMax -le 0) { $__wMax = 30000 }
if ($__wReq.cwd) { Set-Location -LiteralPath ([string]$__wReq.cwd) }

function __wClip([string]$s) {
  if ($s.Length -gt $__wMax) { return $s.Substring(0, $__wMax) + "`n[... saída cortada em $__wMax caracteres]" }
  return $s
}

$__wResults = New-Object System.Collections.ArrayList
foreach ($__wCmd in @($__wReq.commands)) {
  $__wSw = [System.Diagnostics.Stopwatch]::StartNew()
  $global:LASTEXITCODE = $null
  $__wErrors = New-Object System.Collections.ArrayList
  $__wStderr = New-Object System.Collections.ArrayList
  $__wPlain = New-Object System.Collections.ArrayList
  $__wOk = $true
  try {
    $__wSb = [scriptblock]::Create([string]$__wCmd)
    foreach ($__wItem in @(. $__wSb *>&1)) {
      if ($__wItem -is [System.Management.Automation.ErrorRecord]) {
        # Saída de erro de programas externos (git, ping...): é só texto em stderr; o código de saída decide se falhou.
        if ($__wItem.Exception -is [System.Management.Automation.RemoteException]) { [void]$__wStderr.Add([string]$__wItem.Exception.Message) }
        else { [void]$__wErrors.Add((($__wItem | Out-String -Width 200).Trim())); $__wOk = $false }
      } else { [void]$__wPlain.Add($__wItem) }
    }
  } catch {
    [void]$__wErrors.Add((($_ | Out-String -Width 200).Trim()))
    $__wOk = $false
  }
  $__wCode = $global:LASTEXITCODE
  if ($null -ne $__wCode -and $__wCode -ne 0) { $__wOk = $false }
  [void]$__wResults.Add([ordered]@{
      ok        = $__wOk
      output    = (__wClip (($__wPlain | Out-String -Width 200).TrimEnd()))
      errors    = @($__wErrors | ForEach-Object { __wClip $_ })
      stderr    = (__wClip (($__wStderr -join "`n").TrimEnd()))
      exit_code = $__wCode
      ms        = [int]$__wSw.ElapsedMilliseconds
    })
  if (-not $__wOk -and $__wReq.stop_on_error) { break }
}

$__wOut = [ordered]@{
  results       = @($__wResults)
  ps_version    = $PSVersionTable.PSVersion.ToString()
  edition       = [string]$PSVersionTable.PSEdition
  language_mode = $ExecutionContext.SessionState.LanguageMode.ToString()
  cwd           = (Get-Location).Path
}
[Console]::Out.Write("`n@@WCTLPS@@" + ($__wOut | ConvertTo-Json -Depth 6 -Compress))
