@echo off
rem Home test rig: fake DLZ + fake OBS + the app, then opens the operator page.
rem   start-home.cmd           use the fake OBS
rem   start-home.cmd realobs   use real OBS on this PC instead (start OBS first)
rem   stop-home.cmd            stops everything this started
cd /d "%~dp0"
if not exist node_modules call npm install
if not exist "..\app\node_modules" (pushd ..\app & call npm install & popd)
pushd ..\app & call npm run build & popd
rem Stop leftovers from an earlier run (only this app and the sim) so the ports are free.
node ..\app\tools\ports.mjs --clean --quiet
start "Fake DLZ" cmd /k node fake-dlz.mjs --talkers 2 --zoom --dead 3 --hot 2
start "Fake Bolin" cmd /k node fake-bolin-http.mjs
start "Fake Shure 1" cmd /k node fake-shure.mjs --port 2202
start "Fake Shure 2" cmd /k node fake-shure.mjs --port 2203
if /i not "%~1"=="realobs" start "Fake OBS" cmd /k node fake-obs.mjs
timeout /t 2 /nobreak >nul
start "Room control app" cmd /k "%~dp0app-against-sim.cmd"
timeout /t 4 /nobreak >nul
start "" http://localhost:8080/
