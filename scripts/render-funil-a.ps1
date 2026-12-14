# Regenerar no Windows a partir da raiz do projeto com
# powershell -NoProfile -File scripts/render-funil-a.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$folder = Join-Path $PSScriptRoot '../public/og'
[void][IO.Directory]::CreateDirectory($folder)
$image = [Drawing.Bitmap]::new(1200, 630)
$canvas = [Drawing.Graphics]::FromImage($image)
$canvas.SmoothingMode = 'AntiAlias'
$canvas.TextRenderingHint = 'AntiAliasGridFit'
$canvas.Clear([Drawing.ColorTranslator]::FromHtml('#F6F8FA'))
$navy = [Drawing.ColorTranslator]::FromHtml('#143B59')
$accent = [Drawing.ColorTranslator]::FromHtml('#006960')
function Write-PosterText($text, $x, $y, $size, $style, $color) {
  $font = [Drawing.Font]::new('Segoe UI', $size, $style, [Drawing.GraphicsUnit]::Pixel)
  $brush = [Drawing.SolidBrush]::new($color)
  $canvas.DrawString($text, $font, $brush, $x, $y, [Drawing.StringFormat]::GenericTypographic)
  $font.Dispose()
  $brush.Dispose()
}
# Escudo e casa do componente Logo em escala 2.
$pen = [Drawing.Pen]::new($navy, 2.5)
$pen.LineJoin = 'Round'
$canvas.TranslateTransform(80, 72)
$canvas.ScaleTransform(2, 2)
$shield = [Drawing.Drawing2D.GraphicsPath]::new()
$shield.AddLine(16,2,29,7)
$shield.AddBezier(29,17,29,25,23,30,16,34)
$shield.AddBezier(16,34,9,30,3,25,3,17)
$shield.AddLine(3,7,16,2)
$canvas.DrawPath($pen,$shield)
$canvas.DrawLines($pen,[Drawing.Point[]]@('8,16','16,9','24,16'))
$canvas.DrawLines($pen,[Drawing.Point[]]@('11,14','11,22','21,22','21,14'))
$canvas.DrawLine($pen,16,22,16,17)
$canvas.ResetTransform()
Write-PosterText 'Imóvel' 162 76 44 'Regular' $navy
Write-PosterText 'Blindado' 286 76 44 'Bold' $navy
Write-PosterText '2027' 1000 76 44 'Bold' $accent
$pen.Color = [Drawing.ColorTranslator]::FromHtml('#D5DFE6')
$canvas.DrawLine($pen,80,194,1120,194)
Write-PosterText 'Quanto imposto você' 76 243 88 'Bold' $navy
Write-PosterText 'vai pagar no aluguel?' 76 343 88 'Bold' $navy
Write-PosterText 'Simule a CBS e o IBS para 2027' 81 506 38 'Regular' $accent
$image.Save((Join-Path $folder 'funil-a.png'), [Drawing.Imaging.ImageFormat]::Png)
$shield.Dispose()
$pen.Dispose()
$canvas.Dispose()
$image.Dispose()
