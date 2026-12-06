# Worker de acessibilidade (UI Automation). Processo PowerShell dedicado, em MTA
# (a UI Automation recomenda MTA para clientes, evitando impasses com provedores).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\accessibility\uia.ps1')
Start-WorkerLoop 'uia'
