# =============================================================================
# filesystem.ps1: ZIP (criar e extrair) e envio para a Lixeira.
# Só usa assemblies do .NET Framework assinados pela Microsoft (System.IO.Compression e Microsoft.VisualBasic).
# Os caminhos chegam já validados pelo lado Node (filesystem/policy.js); aqui ficam as checagens de ZIP:
# nenhuma entrada pode sair da pasta de destino (zip slip) e o tamanho total descompactado tem limite.
# =============================================================================
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem, Microsoft.VisualBasic

$script:ReparsePoint = [System.IO.FileAttributes]::ReparsePoint

# Lista os arquivos de uma pasta sem seguir junções nem links (evita laços como "Application Data").
function Get-FilesNoLinks([string]$dir) {
  $out = New-Object System.Collections.ArrayList
  $skipped = New-Object System.Collections.ArrayList
  $stack = New-Object System.Collections.Stack
  $stack.Push($dir)
  while ($stack.Count -gt 0) {
    $d = [string]$stack.Pop()
    try {
      foreach ($f in [System.IO.Directory]::GetFiles($d)) {
        if (([System.IO.File]::GetAttributes($f) -band $script:ReparsePoint) -eq 0) { [void]$out.Add($f) }
      }
      foreach ($s in [System.IO.Directory]::GetDirectories($d)) {
        if (([System.IO.File]::GetAttributes($s) -band $script:ReparsePoint) -eq 0) { $stack.Push($s) } else { [void]$skipped.Add($s) }
      }
    } catch { [void]$skipped.Add($d) }
  }
  return @{ files = $out; skipped = $skipped }
}

$script:Handlers['zip.create'] = {
  param($a)
  $sources = @(Get-Arg $a 'sources' @())
  $dest = [string](Get-Arg $a 'dest' '')
  $overwrite = [bool](Get-Arg $a 'overwrite' $false)
  if ($sources.Count -eq 0 -or -not $dest) { throw 'Informe as origens e o arquivo .zip de destino.' }
  if ([System.IO.File]::Exists($dest)) {
    if (-not $overwrite) { throw "O arquivo $dest já existe. Use overwrite=true para substituir." }
    [System.IO.File]::Delete($dest)
  }
  $count = 0
  $bytes = [long]0
  $skipped = New-Object System.Collections.ArrayList
  $zip = [System.IO.Compression.ZipFile]::Open($dest, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($src in $sources) {
      $src = [string]$src
      if ([System.IO.Directory]::Exists($src)) {
        $baseName = [System.IO.Path]::GetFileName($src.TrimEnd('\'))
        $parent = [System.IO.Path]::GetDirectoryName($src.TrimEnd('\'))
        $list = Get-FilesNoLinks $src
        foreach ($s in $list.skipped) { [void]$skipped.Add([string]$s) }
        foreach ($f in $list.files) {
          if ([string]::Equals($f, $dest, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
          $entry = $f.Substring($parent.TrimEnd('\').Length + 1).Replace('\', '/')
          try {
            $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f, $entry, [System.IO.Compression.CompressionLevel]::Optimal)
            $count++; $bytes += (New-Object System.IO.FileInfo $f).Length
          } catch { [void]$skipped.Add("$f ($($_.Exception.Message))") }
        }
        if ($list.files.Count -eq 0) { $null = $zip.CreateEntry("$baseName/") }
      } elseif ([System.IO.File]::Exists($src)) {
        try {
          $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $src, [System.IO.Path]::GetFileName($src), [System.IO.Compression.CompressionLevel]::Optimal)
          $count++; $bytes += (New-Object System.IO.FileInfo $src).Length
        } catch { [void]$skipped.Add("$src ($($_.Exception.Message))") }
      } else {
        [void]$skipped.Add("$src (não existe)")
      }
    }
  } finally { $zip.Dispose() }
  return [ordered]@{ dest = $dest; files = $count; source_bytes = $bytes; zip_bytes = (New-Object System.IO.FileInfo $dest).Length; skipped = @($skipped | Select-Object -First 30); skipped_count = $skipped.Count }
}

$script:Handlers['zip.extract'] = {
  param($a)
  $src = [string](Get-Arg $a 'source' '')
  $dest = [string](Get-Arg $a 'dest' '')
  $overwrite = [bool](Get-Arg $a 'overwrite' $false)
  $maxBytes = [long](Get-Arg $a 'max_bytes' 4000000000)
  if (-not [System.IO.File]::Exists($src)) { throw "O arquivo $src não existe." }
  $root = [System.IO.Path]::GetFullPath($dest.TrimEnd('\') + '\')
  $zip = [System.IO.Compression.ZipFile]::OpenRead($src)
  try {
    $total = [long]0
    foreach ($e in $zip.Entries) { $total += $e.Length }
    if ($total -gt $maxBytes) { throw "O conteúdo descompactado teria $total bytes, acima do limite de $maxBytes bytes." }
    # Checa tudo antes de escrever qualquer coisa.
    foreach ($e in $zip.Entries) {
      $target = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $e.FullName))
      if (-not $target.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Entrada perigosa no ZIP (sai da pasta de destino): $($e.FullName)" }
      if (-not $overwrite -and $e.Name -ne '' -and [System.IO.File]::Exists($target)) { throw "O arquivo $target já existe. Use overwrite=true para substituir." }
    }
    [void][System.IO.Directory]::CreateDirectory($root)
    $count = 0
    foreach ($e in $zip.Entries) {
      $target = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $e.FullName))
      if ($e.Name -eq '') { [void][System.IO.Directory]::CreateDirectory($target); continue }
      [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($target))
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $overwrite)
      $count++
    }
    return [ordered]@{ dest = $root; files = $count; bytes = $total }
  } finally { $zip.Dispose() }
}

# Envia para a Lixeira (recuperável). Exclusão permanente é feita pelo Node e exige allowDestructive.
$script:Handlers['fs.recycle'] = {
  param($a)
  $p = [string](Get-Arg $a 'path' '')
  $ui = [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs
  $bin = [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
  $cancel = [Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException
  if ([System.IO.Directory]::Exists($p)) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, $ui, $bin, $cancel) }
  elseif ([System.IO.File]::Exists($p)) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, $ui, $bin, $cancel) }
  else { throw "O caminho $p não existe." }
  return [ordered]@{ path = $p; recycled = $true }
}
