# =============================================================================
# common.ps1
# Infraestrutura compartilhada pelos workers do WinCtl.
#
# Regras de projeto (Smart App Control):
#   * Somente componentes assinados pela Microsoft (.NET Framework do Windows).
#   * Nenhum Add-Type com código C#, nenhuma DLL auxiliar, nenhuma compilação.
#   * As chamadas ao Windows usam métodos que JÁ EXISTEM nos assemblies do
#     Windows Forms (acessados por reflexão), sem gerar código novo.
#
# Protocolo com o Node: uma linha JSON ASCII por requisição (stdin) e uma linha
# por resposta, iniciada por @@WCTL@@ (stdout). Tudo que vai para stderr é log.
# =============================================================================
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $script:Utf8NoBom
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Web.Extensions

$script:Json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$script:Json.MaxJsonLength = [int]::MaxValue
$script:Json.RecursionLimit = 200
$script:Handlers = @{}
$script:Flags = [Reflection.BindingFlags]'NonPublic,Public,Static,Instance'
$script:WfAsm = [System.Windows.Forms.Form].Assembly
$script:Types = @{
  Safe   = $script:WfAsm.GetType('System.Windows.Forms.SafeNativeMethods')
  Unsafe = $script:WfAsm.GetType('System.Windows.Forms.UnsafeNativeMethods')
}
$script:ApiSpec = @{
  SetDpiAware   = @('Safe', 'SetProcessDPIAware', 0)
  GetForeground = @('Unsafe', 'GetForegroundWindow', 0)
  SetForeground = @('Unsafe', 'SetForegroundWindow', 1)
  ShowWindow    = @('Safe', 'ShowWindow', 2)
  GetWindowRect = @('Unsafe', 'GetWindowRect', 2)
  GetPlacement  = @('Unsafe', 'GetWindowPlacement', 2)
  IsZoomed      = @('Unsafe', 'IsZoomed', 1)
  IsVisible     = @('Safe', 'IsWindowVisible', 1)
  IsWindow      = @('Unsafe', 'IsWindow', 1)
  GetTextLen    = @('Safe', 'GetWindowTextLength', 1)
  GetText       = @('Unsafe', 'GetWindowText', 3)
  GetClass      = @('Unsafe', 'GetClassName', 3)
  GetPid        = @('Safe', 'GetWindowThreadProcessId', 2)
  EnumWindows   = @('Safe', 'EnumWindows', 2)
  SendInput     = @('Unsafe', 'SendInput', 3)
  GetAsyncKey   = @('Unsafe', 'GetAsyncKeyState', 1)
}
$script:ApiCache = @{}

function Get-Raw($o) {
  if ($o -is [System.Management.Automation.PSObject]) { return $o.psobject.BaseObject }
  return $o
}

function Get-Arg($a, [string]$name, $default = $null) {
  if ($null -ne $a -and $a.ContainsKey($name) -and $null -ne $a[$name]) { return $a[$name] }
  return $default
}

function Get-ApiMethod([string]$key) {
  if ($script:ApiCache.ContainsKey($key)) { return $script:ApiCache[$key] }
  $spec = $script:ApiSpec[$key]
  if ($null -eq $spec) { throw "API desconhecida: $key" }
  $type = $script:Types[$spec[0]]
  if ($null -eq $type) { throw "Tipo interno do Windows Forms não encontrado: $($spec[0])" }
  foreach ($m in $type.GetMethods($script:Flags)) {
    if ($m.Name -eq $spec[1] -and $m.GetParameters().Length -eq [int]$spec[2]) { $script:ApiCache[$key] = $m; return $m }
  }
  throw "Método interno do Windows Forms não encontrado: $($spec[1]). Esta versão do .NET Framework é incompatível."
}

function Invoke-Api([string]$key, [object[]]$params) {
  $m = Get-ApiMethod $key
  for ($i = 0; $i -lt $params.Length; $i++) { if ($params[$i] -is [System.Management.Automation.PSObject]) { $params[$i] = $params[$i].psobject.BaseObject } }
  return $m.Invoke($null, $params)
}

