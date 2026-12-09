# Weapons: fists, katana, shotgun (Dec 2026)

Code: `base/src/earth64/e64_weapons.c` / `.h` (engine segment), the weak stand-ins for the townspeople's hit functions
`e64_weapons_stub.c`, the models and textures `model/weapons_model.inc.c` (cut out of Studio 64's
`engine/src/studio/{katana,shotgun}/models.inc.c` by `base/tools/extract_weapons.py`), the katana's arm poses
`model/katana_poses.h` (Shoggoth World's `tools/shoggoth/katana_poses.py`, copied from Studio 64).
Tests: `tests/base/test_weapons.py` (in `run_all.sh`), the weapon box in `tests/base/test_hud.py`, the contact sheets
`tests/base/weapons_sheets.sh` (+ `weapons_sheet.py`), frame time `tests/base/ares_weapons_fps.py`, the gun
in ares `tests/base/ares_gun.py`.

## Where it comes from

The katana (Shoggoth World's Tokyo maid cafe) and the shotgun (Shoggoth World's New York hood, after Dorrieal's
"Shotgun Mario 64") as Studio 64 ported them into its engine (its `katana.c` / `shotgun.c`). One file here. Kept: the shotgun's five-pellet choked blast, bullet holes, smoke,
sparks, chips, the pump, recoil, the shotgun jump, aim mode with its camera and crosshair, the arm IK tables, the
gun slung on his back; the katana's three-cut combo, the running lunge, the dash slash (cuts land at the click),
the air spin, hit-stop, crescent trails, sparks, glints, speed streaks. Left out: Studio's / Shoggoth's fighters,
gangsters, Piantas, the duel, the blade in the floor, manga words, hearts, confetti, the chuckya / king special cases.
New: the 8-shell tube with the automatic reload, the weapon switch and its HUD box, the holster, the townspeople hits.

## Controls

| | |
|---|---|
| D-pad right / left | next / previous weapon: fists -> katana -> shotgun -> fists (not in a vehicle, not mid-cut) |
| fists | SM64's punches and kicks |
| katana B | cut; again during the cut: the next of three; running (> 22): the lunge; in the air: the spin (once a jump) |
| katana Z + B | the dash slash (stand, dash ~650 units, every cut lands at the click 10 frames later) |
| shotgun B | a blast (held: one every 26 frames); in the air: down, the shotgun jump (once a jump) |
| shotgun R | aim mode: over the shoulder, C buttons aim, a crosshair |

L and D-pad up stay the jet's (on foot). B at a car door or a parked jet's cockpit still gets in: the car's hook runs
before the weapons' and eats the press.

## How it hooks in

- `mario.c`: `e64_weapons_before_step` after `e64_car_before_mario_step` (switch, trigger, cut input);
  `ACT_E64_SLASH / AIR_SPIN / DASH` (0x179-0x17B, automatic group: 0x178 is `ACT_E64_DRIVE`) go to
  `e64_weapons_action` before the group switch; `e64_weapons_after_step` after the action loop (timers, poses,
  effects, the reload, the fists).
- `rendering_graph_node.c`: in `geo_process_animated_part`, after the rotation is read `e64_weapons_anim_part` poses
  the arms (and the torso twist), after the matrix `e64_weapons_part_drawn` hangs the gun on the torso (joint 2), the
  blade on the right fist (joint 11) and draws the world effects once a frame from Mario's root.
  The joint index is `(gCurrAnimAttribute - animInfo.curAnim->index) / 6 - 2`. Both are behind `gE64WeaponsDraw`
  (nothing to draw: no cost). `e64_geo_append` wraps the static `geo_append_display_list`.
- `camera.c`: `e64_weapons_camera` after `e64_car_camera` (aim mode). The test camera (`gE64DebugCam`) still wins.
- `hud.c`: `e64_weapons_hud` after `e64_car_hud`. `e64_world.c`: `e64_weapons_shift` (particles, decals, trails, the
  dash's path move with a seamless world's frame). `e64_car_level_init`: `e64_weapons_level_init` (effects cleared,
  the tube full; the selected weapon stays: the engine segment's bss is loaded once, at boot).

All four characters move on Mario's skeleton, so the same joints, poses and places work for Dario, Trump and Elon.

## The holster

`holster` is `E64W_IN_VEHICLE` for `ACT_E64_DRIVE`, the plane's `mstate != MS_NONE` or a riding-shell action
(nothing drawn, no box, no switching), `E64W_IN_WATER` for the submerged group / swimming / metal water (the gun slung
on his back, the katana hidden, the box dimmed). Back on foot the weapon comes out again (the draw: the pump racks,
or a swish).

## Hitting the townspeople (the contract with `e64_life.c`)

```c
s32 e64_life_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind);
s32 e64_life_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut);
/* kind: 1 katana, 2 shotgun, 3 punch (E64_HIT_* in e64_life.h) */
```

- Katana: one sphere per cut at the swing's middle frame (centre 0.45 x reach ahead at chest height, radius 0.62 x
  reach; reach 250-280); the spin: two all-round spheres (r 270, t 3 and 10); the dash: a sphere (r 170) on each of
  the dash's recorded positions at the click.
- Shotgun: one ray per pellet, `range` = that pellet's distance to the wall / floor / car it hits (the people's code
  does not raycast), width 22. A hit draws red drops at `hitOut` instead of a bullet hole.
