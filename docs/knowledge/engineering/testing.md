# Testing notes (world suite, emulator tests)

**The base tests' edit loop:** run_all.sh's tests (and the temple tests) can run side by side, headless where no
pixels are read, every test from a fresh EEPROM, with the generated levels cached (tests/base/gencache.py).

Booting: every harness boots with no input (the logo, then the map with file A): see boot-and-logo.md.

## ares_prof.py (tests/world)

- ares v148 sometimes **exits (code 1)** in the middle of a run; the GDB client then sees `ConnectionResetError`
  or `BrokenPipeError` (longyearbyen, hallstatt in the Nov 2026 suite). ares_prof now treats any GDB error as
  "ares lost": it restarts ares, boots into the level again and measures that view again (E64_ARES_RESTARTS, 3);
  `restarts` is in ares_prof.json. A port another suite holds is skipped (probed free first).
- Determinism: the test camera's fov is fixed at 45 (an idle Mario falls asleep and SM64 zooms to 30), Mario is not
  forced into an action (writing ACT_FREEFALL left the game logic at 70-85 ms a frame in some views), the settle waits 90 game frames and for the camera to stand still where it was put
  (`camAt` in the result). Per view it also records hidden (PVS), culled, resident pages and doomed pages.
- cam_cost.mjs follows called display lists and simulates G_CULLDL box tests from each camera (`--no-culldl`:
  count every block).

## play_test.py

- Border runs park the power star 30000 units down while Mario runs at the edge (a star on a roof by the edge was
  collected there: star dance = "died: cutscene 0x1302" in Singapore, Bergen, Rio) and put it back after.
- A death that only plays out during the next run used to be blamed on that run (Shanghai i=101
  `cutscene 0x192a` = ACT_FALLING_DEATH_EXIT at frame 0). A run that ends far below its spot now counts as a fall
  for itself. The Shanghai fall was real: the base's border clamp stepped Mario inwards under a steep river bank
  (ny 0.35) and he fell through; the clamp now puts him back onto the floor (base e64_level.c).
- probes.mjs: ground probes and kick spots keep 450 units away from parked cars (Iowa: Mario stood on a car's bonnet,
  70 above the expected ground); kick spots need level ground (+-40, ny >= 0.9) around them and on the run-up
  (Shanghai/Cairo spots on ramps beside towers gave 0/6 kicks that tested nothing).
- Hamburg walls_ok 5/6 was real: a building's roof triangle crossing the level border lost its whole collision
  (level.js dropped any collision triangle reaching past the border), so Mario could fall through the visible roof
  into the walled-in building and press through its wall from inside. Floors are now cut at the border instead.
