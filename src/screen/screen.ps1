# =============================================================================
# screen.ps1: captura de tela e informações de monitores.
# Usa apenas System.Drawing e System.Windows.Forms (assinados pela Microsoft).
# Independente da UI Automation: este worker nunca carrega UIAutomationClient.
# =============================================================================

function Get-ScreenInfo {
  $list = New-Object System.Collections.ArrayList
  $i = 0
  foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
    $i++
    $b = $s.Bounds
    $w = $s.WorkingArea
    [void]$list.Add([ordered]@{
      index = $i
      device = [string]$s.DeviceName
      primary = [bool]$s.Primary
      x = [int]$b.X; y = [int]$b.Y; width = [int]$b.Width; height = [int]$b.Height
      work_x = [int]$w.X; work_y = [int]$w.Y; work_width = [int]$w.Width; work_height = [int]$w.Height
      bits_per_pixel = [int]$s.BitsPerPixel
    })
  }
  $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
  $dpi = [int]$g.DpiX
  $g.Dispose()
  return [ordered]@{
    monitors = $list.ToArray()
    virtual = [ordered]@{ x = [int]$v.X; y = [int]$v.Y; width = [int]$v.Width; height = [int]$v.Height }
    dpi = $dpi
    scale_percent = [int][Math]::Round($dpi * 100 / 96)
    dpi_aware = $script:DpiAware
    coordinate_space = 'pixels físicos da área de trabalho virtual (origem no canto superior esquerdo do monitor principal)'
  }
}

function Resolve-CaptureRect($region, $monitor) {
  $virtual = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($null -ne $region) {
    $r = [System.Drawing.Rectangle]::new([int]$region['x'], [int]$region['y'], [int]$region['width'], [int]$region['height'])
    $r = [System.Drawing.Rectangle]::Intersect($r, $virtual)
    if ($r.Width -le 0 -or $r.Height -le 0) {
      throw "A região informada está fora da tela. Área visível: x=$($virtual.X), y=$($virtual.Y), largura=$($virtual.Width), altura=$($virtual.Height)."
    }
    return $r
  }
  $screens = [System.Windows.Forms.Screen]::AllScreens
  if ($null -eq $monitor) { return [System.Windows.Forms.Screen]::PrimaryScreen.Bounds }
  if ([string]$monitor -eq 'all') { return $virtual }
  $idx = [int]$monitor
  if ($idx -lt 1 -or $idx -gt $screens.Length) { throw "O monitor $idx não existe. Monitores disponíveis: 1 até $($screens.Length)." }
  return $screens[$idx - 1].Bounds
}

function Copy-ScreenRect([System.Drawing.Rectangle]$r) {
  $bmp = New-Object System.Drawing.Bitmap($r.Width, $r.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($r.X, $r.Y, 0, 0, $r.Size)
  } finally { $g.Dispose() }
  return $bmp
}

function Resize-Bitmap([System.Drawing.Bitmap]$src, [double]$scale) {
  $w = [Math]::Max(1, [int][Math]::Round($src.Width * $scale))
  $h = [Math]::Max(1, [int][Math]::Round($src.Height * $scale))
  $dst = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($dst)
  try {
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($src, 0, 0, $w, $h)
  } finally { $g.Dispose() }
  return $dst
}