function Get-StructSize([Type]$t) {
  $szm = [System.Runtime.InteropServices.Marshal].GetMethod('SizeOf', [Type[]]@([Type]))
  return [int]$szm.Invoke($null, @(, $t))
}

function New-HRef($h) { return [System.Runtime.InteropServices.HandleRef]::new($null, [IntPtr][long]$h) }

# ---------------------------------------------------------------------------
# DPI: o processo precisa ser DPI aware para que tela, janelas e mouse usem
# os mesmos pixels físicos. Chamado uma única vez, antes de qualquer consulta.
# ---------------------------------------------------------------------------
$script:DpiAware = $false
try { $script:DpiAware = [bool](Invoke-Api 'SetDpiAware' ([object[]]@())) } catch { $script:DpiAware = $false }

# ---------------------------------------------------------------------------
# Janelas (consulta e ações simples)
# ---------------------------------------------------------------------------
function Get-Foreground { return [long](Invoke-Api 'GetForeground' ([object[]]@())) }

function Test-WinValid($h) { return [bool](Invoke-Api 'IsWindow' ([object[]]@((New-HRef $h)))) }

function Get-WinTitle($h) {
  $len = [int](Invoke-Api 'GetTextLen' ([object[]]@((New-HRef $h))))
  if ($len -le 0) { return '' }
  $sb = New-Object System.Text.StringBuilder ($len + 2)
  $p = [object[]]@((New-HRef $h), $sb, [int]($len + 2))
  $null = Invoke-Api 'GetText' $p
  return $sb.ToString()
}

function Get-WinClass($h) {
  $sb = New-Object System.Text.StringBuilder 256
  $p = [object[]]@((New-HRef $h), $sb, [int]256)
  $null = Invoke-Api 'GetClass' $p
  return $sb.ToString()
}

function Get-WinPid($h) {
  $p = [object[]]@((New-HRef $h), [int]0)
  $null = Invoke-Api 'GetPid' $p
  return [int]$p[1]
}

function Get-WinRect($h) {
  $rt = (Get-ApiMethod 'GetWindowRect').GetParameters()[1].ParameterType.GetElementType()
  $r = [Activator]::CreateInstance($rt)
  $p = [object[]]@((New-HRef $h), $r)
  $ok = [bool](Invoke-Api 'GetWindowRect' $p)
  if (-not $ok) { return $null }
  $o = $p[1]
  $l = [int]$rt.GetField('left').GetValue($o)
  $t = [int]$rt.GetField('top').GetValue($o)
  $rr = [int]$rt.GetField('right').GetValue($o)
  $b = [int]$rt.GetField('bottom').GetValue($o)
  return @{ x = $l; y = $t; width = ($rr - $l); height = ($b - $t) }
}

function Get-WinShowCmd($h) {
  $wt = (Get-ApiMethod 'GetPlacement').GetParameters()[1].ParameterType.GetElementType()
  $wp = [Activator]::CreateInstance($wt)
  $wt.GetField('length').SetValue($wp, [int](Get-StructSize $wt))
  $p = [object[]]@((New-HRef $h), $wp)
  $ok = [bool](Invoke-Api 'GetPlacement' $p)
  if (-not $ok) { return -1 }
  return [int]$wt.GetField('showCmd').GetValue($p[1])
}

function Get-WinState($h, $rect) {
  $cmd = -1
  try { $cmd = Get-WinShowCmd $h } catch { $cmd = -1 }
  if ($cmd -eq 2) { return 'minimized' }
  if ($cmd -eq 3) { return 'maximized' }
  if ($null -ne $rect -and $rect.x -le -30000) { return 'minimized' }
  if ([bool](Invoke-Api 'IsZoomed' ([object[]]@((New-HRef $h))))) { return 'maximized' }
  return 'normal'
}

$script:ProcNameCache = @{}
function Get-ProcName([int]$procId) {
  if ($script:ProcNameCache.ContainsKey($procId)) { return $script:ProcNameCache[$procId] }
  $n = ''
  try { $n = [System.Diagnostics.Process]::GetProcessById($procId).ProcessName } catch { $n = '' }
  $script:ProcNameCache[$procId] = $n
  return $n
}

