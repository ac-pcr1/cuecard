# Windows setup (PowerShell)

One command per line. Run them in an ordinary PowerShell window, not as administrator.

## Which copy to run

| | Use it when | Note |
|---|---|---|
| From source (below) | You want the newest fixes | Needs Node and Git |
| `cuecard-<version>-windows.zip` from the Releases page | You want double-click and nothing to install | Only as new as the last release. It starts out pointed at the **simulators**: set the real addresses on the Setup page before trusting anything on screen |

## 1. Install once

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Close PowerShell, open it again, then check Node says 22 or newer:

```powershell
node -v
```

## 2. Get and build

```powershell
cd $env:USERPROFILE
git clone https://github.com/ac-pcr1/cuecard
cd cuecard\app
npm.cmd ci
npm.cmd run build
```

`npm.cmd` rather than `npm` avoids the "running scripts is disabled on this system" error.

## 3. Keep your room settings outside the repo

Otherwise saving on the Setup page edits a tracked file and the next `git pull` complains.

```powershell
mkdir $env:USERPROFILE\cuecard-config
copy $env:USERPROFILE\cuecard\config-example\room.example.json $env:USERPROFILE\cuecard-config\room.json
```

Do this once. Running the `copy` again overwrites your settings.

## 4. Start

```powershell
cd $env:USERPROFILE\cuecard\app
$env:ROOM_CONFIG = "$env:USERPROFILE\cuecard-config\room.json"
npm.cmd start
```

If OBS's WebSocket server has a password, set it before starting: `$env:OBS_PASSWORD = "..."`.

Open http://localhost:8080/. The first time, Windows Firewall asks about Node: allow **Private networks** only.

Everything that could move or mute real gear starts in **dry run** (logged, not sent). OBS is the exception: scene changes and output Start/Stop are real.

To stop, press Ctrl+C in that window.

## Update

```powershell
cd $env:USERPROFILE\cuecard
git pull
cd app
npm.cmd ci
npm.cmd run build
```

## Going live, one device at a time

Set the variable, then start Cue Card from the **same** window.

```powershell
$env:DLZ_DRY_RUN = "0"
$env:CAMERA_DRY_RUN = "0"
$env:WIRELESS_DRY_RUN = "0"
```

The setting stays in that window until you remove it or close it:

```powershell
Remove-Item Env:DLZ_DRY_RUN
```

## Control from a phone or tablet

```powershell
$env:CONTROL_PIN = "582913"
```

Pick your own number, six digits or more. Without a PIN other devices can only watch.

## When it will not start

| What you see | Do this |
|---|---|
| `Cue Card ... is already running` | Open the address it shows, or close the other copy's window |
| `port 8080 is already in use by ... (PID n)` | If you know the program, `Stop-Process -Id n`. Otherwise `$env:HTTP_PORT = "8090"` and start again |
| `port 8080 is not allowed` | Windows reserved it. Use another `HTTP_PORT` |
| `running scripts is disabled` | Type `npm.cmd` instead of `npm` |
| `Cannot find module ...dist...` | Run `npm.cmd run build` |
| `room config ...: using defaults` | The file has a typing mistake. The message says where |
| The page is not Cue Card | Try http://127.0.0.1:8080/. Another program may answer on `localhost` |
| Page opens on Setup | No mixer address yet. That is expected |

The log is in `app\state\app.log`, and at http://localhost:8080/api/log.
