#!/bin/sh
# First start: seed the mounted folders with defaults. Never overwrites anything.
[ -f /config/room.json ] || cp /defaults/room.json /config/room.json
[ -n "$(ls -A shows 2>/dev/null)" ] || cp -r shows.default/. shows/
[ -n "$(ls -A presenters 2>/dev/null)" ] || cp -r presenters.default/. presenters/

# DEMO=1: public demo. Start the simulators inside this container and point the app at them.
# The demo room config is copied over every start, so visitors can never leave it in a changed state.
if [ "$DEMO" = "1" ]; then
  cp /defaults/room.demo.json /config/room.json
  export DLZ_DRY_RUN=0 CAMERA_DRY_RUN=0 WIRELESS_DRY_RUN=0
  ( cd /sim
    node fake-obs.mjs >/dev/null 2>&1 &
    node fake-dlz.mjs --port 8089 --talkers 2 --zoom --quiet >/dev/null 2>&1 &
    node fake-bolin-http.mjs --port 8081 >/dev/null 2>&1 &
    node fake-shure.mjs --port 2202 >/dev/null 2>&1 &
    node fake-shure.mjs --port 2203 >/dev/null 2>&1 &
  )
  sleep 2
fi
exec "$@"