function Get-AllWindowHandles {
  $list = New-Object System.Collections.ArrayList
  $cbType = (Get-ApiMethod 'EnumWindows').GetParameters()[0].ParameterType
  $sb = { param($h, $l) $null = $list.Add([long]$h); return $true }.GetNewClosure()
  $cb = [System.Management.Automation.LanguagePrimitives]::ConvertTo($sb, $cbType)
  $null = Invoke-Api 'EnumWindows' ([object[]]@($cb, [IntPtr]::Zero))
  return , $list.ToArray()
}

function Get-WinInfo($h, [long]$fg) {
  $rect = Get-WinRect $h
  $procId = Get-WinPid $h
  $info = [ordered]@{
    hwnd = [long]$h
    title = (Get-WinTitle $h)
    class = (Get-WinClass $h)
    pid = $procId
    process = (Get-ProcName $procId)
    state = (Get-WinState $h $rect)
    foreground = ([long]$h -eq $fg)
    visible = [bool](Invoke-Api 'IsVisible' ([object[]]@((New-HRef $h))))
    x = $null; y = $null; width = $null; height = $null
  }
  if ($null -ne $rect) { $info.x = $rect.x; $info.y = $rect.y; $info.width = $rect.width; $info.height = $rect.height }
  return $info
}

# ---------------------------------------------------------------------------
# Entrada (SendInput) usando as estruturas que o próprio Windows Forms já define
# ---------------------------------------------------------------------------
$script:InputReady = $false
function Initialize-InputTypes {
  if ($script:InputReady) { return }
  $m = Get-ApiMethod 'SendInput'
  $script:InputT = $m.GetParameters()[1].ParameterType.GetElementType()
  $script:InputTypeField = $script:InputT.GetField('type', $script:Flags)
  $script:InputUnionField = $script:InputT.GetField('inputUnion', $script:Flags)
  $script:UnionT = $script:InputUnionField.FieldType
  $script:MiField = $script:UnionT.GetField('mi', $script:Flags)
  $script:KiField = $script:UnionT.GetField('ki', $script:Flags)
  $script:MiT = $script:MiField.FieldType
  $script:KiT = $script:KiField.FieldType
  $script:InputSize = Get-StructSize $script:InputT
  $script:InputReady = $true
}

function New-KeyInput([int]$vk, [int]$scan, [int]$flags) {
  Initialize-InputTypes
  $ki = [Activator]::CreateInstance($script:KiT)
  $s16 = $(if ($scan -gt 32767) { [int16]($scan - 65536) } else { [int16]$scan })
  $script:KiT.GetField('wVk').SetValue($ki, [int16]$vk)
  $script:KiT.GetField('wScan').SetValue($ki, $s16)
  $script:KiT.GetField('dwFlags').SetValue($ki, [int]$flags)
  $script:KiT.GetField('time').SetValue($ki, [int]0)
  $script:KiT.GetField('dwExtraInfo').SetValue($ki, [IntPtr]::Zero)
  $u = [Activator]::CreateInstance($script:UnionT)
  $script:KiField.SetValue($u, $ki)
  $inp = [Activator]::CreateInstance($script:InputT)
  $script:InputTypeField.SetValue($inp, [int]1)
  $script:InputUnionField.SetValue($inp, $u)
  return $inp
}

function New-MouseInput([int]$flags, [int]$data) {
  Initialize-InputTypes
  $mi = [Activator]::CreateInstance($script:MiT)
  $script:MiT.GetField('dx').SetValue($mi, [int]0)
  $script:MiT.GetField('dy').SetValue($mi, [int]0)
  $script:MiT.GetField('mouseData').SetValue($mi, [int]$data)
  $script:MiT.GetField('dwFlags').SetValue($mi, [int]$flags)
  $script:MiT.GetField('time').SetValue($mi, [int]0)
  $script:MiT.GetField('dwExtraInfo').SetValue($mi, [IntPtr]::Zero)
  $u = [Activator]::CreateInstance($script:UnionT)
  $script:MiField.SetValue($u, $mi)
  $inp = [Activator]::CreateInstance($script:InputT)
  $script:InputTypeField.SetValue($inp, [int]0)
  $script:InputUnionField.SetValue($inp, $u)
  return $inp
}

