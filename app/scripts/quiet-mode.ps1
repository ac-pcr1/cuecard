# Quiet mode for the show computer (Windows, current user only, no admin needed).
#   quiet-mode.ps1 -Action On      mute Windows sounds and turn off pop-up notifications (and their sounds)
#   quiet-mode.ps1 -Action Off     put back exactly what was there before
#   quiet-mode.ps1 -Action Status  prints quiet=on or quiet=off
# The old settings are saved in %LOCALAPPDATA%\CueCard\quiet-mode-backup.json first, so Off can restore them.
param([Parameter(Mandatory = $true)][ValidateSet('On', 'Off', 'Status')][string]$Action)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'CueCard'
$backup = Join-Path $dir 'quiet-mode-backup.json'
$toastKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
$notifKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
$apps = 'HKCU:\AppEvents\Schemes\Apps'

function Get-Dword($path, $name) {
  $p = Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction SilentlyContinue
  if ($null -eq $p) { return $null } else { return [int]$p.$name }
}
function Set-Dword($path, $name, $value) {
  if ($null -eq $value) { Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction SilentlyContinue; return }
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  New-ItemProperty -LiteralPath $path -Name $name -Value $value -PropertyType DWord -Force | Out-Null
}
# every sound event's "current" sound (what Windows plays); its default value is the sound file
function Get-SoundKeys {
  Get-ChildItem -LiteralPath $apps -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -eq '.Current' }
}

if ($Action -eq 'Status') {
  if (Test-Path -LiteralPath $backup) { Write-Output 'quiet=on' } else { Write-Output 'quiet=off' }
  exit 0
}

if ($Action -eq 'On') {
  if (Test-Path -LiteralPath $backup) { Write-Output 'quiet=on'; exit 0 }
  $sounds = @()
  foreach ($k in Get-SoundKeys) {
    $v = $k.GetValue('', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $kind = 'String'
    try { $kind = $k.GetValueKind('').ToString() } catch { }
    $sounds += [pscustomobject]@{ path = $k.Name; value = $v; kind = $kind }
  }
  $saved = [pscustomobject]@{
    toast = Get-Dword $toastKey 'ToastEnabled'
    notifSound = Get-Dword $notifKey 'NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND'
    sounds = $sounds
  }
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $saved | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $backup -Encoding UTF8
  foreach ($s in $sounds) {
    $reg = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(($s.path -replace '^HKEY_CURRENT_USER\\', ''), $true)
    if ($reg) { $reg.SetValue('', '', [Microsoft.Win32.RegistryValueKind]::String); $reg.Close() }
  }
  Set-Dword $toastKey 'ToastEnabled' 0
  Set-Dword $notifKey 'NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND' 0
  Write-Output 'quiet=on'
  exit 0
}

# Off
if (-not (Test-Path -LiteralPath $backup)) { Write-Output 'quiet=off'; exit 0 }
$saved = Get-Content -LiteralPath $backup -Raw | ConvertFrom-Json
foreach ($s in @($saved.sounds)) {
  $reg = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(($s.path -replace '^HKEY_CURRENT_USER\\', ''), $true)
  if ($reg) {
    $kind = [Microsoft.Win32.RegistryValueKind]$s.kind
    $val = if ($null -eq $s.value) { '' } else { [string]$s.value }
    $reg.SetValue('', $val, $kind); $reg.Close()
  }
}
Set-Dword $toastKey 'ToastEnabled' $saved.toast
Set-Dword $notifKey 'NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND' $saved.notifSound
Remove-Item -LiteralPath $backup -Force
Write-Output 'quiet=off'
