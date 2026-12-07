# Worker de arquivos (ZIP e Lixeira). Processo próprio: compactar uma pasta grande nunca bloqueia
# janelas, tela, mouse ou teclado.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'common.ps1')
. (Join-Path $here '..\filesystem\filesystem.ps1')
Start-WorkerLoop 'files'