function ConvertTo-ImageBytes([System.Drawing.Bitmap]$bmp, [string]$format, [int]$quality) {
  $ms = New-Object System.IO.MemoryStream
  try {
    if ($format -eq 'jpeg') {
      $codec = $null
      foreach ($c in [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()) { if ($c.MimeType -eq 'image/jpeg') { $codec = $c; break } }
      $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
      $bmp.Save($ms, $codec, $ep)
      $ep.Dispose()
    } else {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    return , $ms.ToArray()
  } finally { $ms.Dispose() }
}

function Test-BlankBitmap([System.Drawing.Bitmap]$bmp) {
  $colors = @{}
  $sx = [Math]::Max(1, [int]($bmp.Width / 40))
  $sy = [Math]::Max(1, [int]($bmp.Height / 25))
  for ($x = 0; $x -lt $bmp.Width; $x += $sx) {
    for ($y = 0; $y -lt $bmp.Height; $y += $sy) { $colors[$bmp.GetPixel($x, $y).ToArgb()] = 1 }
  }
  return $colors.Count
}

$script:Handlers['screen.info'] = {
  param($a)
  return Get-ScreenInfo
}

$script:Handlers['screen.capture'] = {
  param($a)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $fmt = ([string](Get-Arg $a 'format' 'png')).ToLowerInvariant()
  if ($fmt -ne 'png' -and $fmt -ne 'jpeg') { throw "Formato inválido: $fmt (use png ou jpeg)." }
  $quality = [int](Get-Arg $a 'quality' 80)
  $maxDim = [int](Get-Arg $a 'max_dimension' 0)
  $maxBytes = [long](Get-Arg $a 'max_bytes' 2000000)
  $cursor = [bool](Get-Arg $a 'include_cursor' $false)
  $rect = Resolve-CaptureRect (Get-Arg $a 'region' $null) (Get-Arg $a 'monitor' $null)
  $toDispose = New-Object System.Collections.ArrayList
  $notes = New-Object System.Collections.ArrayList
  try {
    $bmp = Copy-ScreenRect $rect
    [void]$toDispose.Add($bmp)
    $unique = Test-BlankBitmap $bmp
    if ($cursor) {
      $p = [System.Windows.Forms.Cursor]::Position
      $cx = $p.X - $rect.X
      $cy = $p.Y - $rect.Y
      if ($cx -ge 0 -and $cy -ge 0 -and $cx -lt $rect.Width -and $cy -lt $rect.Height) {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 2
        $g.DrawEllipse($pen, $cx - 10, $cy - 10, 20, 20)
        $g.DrawLine($pen, $cx - 16, $cy, $cx + 16, $cy)
        $g.DrawLine($pen, $cx, $cy - 16, $cx, $cy + 16)
        $pen.Dispose(); $g.Dispose()
        [void]$notes.Add("Cursor desenhado em ($($p.X), $($p.Y)).")
      }
    }
    $base = $bmp
    if ($maxDim -gt 0 -and [Math]::Max($bmp.Width, $bmp.Height) -gt $maxDim) {
      $base = Resize-Bitmap $bmp ($maxDim / [double][Math]::Max($bmp.Width, $bmp.Height))
      [void]$toDispose.Add($base)
      [void]$notes.Add("Imagem reduzida para $($base.Width)x$($base.Height) (max_dimension=$maxDim).")
    }
    $final = $base
    $finalFmt = $fmt
    $bytes = ConvertTo-ImageBytes $base $fmt $quality
    if ($bytes.Length -gt $maxBytes) {
      $chain = @(@{ q = 85; s = 1.0 }, @{ q = 70; s = 0.75 }, @{ q = 60; s = 0.5 })
      foreach ($step in $chain) {
        $cand = $base
        if ($step.s -lt 1.0) { $cand = Resize-Bitmap $base $step.s; [void]$toDispose.Add($cand) }
        $b2 = ConvertTo-ImageBytes $cand 'jpeg' $step.q
        $final = $cand; $finalFmt = 'jpeg'; $bytes = $b2
        [void]$notes.Add("Imagem acima de $maxBytes bytes: recodificada como JPEG qualidade $($step.q), escala $($step.s).")
        if ($bytes.Length -le $maxBytes) { break }
      }
    }
    $mime = $(if ($finalFmt -eq 'jpeg') { 'image/jpeg' } else { 'image/png' })
    return [ordered]@{
      width = [int]$final.Width
      height = [int]$final.Height
      format = $finalFmt
      mime = $mime
      bytes = [int]$bytes.Length
      scale = [Math]::Round($final.Width / [double]$rect.Width, 4)
      region = [ordered]@{ x = [int]$rect.X; y = [int]$rect.Y; width = [int]$rect.Width; height = [int]$rect.Height }
      unique_colors_sampled = [int]$unique
      blank_suspected = ($unique -le 1)
      capture_ms = [int]$sw.ElapsedMilliseconds
      notes = $notes.ToArray()
      data = [Convert]::ToBase64String($bytes)
    }
  } finally {
    foreach ($b in $toDispose) { try { $b.Dispose() } catch { } }
  }
}