- Fists: the people's code watches Mario's punch flags itself; the weapons only count blows and test the stand-ins.
- `e64_weapons_stub.c` has weak versions returning 0 (own file: a weak function in the caller's file can be inlined).
- The tests' stand-in townspeople: `gE64Weapons.target[4]` (upright cylinders); every hit call tests them too.

## The collision ray in a seamless world

The cell grid wraps (`(cell + gCellOffX/Z) & NUM_CELLS_INDEX`) and a surface may still owe a shift
(`e64_pend(surf)`): the ray's origin is moved by it for that surface, as `find_floor` moves its point. A blast's five
pellets share one walk (`w_raycast_n`): each ray's cells are gathered, sorted nearest first, every cell's lists walked
once for the rays still looking there, and the walk stops when every ray has met something nearer. Rays all going up
skip the floor lists, all going down the ceilings. A chip's floor is looked up once per impact, not per chip.

## The HUD box

A second row under the stars (`HB_WEAPON`), in the top row's language (Dec 2026: the earlier round glass disc
was too big, and the vector icons looked poor): the weapon's **painted icon** (painted art: a white glove's
fist, the katana, the pump gun; `base/tools/hud_icons/`: the pictures painted offline, `cut.py` keys the green, `build_icons.py`
imports), its ink 18 px tall (fist ~20 x 17, katana ~18 x 18, the 4.2 : 1 shotgun 30 x 7), the ink's right edge on
the stars' 17 px margin (`WH_RIGHT`), the row centred at y 45 (one counter row, 22 px, under the stars' 23: a 4-6 px
gap), with the star's drop shadow (a darkened copy offset 0.8 / 1.3, alpha 0x68). For the shotgun the shells left as a
counter in the coins' / stars' figures 3 px left of the icon: red at <= 2 or loading, blinking red / white while
loading (a fade left a dark blob behind the figure in GLideN64). A switch (9 frames): the old icon slides left and
fades (4 frames), then the new one is loaded and pops in from 1.35x, growing leftward (inside the margin). Aim mode adds
the crosshair (`HB_AIM`). The test box is the ink's (`hud_picture_tiles`' `ink`), not the see-through quads.

