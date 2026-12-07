# Worker de diagnóstico (somente leitura). Processo próprio para que a leitura do log de eventos,
# que pode ser lenta, nunca bloqueie janelas, tela, mouse ou teclado.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\diagnostics\diagnostics.ps1')
. (Join-Path $here '..\system\system.ps1')
Start-WorkerLoop 'diag'
