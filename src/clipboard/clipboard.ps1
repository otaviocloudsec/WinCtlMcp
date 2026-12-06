# =============================================================================
# clipboard.ps1: área de transferência (texto) com nova tentativa em caso de concorrência.
# Requer thread STA (o worker de entrada é iniciado com -Sta).
# =============================================================================

function Invoke-ClipboardRetry([scriptblock]$op, [int]$tries = 12) {
  for ($i = 1; $i -le $tries; $i++) {
    try {
      return (& $op)
    } catch {
      $ex = Get-RootException $_.Exception
      $busy = ($ex -is [System.Runtime.InteropServices.ExternalException])
      if (-not $busy -or $i -eq $tries) {
        if ($busy) { throw 'A área de transferência está em uso por outro aplicativo e não foi liberada a tempo. Tente novamente em instantes.' }
        throw
      }
      Start-Sleep -Milliseconds 80
    }
  }
}

$script:Handlers['clip.get'] = {
  param($a)
  $max = [int](Get-Arg $a 'max_chars' 100000)
  $formats = @()
  $hasText = $false
  $text = ''
  $r = Invoke-ClipboardRetry {
    $o = [System.Windows.Forms.Clipboard]::GetDataObject()
    $f = @()
    if ($null -ne $o) { $f = @($o.GetFormats()) }
    $has = [System.Windows.Forms.Clipboard]::ContainsText([System.Windows.Forms.TextDataFormat]::UnicodeText)
    $t = ''
    if ($has) { $t = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText) }
    return @{ formats = $f; has = $has; text = $t }
  }
  $text = [string]$r.text
  $len = $text.Length
  $truncated = $false
  if ($len -gt $max) { $text = $text.Substring(0, $max); $truncated = $true }
  return [ordered]@{ has_text = [bool]$r.has; text = $text; length = $len; truncated = $truncated; formats = @($r.formats | ForEach-Object { [string]$_ }) }
}

$script:Handlers['clip.set'] = {
  param($a)
  $text = [string](Get-Arg $a 'text' '')
  if ($text.Length -eq 0) {
    Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::Clear() } | Out-Null
    return [ordered]@{ length = 0; cleared = $true }
  }
  Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::SetDataObject($text, $true, 10, 100) } | Out-Null
  $check = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText) }
  return [ordered]@{ length = $text.Length; verified = ([string]$check -eq $text) }
}

$script:Handlers['clip.clear'] = {
  param($a)
  Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::Clear() } | Out-Null
  return [ordered]@{ cleared = $true }
}
