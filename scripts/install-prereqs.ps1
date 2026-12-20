<#
  Installs what Cue Card needs on a Windows machine, using winget, and can switch on OBS's WebSocket server.
  Run in PowerShell (right-click, Run as administrator for the installs):

    powershell -ExecutionPolicy Bypass -File scripts\install-prereqs.ps1
    powershell -ExecutionPolicy Bypass -File scripts\install-prereqs.ps1 -EnableWebSocket       (OBS must be closed)
    powershell -ExecutionPolicy Bypass -File scripts\install-prereqs.ps1 -Only OBS,VLC          (just some)

  It never removes anything and skips what is already installed. NOT TESTED on every Windows version:
  read the list below first, and check each program opens afterwards.
#>
param(
  [string[]]$Only,
  [switch]$EnableWebSocket,
  [string]$WebSocketPassword
)

$ErrorActionPreference = 'Continue'
$packages = [ordered]@{
  'OBS'    = @{ id = 'OBSProject.OBSStudio'; what = 'OBS Studio (the video core)' }
  'Docker' = @{ id = 'Docker.DockerDesktop'; what = 'Docker Desktop (runs the app)' }
  'NDI'    = @{ id = 'NDI.NDITools';         what = 'NDI Tools (NDI runtime + Studio Monitor)' }
  'VLC'    = @{ id = 'VideoLAN.VLC';         what = 'VLC (to check streams arrive)' }
}

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host 'winget is not available. Install "App Installer" from the Microsoft Store, or use the links in Help > What you need installed.' -ForegroundColor Yellow
} else {
  foreach ($k in $packages.Keys) {
    if ($Only -and ($Only -notcontains $k)) { continue }
    $p = $packages[$k]
    Write-Host "`n== $($p.what)" -ForegroundColor Cyan
    winget list --id $p.id --exact --accept-source-agreements *> $null
    if ($LASTEXITCODE -eq 0) { Write-Host 'already installed, skipping'; continue }
    winget install --id $p.id --exact --silent --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { Write-Host "could not install $($p.id) (exit $LASTEXITCODE). Install it by hand from Help." -ForegroundColor Yellow }
  }
  # DistroAV is a plugin; its winget id is not certain, so look it up and fall back to the download page.
  if (-not $Only -or ($Only -contains 'DistroAV')) {
    Write-Host "`n== DistroAV (NDI plugin for OBS)" -ForegroundColor Cyan
    $hit = winget search DistroAV --accept-source-agreements 2>$null | Select-String -Pattern 'DistroAV' | Select-Object -First 1
    if ($hit) { Write-Host "winget lists: $hit"; Write-Host 'Install it with: winget install <that Id>  (OBS must be closed)' }
    else { Write-Host 'Not in winget. Close OBS, then download and run the installer:'; Write-Host '  https://github.com/DistroAV/DistroAV/releases'; Start-Process 'https://github.com/DistroAV/DistroAV/releases' }
  }
}

if ($EnableWebSocket) {
  Write-Host "`n== OBS WebSocket server" -ForegroundColor Cyan
  if (Get-Process obs64 -ErrorAction SilentlyContinue) { Write-Host 'Close OBS first (it rewrites this file when it exits), then run this again.' -ForegroundColor Yellow; exit 1 }
  $dir = Join-Path $env:APPDATA 'obs-studio\plugin_config\obs-websocket'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir 'config.json'
  $cfg = if (Test-Path $file) { Get-Content $file -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
  if (-not $WebSocketPassword) {
    $chars = (48..57) + (65..90) + (97..122)
    $WebSocketPassword = -join ($chars | Get-Random -Count 20 | ForEach-Object { [char]$_ })
  }
  foreach ($kv in @{ server_enabled = $true; server_port = 4455; auth_required = $true; server_password = $WebSocketPassword }.GetEnumerator()) {
    $cfg | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force
  }
  if (Test-Path $file) { Copy-Item $file "$file.bak" -Force }
  $cfg | ConvertTo-Json | Set-Content -Path $file -Encoding UTF8
  Write-Host 'WebSocket server enabled on port 4455.'
  Write-Host "Password: $WebSocketPassword"
  Write-Host 'Put it in a .env file next to docker-compose.yml as   OBS_PASSWORD=<that password>   (do not commit .env),'
  Write-Host 'then:  docker compose up -d --force-recreate     and set OBS to ws://host.docker.internal:4455 on the Devices page.'
}

Write-Host "`nDone. Next: open Cue Card, Devices page, OBS setup > Create missing." -ForegroundColor Green
