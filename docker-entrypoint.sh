#!/bin/sh
# First start: seed the mounted folders with defaults. Never overwrites anything.
[ -f /config/room.json ] || cp /defaults/room.json /config/room.json
[ -n "$(ls -A shows 2>/dev/null)" ] || cp -r shows.default/. shows/
[ -n "$(ls -A presenters 2>/dev/null)" ] || cp -r presenters.default/. presenters/

# DEMO=1: public demo. The app starts the simulators itself (see startDemoSims in main.ts).
# The demo room config is copied over every start, so visitors can never leave it in a changed state.
[ "$DEMO" = "1" ] && cp /defaults/room.demo.json /config/room.json
exec "$@"