- The suite runs play_test.py in parts (`--part main`, `--part border --runs s/S`, then `--merge`), headless
  (null video plugin) with each border run loaded from the state saved after the boot. A whole run without
  `--part` is the old one (its result.json is byte-identical to the old script's). See suite-speed.md for why the
  shard split is fixed (mupen's state load and the CP0 Count).

## world.py and --lean

A `--lean` run deletes each place's ROM; the next run must regenerate it, and a new `gen` used to drop the shots /
play / fps results even when nothing changed (so `--steps gen,play` silently lost the shots). gen now records the
ROM's sha1 and keeps the later results when the regenerated ROM is identical (the generator is deterministic).
Never `pkill -f` on a pattern like `ares_prof.py out/world`: other suites running at the same time use the same relative paths.

## Border falls in Chicago / Shanghai (2026-11-29): the relief "fit" stretched the terrain

prep.js scaled the terrain to fit 26000 units with the tallest building: `vscale = (26000 - min(tallest, 8000)) / relief`.
With 300 m towers on 2.2 m of relief that is a factor of x82 (Chicago; Shanghai x4.2, Hong Kong x3.5): fake hills,
steep roof-and-ground slivers by towers at the border, and Mario fell through to the death plane (border 192/193,
127/129). The fit now only ever compresses. Both pass all border runs after the fix; generation got faster too
(less terrain). The "busy" border spots that failed started on roofs at y 8900-16500 next to towers.

## Wall kicks 5/6 (Cape Town, Bergen, Rocinha, Buenos Aires) and Longyearbyen 2/6

Probe timing, not the levels: the kick test pressed A for one VI (`f == 14`), but SM64 reads the pad once a game
frame (every second VI), so the jump was lost or not depending on the frame phase -- rise ~100 units = the run-up
slope, no jump. Which places failed moved with the CPU time per frame (5/6 here, 1/6 there). A is now held for two VIs:
6/6 everywhere. Rule: every scripted press in play_test.py lasts >= 2 VIs (the border runs already used 30,31 / 60,61).

That was not the whole story: the next full run still had kicks 2/6 (Longyearbyen), 4/6 (Sydney, Hong Kong) and 5/6
in four places. Traced frame by frame (a copy of wall_trace.py that does the kick), three more probe causes:
- **A still held at contact.** With a short run-up Mario meets the wall on the VI after the take-off press, so the
  "press A on contact" was no new press. SM64 also leaves ACT_AIR_HIT_WALL after a frame or two for ACT_SOFT_BONK,
  where `check_wall_kick` still takes a fresh A for 5 frames (`wallKickTimer`, needs prevAction == AIR_HIT_WALL).
  The probe now lets go for 2 VIs when A was held, and presses during AIR_HIT_WALL *or* the soft bonk after it.
- **Posts.** Longyearbyen's candidate "walls" were 24 x 24 unit posts 8 m tall; Mario glances along their side (as in
  vanilla). Kick walls must be >= 120 units wide (a triangle's extent; tall facades are split into strips but the
  strip triangles of real walls are wider than that).
- **Something in the run-up.** Amsterdam: Mario stopped 106 in front of the facade (planter / bike collision) and
  jumped in place. The corridor from spot to wall (+-70 wide, up to 250 above the ground) must hold no other
  collision vertex.


## The first view (bug A-003, 2026-12-08): spawn_view.mjs

After the select screen SM64's camera starts behind Mario along his facing and settles ~700 units back, ~230 over
his feet (measured on Little St. James). Trees, bushes, props and dressing have no collision, so a camera that
starts inside a flowering bush stays there: a screen of leaves. `web/js/n64/spawnview.js` tests that corridor
(Mario's body to the camera's resting point, plus the near part of the view's wedge, CAMERA = back 820, eye 140,
up 240, radii 80 -> 150) against the level's own drawn triangles of every chunk kind that stands up from the ground
(buildings, trees, props, signs, landmarks, dressing; beside the line of sight facades and landmarks are the view,
not in its way) and the parked cars (cylinders r 250, h 170). `pickSpawn` (level.js) first turns the yaw (up to
180 degrees, preferring the clear yaw that looks furthest along open ground: not at a wall), then spirals out to the
nearest clear spot (okSpot: inside the map, not in a building, not in a lake). Planes are kept 750 off the corridor.
The generator logs `spawn view: blocked by ... -> clear after a move of N and a turn of D`.

`tests/world/spawn_view.mjs ROM` checks a written ROM independently (the blob's header spawn / yaw, its chunks run
through dlsim.js, the car objects): one JSON line, exit 1 when blocked. `world.py` runs it for every place
(`st.spawnView`; the report marks the build **FAIL (spawn view)**). Before the fix 5 of 9 suite ROMs were blocked
(hallstatt, nyc_brooklyn_bridge, paris_opera, tokyo_shinjuku, tokyo_skytree) and Little St. James.

## Fights: can a player win them? (Dec 9 2026)

A test that heals Mario every frame (test_temple's duel) proves a fight runs, not that it can be won. The party's
duel has `tests/base/test_party_duel.py` (full tier): an average player with a 10-frame reaction, a button-masher and
a wary runner play it through from the temple door with no test bits; the average player must win with more than half
his power, the masher must win, the host must leap at the runner and miss. Use the same pattern for any boss (temple.md "The duel's tuning").

## Emulator compatibility

The play ROMs in GLideN64 / Glide64mk2 / Rice / CountPerOp 1 / ares, side by side: see emulator-compat.md.

## Sound is not tested by the suite (Dec 9 2026)

`e64 smoke` / `e64 full` run headless with E64_FAST, which skips the audio lists: a green suite says nothing about
music or sound effects (a silent party entry and silent sword strikes once passed it). Judge sound with recorded
runs: `tests/n64/emu/temple_music.py --record --areas ... --secs N` mixes the real audio through the dumpaudio
plugin (RMS / peak per area, notes per sequence). Every area and every action needs such a check, and gameplay
needs a normal play-through in a player's setup (mupen64plus Glide64mk2, HLE RSP, CountPerOp=1), not only test
bits and shortcuts.
Exceptions that do record real audio (full tier): test_temple_sfx.py (the party duel) and test_ped_sfx.py (the
pedestrian kills on a city map, sound.md "Pedestrian hits on the map"): each runs its recording twice side by side,
with and without the music.
