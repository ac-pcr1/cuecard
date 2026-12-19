@echo off
rem Starts the room-control app pointed at the fake DLZ on this PC.
rem Writes are on (DLZ_DRY_RUN=0) because the only thing they can reach is the fake mixer.
cd /d "%~dp0..\app"
set "DLZ_HOST=127.0.0.1"
set "DLZ_PORT=8089"
set "DLZ_DRY_RUN=0"
npm start
