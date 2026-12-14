# Execute na raiz do projeto com ffmpeg e Wrangler configurados.
# .\scripts\encode-hls.ps1 -Input .\tour.mp4 -Slug modulo-01 -DryRun
# Remova -DryRun para publicar no R2. Uma variante ate 720p, sem ampliar a fonte.
# DryRun codifica localmente e mostra os destinos, sem enviar arquivos.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][Alias('Input')][string]$SourceFile,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]+(-[a-z0-9]+)*$')][string]$Slug,
    [string]$Bucket = 'imovelblindado-media',
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$source = (Get-Item -LiteralPath $SourceFile).FullName
$output = New-Item -ItemType Directory -Path (Join-Path (Get-Location) "dist/hls/$Slug/$([guid]::NewGuid())")
Write-Host "HLS: $output"
$manifest = Join-Path $output.FullName 'index.m3u8'
$segments = Join-Path $output.FullName 'segment-%05d.ts'
& ffmpeg -hide_banner -loglevel error -i $source -map 0:v:0 -map '0:a:0?' -vf "scale=-2:trunc(min(ih\,720)/2)*2" -c:v libx264 -pix_fmt yuv420p -crf 22 -force_key_frames 'expr:gte(t,n_forced*6)' -c:a aac -b:a 128k -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_filename $segments $manifest
if ($LASTEXITCODE -ne 0) { throw 'Falha ao codificar HLS.' }

# Publique o manifesto por ultimo.
$files = @(Get-ChildItem -LiteralPath $output.FullName -Filter '*.ts' -File)
if (!$files.Count) { throw 'Sem segmentos HLS.' }
foreach ($file in ($files + (Get-Item -LiteralPath $manifest))) {
    $key = "$Bucket/guides/$Slug/$($file.Name)"
    $mime = if ($file.Extension -eq '.ts') { 'video/mp2t' } else { 'application/vnd.apple.mpegurl' }
    Write-Host "$key ($mime)"
    if (!$DryRun) {
        & npx --no-install wrangler r2 object put $key --file $file.FullName --content-type $mime --remote
        if ($LASTEXITCODE -ne 0) { throw "Falha ao enviar $key" }
    }
}
