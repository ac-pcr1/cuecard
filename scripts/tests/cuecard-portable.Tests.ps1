# Pester (v3 or newer) tests for scripts\cuecard-portable.ps1. Run:  Invoke-Pester scripts\tests
# They only use temp folders and fake devices; nothing real is read or changed.
$script = Join-Path (Split-Path -Parent $PSScriptRoot) 'cuecard-portable.ps1'

function New-Fixture {
  $root = Join-Path ([IO.Path]::GetTempPath()) ('cc-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  $old = Join-Path $root 'Users\$olduser'      # a "$" in the user name, like the real one
  $cfg = Join-Path $old 'cuecard-config'
  $repo = Join-Path $root 'repos\cuecard'
  $obs = Join-Path $old 'AppData\Roaming\obs-studio'
  foreach ($d in $cfg, "$repo\app\state", "$repo\app\shows\saved", "$obs\basic\profiles\Untitled", "$obs\basic\scenes", "$obs\plugin_config\obs-websocket") { New-Item -ItemType Directory -Path $d -Force | Out-Null }
  $room = '{"cameras":[{"id":"cam1","host":"127.0.0.1","port":1,"password":"camsecret"}],"dlz":{"host":"127.0.0.1","port":1},"obs":{"url":"ws://127.0.0.1:1","password":"obspw123"}}'
  [IO.File]::WriteAllText("$cfg\room.json", $room)
  [IO.File]::WriteAllText("$cfg\start-cuecard.ps1", "`$x = '$repo\app'`r`nGet-Content '$cfg\camera.secret'")
  [IO.File]::WriteAllText("$cfg\camera.secret", 'FAKEDPAPI')
  [IO.File]::WriteAllText("$cfg\notes.md", 'dlz notes')
  [IO.File]::WriteAllText("$repo\app\state\camera-limits.json", '{}')
  [IO.File]::WriteAllText("$repo\app\shows\saved\gala.json", '{"name":"gala"}')
  [IO.File]::WriteAllText("$obs\basic\profiles\Untitled\basic.ini", '[General]')
  $sceneJson = '{"sources":[{"file":"' + ($old.Replace('\', '\\')) + '\\logo.png"}]}'
  [IO.File]::WriteAllText("$obs\basic\scenes\Untitled.json", $sceneJson)
  [IO.File]::WriteAllText("$obs\plugin_config\obs-websocket\config.json", '{"auth_required":true,"server_enabled":true,"server_password":"obspw123","server_port":4455}')
  @{ Root = $root; Old = $old; Cfg = $cfg; Repo = $repo; Obs = $obs }
}

Describe 'Remove-Secrets' {
  . $script
  It 'blanks password-like properties at any depth and reports them' {
    $o = '{"a":{"password":"x","list":[{"apiToken":"y","host":"h"}]},"obs":{"password":""}}' | ConvertFrom-Json
    $found = New-Object System.Collections.ArrayList
    Remove-Secrets $o '' $found
    $o.a.password | Should Be ''
    $o.a.list[0].apiToken | Should Be ''
    $o.a.list[0].host | Should Be 'h'
    $found.Count | Should Be 2
  }
}

Describe 'Convert-Paths' {
  . $script
  It 'replaces literal paths, including a $ in the user name, in plain and JSON-escaped form' {
    $pairs = @(, @('C:\Users\$bob', 'C:\Users\alice'))
    (Convert-Paths 'dir C:\USERS\$bob\x' $pairs) | Should Be 'dir C:\Users\alice\x'
    (Convert-Paths '{"p":"C:\\Users\\$bob\\x"}' $pairs -JsonEscaped) | Should Be '{"p":"C:\\Users\\alice\\x"}'
  }
}

Describe 'Export then Import' {
  $f = New-Fixture
  $zip = Join-Path $f.Root 'bundle.zip'
  $newHome = Join-Path $f.Root 'Users\newuser'
  $newCfg = Join-Path $newHome 'cuecard-config'
  $newRepo = Join-Path $f.Root 'repos\other'
  $newObs = Join-Path $newHome 'AppData\Roaming\obs-studio'
  New-Item -ItemType Directory -Path "$newRepo\app" -Force | Out-Null

  $realHome = $env:USERPROFILE; $env:USERPROFILE = $f.Old
  & $script -Action Export -Bundle $zip -ConfigDir $f.Cfg -RepoDir $f.Repo -ObsDir $f.Obs | Out-Null
  $env:USERPROFILE = $newHome

  It 'writes a bundle with no secret file and no password text in it' {
    Test-Path $zip | Should Be $true
    $x = Join-Path $f.Root 'unzipped'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $x)
    Test-Path "$x\config\camera.secret" | Should Be $false
    Test-Path "$x\config\notes.md" | Should Be $true
    $hits = Get-ChildItem $x -Recurse -File | Select-String -Pattern 'obspw123', 'camsecret', 'FAKEDPAPI' -List
    @($hits).Count | Should Be 0
  }

  & $script -Action Import -Bundle $zip -ConfigDir $newCfg -RepoDir $newRepo -ObsDir $newObs `
    -CameraPassword (ConvertTo-SecureString 'newcam' -AsPlainText -Force) `
    -ObsPassword (ConvertTo-SecureString 'newobs' -AsPlainText -Force) -NoPrompt -SkipVerify -IgnoreRunningObs | Out-Null

  It 'restores the config folder and rewrites paths in the launcher' {
    Test-Path "$newCfg\notes.md" | Should Be $true
    $l = Get-Content "$newCfg\start-cuecard.ps1" -Raw
    $l.Contains("$newRepo\app") | Should Be $true
    $l.Contains($f.Repo) | Should Be $false
  }
  It 'writes a camera.secret this user can decrypt, from the password given now' {
    $sec = Get-Content "$newCfg\camera.secret" | ConvertTo-SecureString
    [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)) | Should Be 'newcam'
  }
  It 'puts the new OBS password in room.json and in the OBS WebSocket config' {
    (Get-Content "$newCfg\room.json" -Raw | ConvertFrom-Json).obs.password | Should Be 'newobs'
    (Get-Content "$newObs\plugin_config\obs-websocket\config.json" -Raw | ConvertFrom-Json).server_password | Should Be 'newobs'
  }
  It 'restores the OBS scene collection with the old user name gone from its paths' {
    $s = Get-Content "$newObs\basic\scenes\Untitled.json" -Raw
    $s.Contains('olduser') | Should Be $false
  }
  It 'restores repo data into the new repo' {
    Test-Path "$newRepo\app\shows\saved\gala.json" | Should Be $true
    Test-Path "$newRepo\app\state\camera-limits.json" | Should Be $true
  }
  It 'refuses to overwrite an existing config folder without -Force' {
    $threw = $false
    try { & $script -Action Import -Bundle $zip -ConfigDir $newCfg -RepoDir $newRepo -ObsDir $newObs -NoPrompt -SkipVerify -SkipObs | Out-Null } catch { $threw = $true }
    $threw | Should Be $true
  }
  It 'leaves the source untouched' {
    Test-Path "$($f.Cfg)\camera.secret" | Should Be $true
    (Get-Content "$($f.Cfg)\room.json" -Raw | ConvertFrom-Json).obs.password | Should Be 'obspw123'
  }
  Remove-Item $f.Root -Recurse -Force -ErrorAction SilentlyContinue
}
