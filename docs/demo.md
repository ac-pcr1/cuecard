# Public demo (branch `studioshare_launch`)

A demo copy that anyone can open and play with, with no real equipment. Deploy this branch with `DEMO=1` set.

What `DEMO=1` does:

- Starts the simulators inside the container (fake OBS, fake DLZ mixer with talking mics and a Zoom guest, fake Bolin camera, two fake Shure receivers) and points the app at them using `app/room.demo.json`. The mixer, camera and wireless writes are switched on, because they only reach the simulators.
- Gives **every visitor control**, with no PIN. A blue banner says DEMO.
- **Locks the settings and network tools**: saving mixer, camera or receiver addresses, the connection tester, backup restore, show import, OBS setup and projector tools, screen layouts, update checks and Quiet mode all answer "Not available in the demo". Visitors can run the show, mute, fade, move the camera, edit and save shows.
- Copies the demo room config over `/config/room.json` on every start, so a restart puts it back to the starting point.

Run it locally to try it: `docker build -t cuecard-demo . && docker run --rm -p 8080:8080 -e DEMO=1 cuecard-demo`.

Notes:

- Anything visitors save (shows, presenters, countdown look) lives in the container and is shared by everyone using it, until the next restart.
- This branch is only for the demo. Bring in new work from `main` with `git merge main` on this branch.
- Do not set `DEMO=1` in a real room: it removes control protection.
