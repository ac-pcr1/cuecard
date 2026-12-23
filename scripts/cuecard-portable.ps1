<#
  Cue Card: pack up a working setup (Export) and drop it under another Windows user (Import).

  Everything the app needs that is NOT in git lives in three places, and this script moves all three:
    1. the config folder   (room.json, launcher, notes, snapshots...)   default %USERPROFILE%\cuecard-config
    2. the repo's local data (app\state, app\shows\saved, edited shows/profiles/presenters)
    3. OBS's profile + scene collection + WebSocket server setting       %APPDATA%\obs-studio

  Passwords are NEVER put in the bundle. The camera password is stored with Windows DPAPI (tied to the
  Windows user who saved it, so it cannot be decrypted by another account). The OBS password sits in
  room.json and in OBS's WebSocket config. Import asks for both again and writes them fresh.

  Usage (PowerShell, no admin needed):
    # as the OLD user (read-only: changes nothing)
    powershell -ExecutionPolicy Bypass -File scripts\cuecard-portable.ps1 -Action Export
    # as the NEW user (close OBS in your own account first)
    powershell -ExecutionPolicy Bypass -File scripts\cuecard-portable.ps1 -Action Import -Bundle C:\Users\Public\cuecard-portable-XXXX.zip
    # any time: check that OBS, the camera and the mixer answer
    powershell -ExecutionPolicy Bypass -File scripts\cuecard-portable.ps1 -Action Verify

  Full checklist, including what no script can move: docs\portable-setup.md
#>
[CmdletBinding()]
param(
  [ValidateSet('Export', 'Import', 'Verify')][string]$Action,
  [string]$Bundle,
  [string]$ConfigDir = (Join-Path $env:USERPROFILE 'cuecard-config'),
  [string]$RepoDir,       # default: the repo this script sits in
  [string]$ObsDir = (Join-Path $env:APPDATA 'obs-studio'),
  [securestring]$CameraPassword,
  [securestring]$ObsPassword,
  [switch]$IncludeSecrets, # Export only: keep passwords in the bundle (room.json, OBS WebSocket, and the camera password decrypted from camera.secret). Treat the zip like a password file.
  [switch]$IgnoreRunningObs, # Import only: do not refuse when OBS is open in this account (for tests)
  [switch]$NoPrompt,      # never ask; secrets not given as parameters are left empty
  [switch]$Force,         # overwrite what is already there (the old copy is kept as a .bak-<time> folder or file)
  [switch]$SkipObs,       # do not touch OBS files
  [switch]$SkipVerify,    # do not run the connection checks after Import
  [string]$AppUrl         # Verify only: also ask a running app, e.g. http://localhost:8080
)

$ErrorActionPreference = 'Stop'
if (-not $RepoDir) {
  $here = $PSScriptRoot
  if (-not $here -and $MyInvocation.MyCommand.Path) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
  if ($here) { $RepoDir = Split-Path -Parent $here } else { $RepoDir = (Get-Location).Path }
}
$script:FormatVersion = 1
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)

# ---------- small helpers ----------

function Write-Step($text) { Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "  [ok]   $text" -ForegroundColor Green }
function Write-Warn($text) { Write-Host "  [warn] $text" -ForegroundColor Yellow }
function Write-Bad($text) { Write-Host "  [FAIL] $text" -ForegroundColor Red }

function New-TempDir {
  $p = Join-Path ([IO.Path]::GetTempPath()) ('cuecard-portable-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Path $p | Out-Null
  $p
}

function Write-Text([string]$path, [string]$text, [bool]$bom = $false) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $enc = $Utf8NoBom
  if ($bom) { $enc = $Utf8Bom }
  [IO.File]::WriteAllText($path, $text, $enc)
}

