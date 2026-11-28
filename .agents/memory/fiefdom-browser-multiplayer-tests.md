---
name: Fiefdom — multiplayer browser tests
description: Chromium process isolation for multiplayer gameplay regression checks.
---

Run each multiplayer game client in its own Chromium process, rather than as a
separate tab or browser context in one process. In headless runs, clients sharing
a process may not reliably advance both requestAnimationFrame-driven simulation
loops, making a valid snapshot relay look broken.

**Why:** The first construction-sync run left the opponent with only its initial
castle despite an open match connection. Running one browser process per player
made both simulation loops progress and the two-way construction check pass.

**How to apply:** For multiplayer browser tests that depend on real-time game
simulation or snapshots, launch separate Chromium processes and isolated profile
directories for each player. For combat or other long simulation intervals,
advance both games with `window.__game.stepSim(1)` in short chunks, yielding
between calls so WebSocket events and snapshots keep flowing.

When a combat fixture spawns both sides, the browser simulation can land hits
before the first post-spawn state read. Capture baseline health from the owner
at recruitment, then compare both clients after snapshots converge; do not
assume the first remote read is undamaged. Side numbers are client-local:
compare the owning player and translate each client's local side rather than
requiring the same numeric side on both screens.

**Why:** Under headless load, wall-clock time can advance much faster than the
game's RAF-driven simulation, leaving combat cooldowns only partly advanced
after a long wait.

The full construction-sync check can exceed a five-minute foreground shell
limit once its combat phases begin.

**Why:** Each combat iteration advances and reads both browser simulations; a
foreground timeout can terminate the process before its `finally` block removes
the temporary accounts and browser profiles.

**How to apply:** Run the full check as a background process when the shell's
foreground timeout is shorter than the expected combat run, and let the process
exit normally so its cleanup completes.