function Send-Inputs($inputs) {
  Initialize-InputTypes
  $n = $inputs.Count
  if ($n -eq 0) { return 0 }
  $arr = [Array]::CreateInstance($script:InputT, $n)
  for ($i = 0; $i -lt $n; $i++) { $arr.SetValue((Get-Raw $inputs[$i]), $i) }
  $sent = [int](Invoke-Api 'SendInput' ([object[]]@([uint32]$n, $arr, [int]$script:InputSize)))
  if ($sent -ne $n) {
    throw "O Windows aceitou $sent de $n eventos de entrada. Isso costuma ocorrer quando a janela em primeiro plano está elevada (administrador), a tela está bloqueada ou a área de trabalho segura está ativa."
  }
  return $sent
}

# ---------------------------------------------------------------------------
# Protocolo
# ---------------------------------------------------------------------------
function Write-Msg($obj) {
  [Console]::Out.WriteLine('@@WCTL@@' + $script:Json.Serialize($obj))
  [Console]::Out.Flush()
}

function Get-RootException($ex) {
  while ($null -ne $ex.InnerException -and (($ex -is [System.Reflection.TargetInvocationException]) -or ($ex -is [System.Management.Automation.MethodInvocationException]))) { $ex = $ex.InnerException }
  return $ex
}

$script:Handlers['core.ping'] = {
  param($a)
  return [ordered]@{
    pong = $true
    pid = $PID
    language = $ExecutionContext.SessionState.LanguageMode.ToString()
    powershell = $PSVersionTable.PSVersion.ToString()
    clr = [Environment]::Version.ToString()
    dpi_aware = $script:DpiAware
    apartment = [System.Threading.Thread]::CurrentThread.GetApartmentState().ToString()
  }
}

# Somente quando o servidor roda em modo de teste (WINCTL_TEST_TOOLS=1)
if ($env:WINCTL_TEST_TOOLS -eq '1') {
  $script:Handlers['test.sleep'] = {
    param($a)
    $ms = [int](Get-Arg $a 'ms' 1000)
    Start-Sleep -Milliseconds $ms
    return [ordered]@{ slept = $ms }
  }
  $script:Handlers['test.fail'] = {
    param($a)
    throw 'Falha simulada pelo worker (teste de isolamento de erros).'
  }
}

function Start-WorkerLoop([string]$WorkerName) {
  $reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::ASCII)
  Write-Msg ([ordered]@{ event = 'ready'; worker = $WorkerName; pid = $PID; language = $ExecutionContext.SessionState.LanguageMode.ToString(); powershell = $PSVersionTable.PSVersion.ToString(); dpi_aware = $script:DpiAware })
  while ($true) {
    $line = $reader.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Length -eq 0) { continue }
    $id = 0
    try {
      $req = $script:Json.DeserializeObject($line)
      $id = $req['id']
      $cmd = [string]$req['cmd']
      $a = $req['args']
      if ($null -eq $a) { $a = @{} }
      if ($cmd -eq 'exit') { Write-Msg ([ordered]@{ id = $id; ok = $true; result = @{ bye = $true } }); break }
      $h = $script:Handlers[$cmd]
      if ($null -eq $h) { throw "Comando desconhecido no worker ${WorkerName}: $cmd" }
      $sw = [System.Diagnostics.Stopwatch]::StartNew()
      $out = @(& $h $a)
      $res = $null
      if ($out.Count -gt 0) { $res = $out[$out.Count - 1] }
      Write-Msg ([ordered]@{ id = $id; ok = $true; ms = $sw.ElapsedMilliseconds; result = $res })
    } catch {
      $ex = Get-RootException $_.Exception
      $msg = [string]$ex.Message
      for ($x = $_.Exception; $null -ne $x; $x = $x.InnerException) { if ($x.GetType().Name -eq 'ElementNotAvailableException') { $msg = 'O elemento não está mais disponível (a janela ou o controle foi fechado ou recriado). Execute ui_tree ou ui_find novamente para obter referências atuais.'; break } }
      Write-Msg ([ordered]@{ id = $id; ok = $false; error = [ordered]@{ message = $msg; type = $ex.GetType().Name } })
    }
  }
}
