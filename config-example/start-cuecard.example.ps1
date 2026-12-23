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
# Logs: dated files in <config folder>\logs (cuecard-YYYY-MM-DD.log), appended, so a restart never erases earlier output.
# At each start the folder is trimmed to the newest 14 days and 50 MB in total (today's file is never removed).
# The camera password is only in the child's environment; the app never prints it.
$logDir = Join-Path $dir 'logs'; New-Item -ItemType Directory -Force $logDir | Out-Null
$keepDays = 14; $capMB = 50
$log = Join-Path $logDir ('cuecard-{0:yyyy-MM-dd}.log' -f (Get-Date))
Get-ChildItem $logDir -Filter 'cuecard-*.log' | Where-Object { $_.FullName -ne $log -and $_.LastWriteTime -lt (Get-Date).AddDays(-$keepDays) } | Remove-Item -Force
$old = @(Get-ChildItem $logDir -Filter 'cuecard-*.log' | Where-Object { $_.FullName -ne $log } | Sort-Object LastWriteTime)
$total = ($old | Measure-Object Length -Sum).Sum
foreach ($f in $old) { if ($total -le $capMB * 1MB) { break }; $total -= $f.Length; Remove-Item $f.FullName -Force }
"=== start $(Get-Date -Format o) ===" | Add-Content -Path $log
# cmd appends both output streams to the day's file (Start-Process's own redirect would truncate it)
$p = Start-Process cmd -ArgumentList "/c node dist/src/main.js >> `"$log`" 2>&1" -WorkingDirectory (Join-Path $repo 'app') -WindowStyle Hidden -PassThru
Remove-Item Env:CAMERA_PASSWORD -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800
$node = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id) AND Name='node.exe'" | Select-Object -First 1
"started node pid $($node.ProcessId), log $log"
