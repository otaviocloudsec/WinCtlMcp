# Worker de entrada (mouse, teclado) e área de transferência (processo PowerShell dedicado, STA).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\input\input.ps1')
. (Join-Path $here '..\clipboard\clipboard.ps1')
Start-WorkerLoop 'input'
