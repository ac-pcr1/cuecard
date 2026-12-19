@echo off
rem Stops the home test rig: the room-control app, the fake DLZ and the fake OBS,
rem and any leftover copies of them holding ports 8080, 8089 or 4455.
rem It never stops real OBS or any other program; it lists them instead.
cd /d "%~dp0"
node ..\app\tools\ports.mjs --clean
echo.
pause
