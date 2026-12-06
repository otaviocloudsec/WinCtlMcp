# Worker de captura de tela (processo PowerShell dedicado, STA).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\screen\screen.ps1')
Start-WorkerLoop 'screen'
