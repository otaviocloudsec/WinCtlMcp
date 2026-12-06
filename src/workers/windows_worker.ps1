# Worker de janelas e aplicativos (processo PowerShell dedicado, STA).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\windows\windows.ps1')
. (Join-Path $here '..\applications\applications.ps1')
Start-WorkerLoop 'windows'
