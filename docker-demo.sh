#!/bin/sh
# Starts the simulators, then the app. If any of them stops, the container stops (and is restarted by the host).
cd /sim
node fake-dlz.mjs --talkers 2 --zoom >/dev/null 2>&1 &
node fake-obs.mjs >/dev/null 2>&1 &
node fake-bolin-http.mjs >/dev/null 2>&1 &
node fake-shure.mjs --port 2202 >/dev/null 2>&1 &
node fake-shure.mjs --port 2203 >/dev/null 2>&1 &
sleep 2
cd /app
export HTTP_PORT="${PORT:-8080}"
exec node dist/src/main.js