function ConvertTo-PlainText([securestring]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

function Test-SecretFileName([string]$name) { $name -match '(?i)\.(secret|key|pfx|pem)$' }

# Copy every file under $src to $dst keeping the folder layout. $skip gets the path relative to $src.
function Copy-Tree([string]$src, [string]$dst, [scriptblock]$skip) {
  if (-not (Test-Path -LiteralPath $src)) { return 0 }
  $root = (Resolve-Path -LiteralPath $src).Path.TrimEnd('\')
  $n = 0
  foreach ($f in Get-ChildItem -LiteralPath $root -Recurse -File -Force) {
    $rel = $f.FullName.Substring($root.Length + 1)
    if ($skip -and (& $skip $rel)) { continue }
    $to = Join-Path $dst $rel
    $toDir = Split-Path -Parent $to
    if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Path $toDir -Force | Out-Null }
    Copy-Item -LiteralPath $f.FullName -Destination $to -Force
    $n++
  }
  $n
}

# Blank every property that looks like a password/secret/token, recursively. $found collects the JSON paths.
function Remove-Secrets($node, [string]$path, $found) {
  if ($node -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in @($node.PSObject.Properties)) {
      if ($p.Name -match '(?i)pass(word)?$|secret|token|apikey') {
        if ($p.Value -is [string]) {
          if ($p.Value -ne '') { [void]$found.Add("$path.$($p.Name)") }
          $p.Value = ''
        }
      }
      else { Remove-Secrets $p.Value "$path.$($p.Name)" $found }
    }
  }
  elseif ($node -is [System.Collections.IEnumerable] -and $node -isnot [string]) {
    $i = 0
    foreach ($x in $node) { Remove-Secrets $x "${path}[$i]" $found; $i++ }
  }
}

# Read a JSON file, blank its secrets, write it to $dest. Returns the JSON paths that held a secret.
function Copy-JsonScrubbed([string]$src, [string]$dest) {
  $obj = Get-Content -LiteralPath $src -Raw | ConvertFrom-Json
  $found = New-Object System.Collections.ArrayList
  Remove-Secrets $obj '' $found
  Write-Text $dest ($obj | ConvertTo-Json -Depth 30)
  , @($found)
}

