#!/bin/sh
# First start: seed the mounted folders with defaults. Never overwrites anything.
[ -f /config/room.json ] || cp /defaults/room.json /config/room.json
[ -n "$(ls -A shows 2>/dev/null)" ] || cp -r shows.default/. shows/
[ -n "$(ls -A presenters 2>/dev/null)" ] || cp -r presenters.default/. presenters/
exec "$@"
