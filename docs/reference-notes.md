# Reference notes: how other tools handle Yamaha consoles and cues

Read from public pages (not from a console), to inform the DM3 driver and later features. Nothing here is confirmed on our own DM3 yet.

## ShowRevue (Mac app that records show cues) - docs.showrevue.com/consoles/yamaha
- **Listen-only.** It connects over RCP, TCP port **49280**, and logs scene recalls made on the desk as cues (scene number and name). It never writes to the console.
- Covers DM7, DM3, TF, CL, QL, Rivage PM. The connect reply it shows is `OK devinfo productname "DM7"`: asking the console to identify itself works and names the model.
- **Scene numbering:** DM7, TF and DM3 keep scenes in two banks, `scene_a` and `scene_b`, indexed from 0. CL, QL and Rivage report a plain number. It shows the operator number (+1), with a user-set offset for desks that disagree.
- The recall notification carries only the number. The scene **name** needs a separate read-only query.
- A probe that does not apply to a model comes back `ERROR ... InvalidArgument`; harmless, and scene recalls still arrive as the desk's own notifications.

## Cuez Automator - help.cuez.app (Yamaha SCP/RCP and the Automator)
- Host and port; it says the default is 49280 for SCP and 49281 for RCP. **ShowRevue says RCP is 49280**, so check which port our DM3 answers on.
- A **console model** setting (CL/QL, TF, DM3, DM7, Rivage) only changes the *scene recall* syntax. Fader commands are the same on every model.
- Actions: open / close a fader, set a level, **fade to a level over a time with an easing curve**, store a fader preset and fade to it, nudge up/down by a percentage, recall a scene.
- Details worth copying:
  - A fade starts from the fader's **live position on the desk**, not the last value the app sent, so a hand-moved fader ramps smoothly instead of jumping.
  - Level 0 means silence (-inf), the same as Close; an early version stopped at about -64 dB, which was still audible.
  - The scene list is read from the desk and refreshed about every 15 seconds while connected; DM3/TF/DM7 entries are labelled by bank ("A - 12 Intro").
  - Channels and scenes can be counted from 1 (a per-device switch), which avoids off-by-one mistakes.

## What we can use
**For the DM3 driver**
- Identify with `devinfo`, show the model in the app.
- Treat banks A and B as the scene list (our `snapshots`), refreshing it on a timer, with names from a read-only query. Show them as "A 12 name".
- Keep all channel numbers 1-based in the UI and shows; convert in the driver only.
- Silence means a real -inf, never a very low level.
- Be tolerant of `ERROR` replies to optional probes.
- Settle the port (49280 vs 49281) and the exact command strings on the real DM3 first, in dry run.

**Ideas for Cue Card itself (not started)**
- **Timed fades in cues** (`fade i.0 -20 over 3s`), starting from the live level. Cue Card has only instant writes today; music in/out and "bring the room up" would benefit on any console.
- **Record console events into the show history**: a scene change or a fader move on the desk during a show, with its time. ShowRevue shows how useful a timed log of what actually happened is for reviewing and rehearsing.
- **A small library of saved fader levels** ("store preset / fade to preset"), useful for walk-in and Q&A levels.
- **Showing the live console scene** on the operator page, read from the desk.