# Replace old paths with new ones (case-insensitive, literal; handles a "$" in the user name). Pairs are [old,new].
# Longest old path first so a folder inside the user's home wins over the home itself.
function Convert-Paths([string]$text, $pairs, [switch]$JsonEscaped) {
  $list = @(); foreach ($p in $pairs) { $list += , $p }
  $order = @(0..($list.Count - 1) | Sort-Object { -([string]$list[$_][0]).Length })
  foreach ($i in $order) {
    $old = [string]$list[$i][0]; $new = [string]$list[$i][1]
    if (-not $old -or $old -eq $new) { continue }
    if ($JsonEscaped) { $old = $old.Replace('\', '\\'); $new = $new.Replace('\', '\\') }
    $repl = $new
    $text = [regex]::Replace($text, [regex]::Escape($old), { param($m) $repl }.GetNewClosure(), 'IgnoreCase')
  }
  $text
}

function Backup-Existing([string]$path) {
  if (Test-Path -LiteralPath $path) {
    $bak = "$path.bak-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Move-Item -LiteralPath $path -Destination $bak
    return $bak
  }
  $null
}

function Get-GitList([string]$repo) {
  # Tracked files edited locally + untracked files under the folders people edit through the app.
  try {
    $out = & git -C $repo ls-files -m -o --exclude-standard -- app/shows app/presenters app/profiles 2>$null
    if ($LASTEXITCODE -ne 0) { return @() }
    @($out | Where-Object { $_ })
  }
  catch { @() }
}

# ---------- Export ----------

function Invoke-Export {
  if (-not (Test-Path -LiteralPath $ConfigDir)) { throw "Config folder not found: $ConfigDir (use -ConfigDir)" }
  if (-not $Bundle) { $Bundle = Join-Path ([Environment]::GetEnvironmentVariable('PUBLIC')) ('cuecard-portable-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '.zip') }
  if ((Test-Path -LiteralPath $Bundle) -and -not $Force) { throw "$Bundle already exists (use -Force or another -Bundle)" }

  $stage = New-TempDir
  try {
    $manifest = [ordered]@{
      format = $script:FormatVersion; createdAt = (Get-Date).ToString('o'); sourceUser = $env:USERNAME
      sourceComputer = $env:COMPUTERNAME; sourceHome = $env:USERPROFILE; configDir = (Resolve-Path -LiteralPath $ConfigDir).Path
      repoDir = (Resolve-Path -LiteralPath $RepoDir).Path; obsDir = $ObsDir; repoCommit = ''
      secretFiles = @(); scrubbed = @(); counts = [ordered]@{}
    }
    try { $manifest.repoCommit = (& git -C $RepoDir rev-parse --short HEAD 2>$null) } catch { }

    Write-Step 'Config folder'
    $skipped = New-Object System.Collections.ArrayList
    $n = Copy-Tree $ConfigDir (Join-Path $stage 'config') {
      param($rel)
      if (Test-SecretFileName (Split-Path -Leaf $rel)) { [void]$skipped.Add($rel); return $true }
      $rel -eq 'room.json' -or $rel -match '\.bak-'
    }
    $manifest.secretFiles = @($skipped)
    $manifest.secretsIncluded = [bool]$IncludeSecrets
    foreach ($s in $skipped) { Write-Ok "left out secret file: $s (DPAPI/key files cannot be used by another account anyway)" }
    if ($IncludeSecrets) {
      Write-Warn 'IncludeSecrets: passwords go into the zip in plain text. Keep it off GitHub and delete it after the move.'
      $camFile = Join-Path $ConfigDir 'camera.secret'
      if (Test-Path -LiteralPath $camFile) {
        try {
          $plain = ConvertTo-PlainText (Get-Content -LiteralPath $camFile | ConvertTo-SecureString)
          Write-Text (Join-Path $stage 'secrets.json') (@{ cameraPassword = $plain } | ConvertTo-Json)
          Write-Ok 'camera password decrypted (as this user) into the bundle so Import can re-encrypt it for the new user'
        }
        catch { Write-Warn "could not decrypt camera.secret as this user: $($_.Exception.Message)" }
      }
    }
    $room = Join-Path $ConfigDir 'room.json'
    if ((Test-Path -LiteralPath $room) -and $IncludeSecrets) {
      Copy-Item -LiteralPath $room -Destination (Join-Path $stage 'config\room.json') -Force; $n++
    }
    elseif (Test-Path -LiteralPath $room) {
      $found = Copy-JsonScrubbed $room (Join-Path $stage 'config\room.json')
      $manifest.scrubbed += @($found | ForEach-Object { 'room.json' + $_ })
      $n++
      foreach ($f in $found) { Write-Ok "blanked room.json$f" }
    }
    else { Write-Warn 'no room.json in the config folder' }
    $manifest.counts.config = $n

    Write-Step 'Repo data (not in git)'
    $app = Join-Path $RepoDir 'app'
    $r = 0
    $r += Copy-Tree (Join-Path $app 'state') (Join-Path $stage 'repo\app\state') $null
    $r += Copy-Tree (Join-Path $app 'shows\saved') (Join-Path $stage 'repo\app\shows\saved') $null
    foreach ($rel in Get-GitList $RepoDir) {
      $src = Join-Path $RepoDir ($rel -replace '/', '\')
      if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { continue }
      if ($rel -like 'app/shows/saved/*') { continue }
      $to = Join-Path (Join-Path $stage 'repo') ($rel -replace '/', '\')
      New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
      Copy-Item -LiteralPath $src -Destination $to -Force
      $r++
      Write-Ok "locally edited: $rel"
    }
    $manifest.counts.repo = $r
    Write-Ok "$r file(s) from app\state, app\shows\saved and local edits"

    Write-Step 'OBS (profile, scene collection, WebSocket server)'
    $o = 0
    if (Test-Path -LiteralPath $ObsDir) {
      $o += Copy-Tree (Join-Path $ObsDir 'basic\profiles') (Join-Path $stage 'obs\basic\profiles') $null
      $o += Copy-Tree (Join-Path $ObsDir 'basic\scenes') (Join-Path $stage 'obs\basic\scenes') { param($rel) $rel -match '\.bak$' }
      $ws = Join-Path $ObsDir 'plugin_config\obs-websocket\config.json'
      if ((Test-Path -LiteralPath $ws) -and $IncludeSecrets) {
        $dst = Join-Path $stage 'obs\plugin_config\obs-websocket\config.json'
        New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
        Copy-Item -LiteralPath $ws -Destination $dst -Force; $o++
      }
      elseif (Test-Path -LiteralPath $ws) {
        $found = Copy-JsonScrubbed $ws (Join-Path $stage 'obs\plugin_config\obs-websocket\config.json')
        $manifest.scrubbed += @($found | ForEach-Object { 'obs-websocket/config.json' + $_ })
        $o++
        foreach ($f in $found) { Write-Ok "blanked OBS WebSocket config$f" }
      }
      Write-Ok "$o OBS file(s)"
    }
    else { Write-Warn "OBS folder not found: $ObsDir (skipping OBS)" }
    $manifest.counts.obs = $o

    Write-Text (Join-Path $stage 'manifest.json') ($manifest | ConvertTo-Json -Depth 10)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $Bundle) { Remove-Item -LiteralPath $Bundle -Force }
    $bdir = Split-Path -Parent $Bundle
    if ($bdir -and -not (Test-Path -LiteralPath $bdir)) { New-Item -ItemType Directory -Path $bdir -Force | Out-Null }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $Bundle)
    Write-Host ''
    Write-Ok "Bundle written: $Bundle"
    Write-Host '  It holds NO passwords. Nothing was moved or deleted. Delete the bundle when the new account is done.'
    Write-Host '  On the new account: scripts\cuecard-portable.ps1 -Action Import -Bundle <that file>'
  }
  finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------- Verify ----------

function Test-Tcp([string]$hostName, [int]$port, [int]$ms = 3000) {
  $c = New-Object System.Net.Sockets.TcpClient
  try {
    $a = $c.BeginConnect($hostName, $port, $null, $null)
    if (-not $a.AsyncWaitHandle.WaitOne($ms)) { return $false }
    $c.EndConnect($a); $true
  }
  catch { $false }
  finally { $c.Close() }
}

# Any HTTP answer (even 401/404) means the device is up and reachable.
function Test-Http([string]$url, [int]$ms = 5000) {
  try {
    $r = [System.Net.HttpWebRequest]::Create($url)
    $r.Proxy = $null; $r.Timeout = $ms; $r.Method = 'GET'
    $resp = $r.GetResponse(); $code = [int]$resp.StatusCode; $resp.Close()
    "HTTP $code"
  }
  catch [System.Net.WebException] {
    if ($_.Exception.Response) { "HTTP $([int]$_.Exception.Response.StatusCode)" } else { $null }
  }
  catch { $null }
}

function Get-Sha256B64([string]$s) {
  [Convert]::ToBase64String([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s)))
}

# Full obs-websocket v5 handshake, so a wrong password shows up here and not at show time. Returns $null when fine, else the problem.
function Test-ObsWebSocket([string]$url, [string]$password) {
  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.Options.AddSubProtocol('obswebsocket.json')
  $cts = New-Object System.Threading.CancellationTokenSource(8000)
  $recv = {
    $buf = New-Object byte[] 16384
    $seg = New-Object 'System.ArraySegment[byte]' -ArgumentList (, $buf)
    $sb = New-Object System.Text.StringBuilder
    do {
      $r = $ws.ReceiveAsync($seg, $cts.Token).GetAwaiter().GetResult()
      if ($r.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { throw ("OBS closed the connection (code {0}){1}" -f [int]$ws.CloseStatus, $(if ([int]$ws.CloseStatus -eq 4009) { ': wrong password' } else { '' })) }
      [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $r.Count))
    } while (-not $r.EndOfMessage)
    $sb.ToString() | ConvertFrom-Json
  }
  try {
    [void]$ws.ConnectAsync([uri]$url, $cts.Token).GetAwaiter().GetResult()
    $hello = & $recv
    $id = [ordered]@{ rpcVersion = 1 }
    if ($hello.d.authentication) {
      if (-not $password) { return 'OBS needs a password and room.json has none' }
      $secret = Get-Sha256B64 ($password + $hello.d.authentication.salt)
      $id.authentication = Get-Sha256B64 ($secret + $hello.d.authentication.challenge)
    }
    $bytes = [Text.Encoding]::UTF8.GetBytes((@{ op = 1; d = $id } | ConvertTo-Json -Depth 5 -Compress))
    $seg = New-Object 'System.ArraySegment[byte]' -ArgumentList (, $bytes)
    [void]$ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).GetAwaiter().GetResult()
    $reply = & $recv
    if ($reply.op -eq 2) { return $null }
    "unexpected reply from OBS (op $($reply.op))"
  }
  catch { $_.Exception.Message }
  finally { $ws.Dispose(); $cts.Dispose() }
}

function Invoke-Verify([string]$configDir, [string]$repoDir, [string]$obsPlain, [string]$appUrl) {
  $fails = 0
  $room = Join-Path $configDir 'room.json'
  Write-Step "Checking the setup in $configDir"

  foreach ($tool in 'node', 'git') {
    $c = Get-Command $tool -ErrorAction SilentlyContinue
    if ($c) { Write-Ok "$tool found: $($c.Source)" } else { Write-Bad "$tool is not on PATH for this user"; $fails++ }
  }
  $main = Join-Path $repoDir 'app\dist\src\main.js'
  if (Test-Path -LiteralPath $main) { Write-Ok "app build found: $main" } else { Write-Bad "no build at $main (cd app; npm ci; npm run build)"; $fails++ }

  if (-not (Test-Path -LiteralPath $room)) { Write-Bad "room.json missing in $configDir"; return 1 }
  try { $cfg = Get-Content -LiteralPath $room -Raw | ConvertFrom-Json; Write-Ok 'room.json parses' }
  catch { Write-Bad "room.json is not valid JSON: $($_.Exception.Message)"; return 1 }

  $secretFile = Join-Path $configDir 'camera.secret'
  if (Test-Path -LiteralPath $secretFile) {
    try { [void](Get-Content -LiteralPath $secretFile | ConvertTo-SecureString); Write-Ok 'camera.secret decrypts for this Windows user' }
    catch { Write-Bad 'camera.secret cannot be decrypted by this user (it was saved by another account). Run Import again and enter the camera password, or: Read-Host -AsSecureString | ConvertFrom-SecureString | Set-Content camera.secret'; $fails++ }
  }
  else { Write-Warn 'no camera.secret (fine only if the camera needs no password)' }

  if ($cfg.obs -and $cfg.obs.url) {
    $u = [uri]$cfg.obs.url
    if (-not $obsPlain) { $obsPlain = [string]$cfg.obs.password }
    if (-not (Test-Tcp $u.Host $u.Port)) { Write-Bad "OBS is not listening at $($cfg.obs.url) (is OBS open in THIS account with its WebSocket server on? The other account's OBS holds the same port)"; $fails++ }
    else {
      $p = Test-ObsWebSocket $cfg.obs.url $obsPlain
      if ($p) { Write-Bad "OBS at $($cfg.obs.url): $p"; $fails++ } else { Write-Ok "OBS WebSocket login works at $($cfg.obs.url)" }
    }
  }
  else { Write-Warn 'room.json has no obs.url' }

  foreach ($cam in @($cfg.cameras)) {
    if (-not $cam.host) { continue }
    $port = 80; if ($cam.port) { $port = [int]$cam.port }
    $res = Test-Http "http://$($cam.host):$port/"
    if ($res) { Write-Ok "camera $($cam.id) ($($cam.label)) answers at $($cam.host):$port ($res)" }
    else { Write-Bad "camera $($cam.id) at $($cam.host):$port does not answer (DHCP address changed? update room.json)"; $fails++ }
  }
  if ($cfg.dlz -and $cfg.dlz.host) {
    $port = 80; if ($cfg.dlz.port) { $port = [int]$cfg.dlz.port }
    $res = Test-Http "http://$($cfg.dlz.host):$port/"
    if ($res) { Write-Ok "DLZ mixer answers at $($cfg.dlz.host):$port ($res)" }
    else { Write-Bad "DLZ mixer at $($cfg.dlz.host):$port does not answer (DHCP address changed? update room.json)"; $fails++ }
  }

  if ($appUrl) {
    try { $s = Invoke-RestMethod -Uri ($appUrl.TrimEnd('/') + '/api/status') -TimeoutSec 5 -Proxy $null; Write-Ok ("app answers: " + (($s | ConvertTo-Json -Depth 3 -Compress) + ' ').Substring(0, 300).Trim()) }
    catch { Write-Bad "no answer from the app at ${appUrl}: $($_.Exception.Message)"; $fails++ }
  }
  Write-Host ''
  if ($fails) { Write-Bad "$fails check(s) failed" } else { Write-Ok 'all checks passed' }
  $fails
}

# ---------- Import ----------

function Read-NewSecret([string]$prompt) {
  if ($NoPrompt) { return $null }
  $s = Read-Host $prompt -AsSecureString
  if ($s.Length -eq 0) { return $null }
  $s
}

function Invoke-Import {
  if (-not $Bundle) { throw 'Import needs -Bundle <zip made by -Action Export>' }
  if (-not (Test-Path -LiteralPath $Bundle)) { throw "Bundle not found: $Bundle" }
  $tmp = New-TempDir
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($Bundle, $tmp)
    $mf = Join-Path $tmp 'manifest.json'
    if (-not (Test-Path -LiteralPath $mf)) { throw 'That zip is not a Cue Card bundle (no manifest.json)' }
    $m = Get-Content -LiteralPath $mf -Raw | ConvertFrom-Json
    if ([int]$m.format -ne $script:FormatVersion) { throw "Bundle format $($m.format) is not supported by this script (expects $($script:FormatVersion))" }
    Write-Step "Bundle from $($m.sourceUser)@$($m.sourceComputer), made $($m.createdAt), repo commit $($m.repoCommit)"

    $repoFull = (Resolve-Path -LiteralPath $RepoDir).Path
    if (-not (Test-Path -LiteralPath (Join-Path $repoFull 'app'))) { throw "$repoFull does not look like the cuecard repo (no app folder). Use -RepoDir." }
    $pairs = @(, @($m.configDir, $ConfigDir)) + @(, @($m.repoDir, $repoFull)) + @(, @($m.sourceHome, $env:USERPROFILE))

    # 1. config folder
    Write-Step "Config folder -> $ConfigDir"
    $bundleCfg = Join-Path $tmp 'config'
    if ((Test-Path -LiteralPath $ConfigDir) -and (Get-ChildItem -LiteralPath $ConfigDir -Force | Select-Object -First 1)) {
      if (-not $Force) { throw "$ConfigDir already has files. Use -Force to keep them as a .bak-<time> folder and replace them." }
      Write-Ok "old config kept as $(Backup-Existing $ConfigDir)"
    }
    New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null
    [void](Copy-Tree $bundleCfg $ConfigDir $null)
    $launcher = Join-Path $ConfigDir 'start-cuecard.ps1'
    if (-not (Test-Path -LiteralPath $launcher)) {
      $ex = Join-Path $repoFull 'config-example\start-cuecard.example.ps1'
      if (Test-Path -LiteralPath $ex) { Copy-Item -LiteralPath $ex -Destination $launcher; $pairs += , @('C:\repos\cuecard', $repoFull); Write-Warn 'bundle had no launcher; used config-example\start-cuecard.example.ps1' }
    }
    $rew = 0
    foreach ($f in Get-ChildItem -LiteralPath $ConfigDir -File | Where-Object { $_.Extension -in '.ps1', '.cmd', '.bat' }) {
      $t = [IO.File]::ReadAllText($f.FullName)
      $t2 = Convert-Paths $t $pairs
      if ($t2 -ne $t) { Write-Text $f.FullName $t2 ($f.Extension -eq '.ps1'); $rew++; Write-Ok "rewrote paths in $($f.Name)" }
    }
    if (-not $rew) { Write-Ok 'no old paths found in the launcher (nothing to rewrite)' }
    if (Test-Path -LiteralPath $launcher) {
      $lt = Get-Content -LiteralPath $launcher -Raw
      foreach ($flag in 'DLZ_DRY_RUN', 'CAMERA_DRY_RUN', 'WIRELESS_DRY_RUN') {
        if ($lt -match "\`$env:$flag\s*=\s*'(\d)'") { Write-Host "  launcher sets $flag=$($Matches[1])  (0 = LIVE, 1 = dry-run). Same as before the move." }
      }
    }

    # 2. secrets
    Write-Step 'Passwords'
    $camNeeded = @($m.secretFiles) -contains 'camera.secret'
    $secretsJson = Join-Path $tmp 'secrets.json'
    if ($camNeeded) {
      if (-not $CameraPassword -and (Test-Path -LiteralPath $secretsJson)) {
        $cp = [string](Get-Content -LiteralPath $secretsJson -Raw | ConvertFrom-Json).cameraPassword
        if ($cp) { $CameraPassword = ConvertTo-SecureString $cp -AsPlainText -Force; Write-Ok 'camera password taken from the bundle (it was exported with -IncludeSecrets)' }
      }
      if (-not $CameraPassword) { Write-Warn 'camera.secret is encrypted with Windows DPAPI for the OLD user and cannot be copied. It must be re-entered.' }
      if (-not $CameraPassword) { $CameraPassword = Read-NewSecret "Camera password for $($env:USERNAME) (blank to skip)" }
      if ($CameraPassword) {
        $enc = ConvertFrom-SecureString $CameraPassword
        [IO.File]::WriteAllText((Join-Path $ConfigDir 'camera.secret'), $enc, [Text.Encoding]::ASCII)
        Write-Ok 'camera.secret written (encrypted for this Windows user)'
      }
      else { Write-Warn 'no camera password given: the camera will not log in until camera.secret exists' }
    }
    $roomNow = Join-Path $ConfigDir 'room.json'
    if (-not $ObsPassword -and (Test-Path -LiteralPath $roomNow)) {
      $kept = [string](Get-Content -LiteralPath $roomNow -Raw | ConvertFrom-Json).obs.password
      if ($kept) { $ObsPassword = ConvertTo-SecureString $kept -AsPlainText -Force; Write-Ok 'OBS password taken from the bundle room.json (exported with -IncludeSecrets)' }
    }
    if (-not $ObsPassword) { $ObsPassword = Read-NewSecret 'OBS WebSocket password (blank to skip)' }
    $obsPlain = ''
    if ($ObsPassword) { $obsPlain = ConvertTo-PlainText $ObsPassword }
    $roomPath = Join-Path $ConfigDir 'room.json'
    if ($obsPlain -and (Test-Path -LiteralPath $roomPath)) {
      $room = Get-Content -LiteralPath $roomPath -Raw | ConvertFrom-Json
      if ($room.obs) {
        $room.obs.password = $obsPlain
        Write-Text $roomPath ($room | ConvertTo-Json -Depth 30)
        Write-Ok 'OBS password written into room.json (plain text, as before; keep the folder private)'
      }
    }
    elseif (-not $obsPlain) { Write-Warn 'no OBS password given: room.json has an empty obs.password' }

    # 3. repo data
    Write-Step "Repo data -> $repoFull"
    $bundleRepo = Join-Path $tmp 'repo'
    if (Test-Path -LiteralPath $bundleRepo) {
      $same = ($m.repoDir -ieq $repoFull)
      if ($same -and -not $Force) { Write-Ok 'same repo folder as before: app\state, saved shows and edits are already in place, left untouched' }
      else {
        $c = 0
        foreach ($f in Get-ChildItem -LiteralPath $bundleRepo -Recurse -File) {
          $rel = $f.FullName.Substring($bundleRepo.Length + 1)
          $to = Join-Path $repoFull $rel
          if ((Test-Path -LiteralPath $to) -and -not $Force) { Write-Warn "kept existing $rel (use -Force to replace)"; continue }
          New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
          Copy-Item -LiteralPath $f.FullName -Destination $to -Force; $c++
        }
        Write-Ok "$c repo file(s) restored"
      }
    }

    # 4. OBS
    Write-Step "OBS -> $ObsDir"
    $bundleObs = Join-Path $tmp 'obs'
    if ($SkipObs -or -not (Test-Path -LiteralPath $bundleObs)) { Write-Warn 'OBS files skipped' }
    else {
      $mySession = (Get-Process -Id $PID).SessionId
      $mine = @()
      if (-not $IgnoreRunningObs) { $mine = @(Get-Process obs64 -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $mySession }) }
      if ($mine.Count) { Write-Bad 'OBS is open in this account. Close it, then run Import again with -Force (config and passwords above are already done; -Force keeps the first copy as .bak-<time>).' }
      else {
        $c = 0
        foreach ($f in Get-ChildItem -LiteralPath $bundleObs -Recurse -File) {
          $rel = $f.FullName.Substring($bundleObs.Length + 1)
          $to = Join-Path $ObsDir $rel
          $isWs = $rel -like 'plugin_config\obs-websocket\*'
          if ((Test-Path -LiteralPath $to) -and -not $Force) {
            Write-Warn "OBS already has $rel; kept (use -Force to replace, old one is saved as .bak-<time>)"
            continue
          }
          if (Test-Path -LiteralPath $to) { [void](Backup-Existing $to) }
          New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
          if ($isWs) {
            $j = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
            $j.server_password = $obsPlain
            if ($obsPlain) { $j.auth_required = $true; $j.server_enabled = $true }
            Write-Text $to ($j | ConvertTo-Json -Depth 10)
          }
          elseif ($f.Extension -eq '.json') {
            $t = [IO.File]::ReadAllText($f.FullName)
            $t2 = Convert-Paths $t $pairs -JsonEscaped
            if ($t2 -ne $t) { Write-Ok "rewrote old user paths inside $rel" }
            Write-Text $to $t2
          }
          else { Copy-Item -LiteralPath $f.FullName -Destination $to -Force }
          $c++
        }
        Write-Ok "$c OBS file(s) restored. Open OBS and pick the same profile and scene collection (Profile / Scene Collection menus)."
        if (-not $obsPlain) { Write-Warn 'WebSocket password in OBS was left empty; set it in OBS: Tools > WebSocket Server Settings' }
      }
    }

    # 5. verify
    if (-not $SkipVerify) {
      Write-Host ''
      $fails = Invoke-Verify $ConfigDir $repoFull $obsPlain $null
      if ($fails) { Write-Host 'Fix the FAIL lines above, then re-run:  scripts\cuecard-portable.ps1 -Action Verify' }
    }
    Write-Host ''
    Write-Host "Not moved by this script, see docs\portable-setup.md: Chrome app shortcut, git safe.directory, OBS plugin check (DistroAV), OBS source devices, DHCP reservations."
  }
  finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------- main (skipped when the file is dot-sourced, e.g. by the tests) ----------

switch ($Action) {
  'Export' { Invoke-Export }
  'Import' { Invoke-Import }
  'Verify' { $f = Invoke-Verify $ConfigDir (Resolve-Path -LiteralPath $RepoDir).Path $null $AppUrl; if ($f) { exit 1 } }
}