The icons: `build_icons.py` crops each picture to its ink, downscales it (Lanczos on premultiplied alpha) into 32 x 32
RGBA32 tiles (4 KB: one texture load), fist and katana 2 x 2 (63 x 63 texels), the shotgun 4 x 1 (125 x 32);
neighbouring tiles share a texel column / row and each is drawn from texel centre 0.5 to 31.5, so the filtered
picture has no seams; straight 8-bit alpha with the edge's colour bled into the transparent texels (no green or dark
fringe). The texels (`e64_chardata_hudicons.c`, 48 KB) are linked into a ROM-only segment `e64icons` (`sm64.ld.patch`;
the `e64_chardata_` name keeps the file out of the RAM segments, like the characters' data); only the current
weapon's 16 KB is in RAM (`sWhIconBuf`), DMA'd (~3 ms, once) when it is first drawn after a switch -- while no older
picture is on screen. Drawn live (~0.25 ms in mupen). Without the pictures `build_icons.py` writes `WH_ICON_ART 0`
and the old vector icons are drawn, recorded (`hud_rec_*`, 12 KB of buffers: drawn live they cost ~2 ms).

## Bug: the gun not in his hands (GLideN64, 2026-12-08)

While shooting, one weapon model did not show: the characters looked as if they carried nothing. Two
causes, both GLideN64 only (Glide64mk2 drew everything):
- the muzzle flash's list (appended to the translucent layer) multiplied and pushed a matrix and popped it: GLideN64
  drew it as a black bar across the screen and lost the gun. Every list the weapons append now **loads** a whole
  view-space matrix computed on the CPU (`G_MTX_LOAD | G_MTX_NOPUSH`, no push / multiply / pop): the gun, the pump,
  the flash, the decals.
- the shotgun's own lists set a 1-cycle combine whose second cycle is `COMBINED`: GLideN64 drew the gun solid black
  (a dark silhouette: nothing in his hands). `extract_weapons.py` writes `G_CC_SHADE` for both cycles.
Guards in `test_weapons.py`: every frame of ready / fire / pump / aim / aim + fire / reload / the shotgun jump for all
four characters, his right wrist (both wrists when two-handed: fire, aim) within 30 units of the gun's box as drawn
(`gE64Weapons.gunView` / `handView`, the box from the model's vertices), and no near-black run spanning 30% of a
shot (the bar spanned ~50%). In ares (`ares_gun.py`, the test map, a close side camera, `autoFire`): 8 samples of
the shotgun firing, the gun drawn in every one, the right wrist 1.8-2.6 from its box (the left 1.3-3.0 while firing),
no bar.

## The air spin's pose

It was the Shoggoth pose `KP_SPIN` over `MARIO_ANIM_TWIRL`: arms straight out like a T. A first redo over
`MARIO_ANIM_GROUND_POUND` (its tuck) was rejected: the knees came up in front of the face (Trump's and Elon's trousers
two dark blocks over it, Mario's legs above his head), a crumpled ball. Now `sKtSpinPose` over
`MARIO_ANIM_DOUBLE_JUMP_RISE` (upright, the knees bent a little under him; `KT_SPIN_ANIM`): the torso turned 35 deg
into the spin and leaning in 10, the sword arm out at shoulder height with the blade trailing the turn, the left fist
tucked at his chest, the face clear from the side and from behind (solved with Shoggoth's `katana_poses.py` IK on that
body, anim 0x50 frame 5; the parameters are in the comment). Picked from six bodies (ground pound, twirl, double jump
rise / fall, the fall, the triple jump's fly) x three arm placements, rendered with the pose poked into RAM.

The two small red discs under him in the spin shots (and in the old ones) are the test map's red coins
(`make_test_blob.py`, (2000, 60, 500) and (2400, 60, 500)), ~2.7k behind him on the spin camera's line of sight: their
projection lands on the dots. Not an effect.

## Gotchas

- **The engine segment's end must stay aligned.** The linker's `END_SEG` adds the segment's size to the ROM position
  as is; an odd size put the next segment (`entry`, the level scripts) at an odd ROM address: the PI DMA read garbage
  and the game crashed at boot in `level_script_execute` (PC = "Play"). `sm64.ld.patch` ends the engine segment with
  `. = ALIGN(0x10)`.
- **A hardlinked `out/base` shared with another checkout** mixes another branch's objects into the build (make sees
  newer `.o` files). Same symptom class: boot crashes. Clean build: `rm -rf out/base/sm64/build/us`.
- `tests/base/test_boot.py` (and any test whose checks never run) printed `RESULT PASS` on a crash at frame 1:
  `test_weapons.py` checks that its script ran to the end.
- The reload must not rack the pump at its end: that held the next shot (the shotgun jump failed right after a
  top-up).
- The debug camera (`gE64DebugCam`) takes a few frames to show in a shot; the gun's carry place is on his right
  (shoot the shotgun's shots from that side).
- `struct E64WeaponState` offsets are read by the tests: keep them (`autoFire` 0xF0: 1 + weapon, B by itself every
  4th frame, for ares).

## Numbers (Dec 2026)

- RAM: `e64_weapons.o` 39 KB code (`-Os`) + 23 KB rodata (models, 5 textures) + 26 KB bss (16 KB of it the current
  HUD icon) = 86 KB out of the main pool (the engine segment grows; the page cache shrinks by as much; it was 106 KB
  with the recorded vector HUD: pool 5,031,936 vs 5,117,952 without the weapons). The page cache this leaves and the
  generator's honest budget: page_cache.md.
- ares, Manhattan midtown, camera over Mario's shoulder down the street (the view itself is CPU-bound at ~21 fps):
  fists 20.2 fps, katana slashing 20.9, shotgun firing 21.4 (mean, sampled over ~8 s each: no drop). The weapons'
  logic: 0.06 ms idle, katana <= 0.8 ms, a blast frame 3.3 ms (5.2 before the shared cell walk), otherwise 0.2 ms;
  their drawing <= 0.6 ms.
