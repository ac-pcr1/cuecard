# Starts Cue Card with an out-of-repo room config. Copy this file and room.example.json into %USERPROFILE%\cuecard-config
# (room.example.json -> room.json), edit the addresses, and run this file. No password is stored in it.
# The camera password is read from camera.secret, which is encrypted with Windows DPAPI: only the Windows user who
# created it can read it. Create it as the user who will run the app:
#   Read-Host 'Camera password' -AsSecureString | ConvertFrom-SecureString | Set-Content "$env:USERPROFILE\cuecard-config\camera.secret"
# scripts\cuecard-portable.ps1 -Action Import rewrites the repo path below when you move to another account.
$repo = 'C:\repos\cuecard'
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:ROOM_CONFIG = Join-Path $dir 'room.json'
# 1 = dry-run (nothing is sent to that device), 0 = live. Start with 1 until you trust the room.
$env:DLZ_DRY_RUN = '1'; $env:CAMERA_DRY_RUN = '1'; $env:WIRELESS_DRY_RUN = '1'
$secretFile = Join-Path $dir 'camera.secret'
if (Test-Path $secretFile) {
  $sec = Get-Content $secretFile | ConvertTo-SecureString
  $env:CAMERA_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
$log = Join-Path $env:TEMP 'cuecard-app.log'
$p = Start-Process node -ArgumentList 'dist/src/main.js' -WorkingDirectory (Join-Path $repo 'app') -RedirectStandardOutput $log -RedirectStandardError "$log.err" -WindowStyle Hidden -PassThru
Remove-Item Env:CAMERA_PASSWORD -ErrorAction SilentlyContinue
"started pid $($p.Id), log $log"
