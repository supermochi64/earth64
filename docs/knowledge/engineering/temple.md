# The temple easter egg: under the Little St. James temple

A map whose rectangle holds the `lsj_temple` landmark gets a door in the temple's north face. Outside it is a
bronze-and-lapis double door whose leaves slide apart into the wall as Mario comes up ("The island door" below). He
walks through it into the dark and the temple level runs: inside, the lodge's real leaves swing open on daylight, Mario walks in, and they shut behind him. It is a chain of
five areas, entered by warps the way the Shoggoth hack's sub-areas are:

1. **The lodge.** A masonic lodge room. Push the altar east (SM64's push-block feel), then drop into the hole
   under it.
2. **The party.** A neon nightclub in full swing: its house track plays from the moment Mario drops in. Six
   masked guests kiss in couples, their host (horse head, gold, cape) on the stage. They see Mario; the music stops
   dead on the host's line; they draw sabres in silence. Mario pulls the blade from the dance floor (B): the fight's
   music hits, the lights go wild. A sword duel against the couples, then the host (a boss bar). Only
   then the floor cracks; ground-pound the cracked panel and fall through ("The party fight" below).
3. **The surveillance wing.** A green clinical corridor with beds, CCTV monitor walls, VHS shelves and cabinets.
   - Suited agents and masked cult guards attack, every attack telegraphed. Mario's punches, kicks, stomps and
     ground pounds beat them; the weapons can too.
   - Then smash the hollow bookcase at the corridor's end.
4. **The stair.** A long, dark, dripping, rumbling flight down to a red arch.
5. **Moloch's pit.** A ritual cavern. The bronze idol on its throne wakes up (a cinematic), and the boss fight
   starts.
   - Life bar; three phases:
     - I: slams with shockwave rings, fire-breath sweeps;
     - II: adds summoned fire columns, a second ring, faster tells;
     - III: adds charges, a third ring, double sweeps, fire rain at Mario and the final music.
   - The pit gets darker each phase and the floor sigil glows hotter (see "The fight's escalation" below).
   - The furnace belly is the weak point, open only while it kneels after a slam or after a charge into the wall.
   - Collapse cinematic, then THE SECRET VIDEO TAPES rise, collected like a star (course 2, star 1), and Mario is
     back on the island in front of the door.

Research and content limits: `docs/knowledge/landmarks/lsj_temple_easter_egg.md`.
- No real people are depicted, nobody is shown as a victim, and nothing Israeli- or Jewish-identified appears.
- No blood, no restraints, no corpses; the gore is skeletons, bone piles, red pools and a demon.
- It is a cartoon-action easter egg.

## Code

| What | Where |
|---|---|
| Resident part (main segment, in its 0x1000 alignment padding: see RAM below) | `base/src/earth64/e64_temple.c` / `.h` + `e64_temple_bhv.c` (`bhvE64TempleDoor`, outside the behaviour segment): the island door's state (`gE64Door`), its segment's load, its leaves' geo and the calls into its segment, the temple level's entry script (unpacks the overlay), the hooks the game calls, the weapons' hit API, `gE64Temple` (the state the tests read; keep its offsets) |
| The overlay "e64temple" | `base/src/earth64/e64t_*.c`, linked at `0x80600000` (sm64.ld.patch: the last segment, after `assets`, its .bss inside the image) |
| ... rooms, geo layouts, the level script | `e64t_rooms.c` (5 areas in LEVEL_WF's slot, course 2) |
| ... behavior scripts | `e64t_bhv.c` (behavior_data.c's macros: `e64t_bhvmacros.h`) |
| ... manager, hooks, cinematics, HUD, hit registry | `e64t_main.c` |
| ... jointed actors | `e64t_rig.c`: poses written into GEO rotation nodes |
| ... altar, panel, lights, CCTV, bookcase, torches, drips, braziers, tapes | `e64t_props.c` |
| ... agents and cult guards | `e64t_foes.c` |
| ... Moloch | `e64t_boss.c` |
| ... the pit's skeletons and flesh, the fights' blood | `e64t_gore.c` (models `base/tools/temple/gore.mjs`) |
| ... the subtitles' and boss plate's fonts | `e64t_font.c` (`tools/hud_fonts/build_hud_fonts.py temple`: Arimo Regular, Fredoka Bold) |
| The island door | segment "e64door" (sm64.ld.patch, linked at 0x0C000000, 9072 bytes of ROM): `e64door_code.c` (its logic: position-independent code, `e64_door.h`) + `e64door_data.c` (the leaves: `base/tools/temple/door.mjs` -> `temple/t_door.inc.c`). Loaded into the pool's left side only by a map with the door (`e64_temple_door_prepare`) |
| The lodge's door leaves | the overlay: `buildLeaf` (`props.mjs`) -> `t_leaf`, `bhvE64tLeaf` (solid, swings with `gE64Temple.doorOpen`), two objects in the lodge's west wall; the entrance cinematic is `t_lodge_update` (`e64t_props.c`) |
| Models | `base/tools/temple/*.mjs` -> `node base/tools/temple/build.mjs [--preview] [--only a,b]` -> `base/src/earth64/temple/t_*.inc.c` + `t_layout.h` (the anchors as `#define`s); previews in `out/temple/preview_*.png` |
| The overlay's packing | `base/tools/pack_overlay.mjs` (run by `base/build.sh` on its ROM copy): MIO0 behind a 16-byte header `"E64T", packed, raw, 0`; `e64_temple_load` takes it packed or raw |
| Generator | `tools/landmarks/models/lsj_temple.mjs`: near LOD has the arched doorway with a 3 m vestibule, a notch in the collision and spots `door` / `door_out`; `web/js/n64/level.js` turns them into blob object type 8 (`E64_OBJ_TEMPLE_DOOR`): x y z = the threshold's middle on the facade, yaw = the way it faces, param = units per metre |

Patched decomp files:
- `levels/wf/script.c`: `JUMP(e64_temple_entry)`.
- `camera.c`: the temple's camera hook; WF's area-specific camera code is off.
- `hud.c`: the temple's HUD after the vanilla one.
- `mario.c`: `e64_temple_before_mario_step`.
- `level_update.c`:
  - a death in the temple reloads the level (node 0x0B);
  - EXIT COURSE goes to the door;
  - no act select.
- `ingame_menu.c`: the pause menu shows only CONTINUE / EXIT / CAMERA.

## Numbers

- Overlay: 1253872 bytes raw, ~449120 packed (2026-12-09, after master's island door merged in and the Moloch model
  v2: 3572 triangles / 3194 vertices instead of 3414 / 3622, about the same packed size), ROM 0x9851F0..0x9F2C50;
  the base ROM is 10431824 bytes, 53936 below BLOB_ROM 0xA00000. (The escalation and intro alone: 1260112 raw,
  449191 packed, +7.5 KB over the lair's 441646, base 10422512 bytes before the door.)
- Frame rates in the pit (ares, `ares_temple_fps.py`, 2026-12-09, host load ~50): model v2 fight 28.7-30.0,
  after a death 29.0-30.0, phase III 27.8-28.6; master with model v1: fight 28.8-30.2, phase III 27.4-29.0. The
  first try of v2 at 3948 triangles read 27.1-28.0 in phase III: the boss's triangles count, keep it near 3500.
  (Before: 1249136 / 441646, ROM ..0x9EEB2E, 10414896 bytes -- the lair with impostor far models, the blood, the
  subtitle font, with punches and the minimap merged; the temple's share about +43 KB over master.) It loads into the pool's top 2 MB
  only while the temple runs; the resident base is unchanged (`ramBudget` 3769568 identical to master).
- The island door (2026-12-09): segment "e64door" 9072 bytes of ROM (code 0xD64 = 3428, the one leaf's lists,
  vertices and two CI4 textures 5.6 KB: the right leaf is the left one through a mirror matrix); the base ROM's end
  moved from 0x9EEB2E to 0x9F0E91 (+9059 bytes). It costs the pool those 9 KB only on a map with the door; resident
  it costs nothing: `ramBudget` 3769568 = master, `_mainSegmentNoloadEnd` +16 bytes (gE64Door) inside the padding.
  The leaves: 72 triangles each (144 drawn).
- The party's duel (2026-12-09): overlay 1386032 bytes raw, 493374 packed, ROM 0x9862F0..0x9FEA3E: 5570 bytes
  below BLOB_ROM, the base ROM +56126 bytes over master 4f90a7e (the fighters' one model ~95 KB raw, the duel's
  code, the sabre, the cracked panel, SEQ_E64_PARTY_FIGHT 4404 bytes). `ramBudget` 3769568 = master's.
- Unpacking takes about 0.5 s inside the warp's fade (`gE64Temple.loadTicks`).
- RAM:
  - The overlay owns the pool's top 2 MB (0x80600000..) only while the temple runs. `CLEAR_LEVEL` frees it, so a
    map's budget does not change.
  - Outside the temple it costs nothing (measured 2026-12-08, against master on the same LSJ scene):
    - `ramBudget` 3870688 and `_framebuffersSegmentNoloadEnd` 0x8034D800: both identical to master.
    - The behaviour segment is master's size (0x5764): the door's behaviour is in the main segment.
    - The live pool on the island: `poolFreeBefore` 4287888 on both. The page cache is 208 bytes *bigger* than
      master's (2029104 vs 2028896).
    - The resident code and data (2416 bytes: text 0x83C, data 4, rodata 0x50, bss 0xE0) sit in the main
      segment's padding before the engine segment's 0x1000-aligned start. Main ends at 0x8023ACA8, the engine starts
      at 0x8023B000: about 850 bytes are left. Past that, the engine moves up a page, the framebuffers move up
      4096 bytes and every map loses 4 KB of pool. Check `ramBudget` in `base/build.sh`'s output after any change
      to `e64_temple.c`.
    - Before this, the temple cost 4096 bytes of pool on every map (it sat in the engine segment and pushed the
      framebuffers a page up), plus 42416 bytes (the "e64door" leaves segment) on maps with the door.
- Rooms (triangles):

  | Room | Triangles |
  |---|---|
  | Lodge | 5552 |
  | Party | 5868 |
  | Wing | 5480 |
  | Stair | 2936 |
  | Pit | 4406 |

- Props and actors (triangles): Moloch 3572 (v2, `moloch.mjs`; vertex-painted bronze, no texture, drawn at 1.35x), agent 666,
  guard 748, bookcase 1218, lodge door leaves 2 x 76, tapes 56 (four VHS cassettes, 5.5x life size).
- The door: an arched double door 3.6 m wide and 6.8 m high on a 0.45 m landing (three steps), framed by gold
  archivolt bands, a keystone and fluted pilasters (`lsj_temple.mjs`, `DOOR_HALF_W` 1.8). Its leaves are the
  "e64door" model 0.3 m inside the arch (below); behind them the vestibule runs 3 m to a black end quad and on
  2.5 m (`DEEP`) past it, floor and collision notch included, so Mario can walk into the dark and vanish.
- Frame rates (ares, 2026-12-09, `out/temple/ares_fcard/fps.json`, commit 3143fb9; the RDP's fill time is not
  modelled). The pit's fight is sampled fight / dressing hidden (bit 12) / fight again:

  | View | fps |
  |---|---|
  | Outside, at the door (the island map) | 20.2 |
  | Lodge (3 views) | 29.9-30.1 |
  | Party (3 views) | 29.9-30.1 |
  | Wing (3 views) | 24.8-29.8 (its foes walk about: 23-30 between identical runs) |
  | Stair (3 views) | 29.9-30.0 |
  | Pit (3 views) | 30.0-30.1 |
  | Pit, the fight / bare / again (3 + 3 + 3) | 29.3-30.0 / 28.8-29.6 / 29.1-29.6 |

  The fight before the impostors, after the music merge: 26.4-28.4; the same ROM without the lair's objects
  29.0-30.0; master 29.8-30.0.
  mupen's playthrough (`test_temple.py`) holds 30 in every room and the fight. Rerun:
  `tests/n64/emu/ares_temple_fps.py out/roms/lsj.z64 out/temple/ares/fps.json`.

## The hit API (for the weapons branch)

```c
enum { E64_HIT_KATANA = 1, E64_HIT_SHOTGUN = 2, E64_HIT_PUNCH = 3 };
s32 e64_temple_hit_sphere(f32 x, f32 y, f32 z, f32 r, s16 dirYaw, s32 kind);
s32 e64_temple_hit_ray(f32 ox, f32 oy, f32 oz, f32 dx, f32 dy, f32 dz, f32 range, f32 width, s32 kind, f32 *hitOut);
```

- These mirror `e64_life_hit_sphere` / `e64_life_hit_ray` (the kinds come from `e64_life.h`, which `e64_temple.h`
  includes). Call both: outside the temple the temple's functions return 0.
- Return value: the number of temple targets hit. `hitOut` receives the hit POINT (x, y, z), like `e64_life`.
- `s32 e64_temple_owns(struct Object *obj)`: a registered temple target. `e64_weapons.c` leaves SM64's own hit
  reactions (`w_react_kind`) off these, so a cut is not counted twice.
- The targets register every frame (`t_hit_register` in their loops): the area manager's init clears the registry
  and the objects' init order is not fixed, so a once-only registration in init can be wiped.
- Damage (fair tuning):
  - foes (2 / 3 hp): katana 2, shotgun 1 per blast (a hit foe flinches for 6 frames, so the other pellets of the
    same blast don't add up), punches 1, a ground pound 2;
  - Moloch (15 hp; phase II at 10, III at 5): katana 2, shotgun 1, a punch / kick 2, a ground pound or dive 3. Only while the furnace is
    open (`gE64Temple.staggered`). Outside the window a weapon hit clangs (a sound and sparks, every 6+ frames).
  - So the katana is the strong close-range weapon, the shotgun the safe one from 4 m, and fists still work.
- Hit feedback: foes blink 12 frames (`TPose.flash`, render flag every other frame), sparkles, knockback and
  `SOUND_ACTION_HIT_3`; the boss gets its flash, hitstop (`sB.freeze`) and the camera shake.
- The weapons side (`e64_weapons.c`, master's file, small edits): `w_hit_sphere` adds the temple's hits;
  `w_hit_ray` asks the temple first and limits the people's ray to the temple's hit distance. Pellets stop at
  walls because `sg_blast` passes each pellet's wall distance as the range. Temple hits spark, no blood.
- `mario_blows` (the boss's own check for SM64 attacks on the furnace) skips the weapons' actions
  (`ACT_E64_WEAPON_IS`). Otherwise a katana cut's wind-up (ACT_FLAG_ATTACKING) counts as a punch and bounces Mario
  off before the blade lands.
- The tests: the wing kills one foe with the katana and one with the shotgun (`weaponKills` 0xA8). The pit takes
  the first stagger window with the katana at 90 units and the second with the shotgun from 400. The checks need
  hp -2 with `lastHitKind` 1 and hp -1 with kind 2. Wait until Mario's knockback is over (action without
  ACT_FLAG_INVULNERABLE) before pressing B: during knockback the press is lost.

## The tapes' star dance

- `e64_temple_dance_camera` (`camera.c`, right after `play_cutscene`) frames the star dance itself while
  `tapes == 2`. The camera is 600 units out, 0x1800 off Mario's facing, 120 up, looking at his waist (+80): close
  to SM64's star-get distance. Mario stays above the title box and the tapes are in the frame.
- A higher focus (+140..170) put him behind the box.

## The fight camera and the HUD

- **The pit camera** (`t_pit_camera`, `e64t_boss.c`) is a boss-lock camera like SM64's Bowser fights. The eye sits
  behind Mario on the line from Moloch through Mario, `camBack` (800..1800) out and a little up. It looks at Mario
  plus a quarter of the way to the boss, pitched so Mario's middle sits 0.12 (tangent) below the centre and his feet near 0.70 of the height (the
  lower third, floor in front of him).
  - `camBack` grows while Moloch's head would leave the top of the picture and shrinks when there is room.
  - An eye past the cavern's ring (`PIT_CAM_R` 2150) slides round the ring at the same distance from Mario (a
    circle-circle intersection), so near the wall it is not clamped into his back or a pillar. It keeps out of the
    throne's block too.
  - Last, `t_cam_keep` (`e64t_main.c`) pulls the focus toward Mario until he is inside 0.40 x 0.26 of the
    half-screen. `room_cam` (the wing and the other rooms) uses it too.
- **The wing's fights** (`room_cam`, `wing_hidden`, `e64t_main.c`): the play camera stays SM64's follow camera.
  Two additions:
  - When a foe's body hides Mario (both the line to his middle and the one to his cap pass under its shoulders, 1.7 m
    -- a foe right behind him as he punches another), the eye rises (`sRoom.lift`, up to the room box's ceiling) and
    looks over it, holding 1.5 s before it eases down.
  - Mario in a doorway is outside every camera box: the eye clamped on the corridor's edge right in front of him,
    his cap out of the top. An eye clamped closer than 3.4 m (`CAM_NEAR`) slides along the box until it is 3.4 m out.
  - `t_cam_keep` also holds his feet and his cap inside the picture, not only his middle.
  Tried and dropped (each passed the numeric checks; only the contact sheet showed them): orbiting round Mario away
  from the foe, a lock on the nearest foe, bringing the eye in past it. In the 2.6 m corridor each put the eye
  against a wall, behind a side room's console, into Mario's face or into the shotgun's smoke. Look at the shots.
  - Blinking is not the camera's fault: a Mario just hit is hidden every other frame (`invincTimer`), and the foe
    beside him may hit him again. `shot_seen` (test_temple.py) clears the timer and retakes until his cap's red
    shows where he projects.
- **Subtitles, not text boxes** (`t_text(s, frames)`, `hud_subtitle`, `e64t_main.c`). A modern game's: one or two
  short sentence-case lines of small white Arimo Regular (Arial's metrics, SIL OFL: `tools/hud_fonts/Arimo-OFL.txt`),
  centred, the last baseline at 211 / 240 (88 %), caps 8.5 px (34 texels: one texel a screen pixel at 1280x960),
  13 px apart. No box, no band, no title. Since the compact HUD (master 7806360) it wears gHudTitle's family, softer:
  fill white to E8ECF8, the navy outline 0A1430 at alpha 0x90 (the glyphs' baked 3-texel outline), a soft drop shadow
  (0.5, 0.75 px, alpha 0x60) -- the regular-weight Arimo stays (it keeps the text small and modern). A line wider than 280 px breaks once at the space nearest its middle. 6-frame
  fades. `~` draws an em dash (the font map is ASCII; `SUBST` in the font script). The font holds only the capitals
  the lines use (a font's texels must stay under 64 KB: the glyph offsets are u16): add one there when a new line
  needs it. While the boss plate shows, the subtitle's baseline moves up to 190, above it. Its box goes into the HUD's
  table as `HB_SUBTITLE` from the glyphs it draws (`hud_box_begin` / `hud_box_end` round the lines: the glyphs' `iw`
  ink widths), so test_hud / test_temple's no-overlap check (2 px of air, 1 within the counters' grid) covers it. On
  the grid: centred; without the plate the box's bottom is 214 (the compact HUD's bottom edge 228 less its 14 px
  margin); with it, 3 px above the plate's top (196).
- **The boss plate** (MOLOCH and the life bar) sits at the bottom centre (y 196..226, its rule's bottom on the HUD's edge 228); a subtitle goes above it. At the top it collided with SM64's power meter, which drops in at the top centre whenever Mario is
  hurt. The Shoggoth hack's arenas use the same split: counters and meter at the top, boss and subtitle boxes low.
- **The HUD box registry** (`hud_box_add`, `e64_hud.h`): every HUD element adds its screen box each frame
  (`HB_BOSS`, `HB_SUBTITLE` are the temple's). Tests read `gE64HudBoxes[1]` (the last complete frame) and check
  that no two overlap.
- **Checks in `test_temple.py`:** Mario's view-space position (`gMarioObject->header.gfx.cameraToObject`) is
  sampled through the boss fight (280 samples) and the wing's fights (the weapon kills, the approach, every punch:
  about 70). In the pit his feet must be above the boss plate (0.81 of the height); in both he must stay within the
  picture's sides and top, and the plate must never touch another HUD box. In the wing a sample also fails when a
  foe's body (0.6 m beside the line) is under both the line from `gLakituState.pos` to his middle and the one to his
  cap (its shoulders 1.6 m): being in the picture is not being seen. The test's own teleports (stepping round
  furniture) are skipped for 40 frames.

## The lair and the blood

- **Moloch's pit is a demon lair** (`gore.mjs`, `pit.mjs`, `e64t_gore.c`). Within the egg's limits: bare adult-size
  skeletons in fantasy dress (a demon's horns, a fallen knight's rusty pot helm, rags), no flesh on them, no faces,
  no victims; the "flesh" is organic hell-growth, not bodies.
  - Six skeletons shackled to the cavern wall between the pillars (0, 45, 135, 180, 225, 315 deg: not over the
    entry, not behind the throne): three dresses (`skelwall`, `_horns`, `_helm`), skulls drooped and rolled. Their
    anchor is computed from the dome's own column formula (`wallR`, the grid's noise) 0.38 m in front of the rock;
    the shackles' chains reach 1.3 m back into it, so the lumps never show a gap. Blood runs down the rock under
    each (opaque strips 0.1 m off the wall, not decals: a strip between the grid's columns is not coplanar with it).
  - Six flesh mounds over the pillars' feet (`flesh`: three noisy ellipsoid lumps, the albedo baked dark in the
    folds, purple patches, pale wet highlights where they face the fires; ribs and bone spikes; glowing veins;
    two tendrils winding up the pillar's front half, kept outside the hexagon's circumradius). Untextured dyn
    material (`SHADE x PRIM`): `t_flesh_dyn_pulse` / `_veins` flush on a lub-dub heartbeat (`t_heartbeat`, 1.6 s);
    each mound also swells 2.5-4.5 % on it, a little out of step with the others, and drips a drop into the dark pool
    before it (a room decal on the flat floor). A collision hexagon round each mass.
  - Two gibbet cages (a crouched skeleton, an arm through the bars) and two skeletons hung by the wrists, from
    chains whose top is in the vault's rock (r 22.6, y 10.3: the eye never goes past r 21.5); they swing 3-4 deg
    (`bhvE64tSway`, BPARAM1 = degrees; the wall skeletons use it with 0, for the 200 m draw distance: SM64's default
    40 m hides things across the 48 m pit).
  - Everything is an object, not room geometry: SM64 culls objects off screen, a room's list is always transformed.
  - **Its cost, and the far models.** In ares the dressing cost the fight ~3 ms a frame (26.5 fps with it, 29.3 with
    it hidden: `gE64Temple.test` bit 12 hides it, and `ares_temple_fps.py` samples the fight both ways as
    `pit_fight*` / `pit_bare*`). Each model now has a far version (`models.mjs` `lod`, `build.mjs` emits both lists
    under a `GEO_RENDER_RANGE` pair at `FAR_AT` 1400 units): bones as two crossed strips (4 tris) instead of 4-sided
    beams (8-10), fewer lathe segments, no shackle blocks, jaw, veins or ooze -- about half the triangles. The fight's
    eye is 15-45 m from all of it, so only the intro's close shots draw the near ones. (Superseded by the third pass's
    impostor cards below.)
  - **Second pass (the fight still lost ~0.5-1 fps in view 0 against master):** far bones are ONE flat strip facing the
    model's +z (`fbeam`: every lair model faces the pit's middle, where the fight's eye is), the far chains plain dark
    strips and the far rags a plain dark quad -- so a far model is a single opaque untextured list (no alpha layer,
    no texture load, no second matrix per object). Far triangles: skeletons 62 / 72 / 99, gibbet 126, hanger 110,
    flesh 88 (was 102-178): the whole ring ~1450 instead of ~2300. Texture loads alone made no difference; triangles
    did. At 20+ m the flat strips read the same.
  - **Third pass, impostors (2026-12-09).** After the music merge (6bdb36f) the fight fell to 26.4-28.4 again while
    master held 29.8-30.0. The vanilla profiler (`ares_temple_fps.py` with `E64_PROF=1`: `gProfilerFrameData`'s
    logic / geo / display lists / RSP / audio split) showed why: the CPU's thread 5 is 20-30 ms, but queued-to-RSP-done
    is 34-39 ms -- the frame is RSP-bound, the black mass's many voices sharing the RSP with the graphics task, and
    the dressing's far models (~2400 vertices) pushed it over. Not the behaviours (idling them changed nothing) and not
    the drips. Now the wall skeletons, gibbets and hung ones are **impostors** past `FAR_AT` (1000 units now, was
    1400): ONE alpha-cut CI8 32 x 64 quad (crossed: two for the cages and hung ones), its picture the near model
    rendered head-on in the build (`impostor()` in gore.mjs: tests/n64/preview.mjs's rasteriser, 4x supersampled,
    the near model's baked colours, kept where 40 % covered). 4 vertices instead of 120-210. The flesh mounds too,
    as one card (not crossed: from the front the edge-on second card smeared a stripe down the middle), CI4 64 x 64
    (2 KB, 16 reds: twice the resolution of CI8 32 x 64 for a model 4 m wide). At 10-30 m it matches the near mound
    better than the 88-triangle far version did (its lumps came out as diamonds); it gives up the heartbeat's colour
    pulse past `FAR_AT` (`t_flesh_far_dyn_pulse` is gone) -- the mound's swell still beats.
  - **A test bit that lied:** `OBJ_FLAG_COMPUTE_DIST_TO_MARIO` makes `cur_obj_update` set `GRAPH_RENDER_ACTIVE` again
    after the behaviour (inside the drawing distance), so bit 12 "hid" everything but the flesh mounds; the mounds
    now measure their distance to Mario themselves (only when a drip is due).
  - **Measuring it:** one ares view near 30 fps flips between 29.2 and 30.1 with the boss's state, and the fight runs on
    between samples. `ares_temple_fps.py` therefore samples fight / bare (bit 12) / fight again (`pit_again*`); compare
    the brackets, not one number. The wing's views vary 23-27 between identical runs (its foes walk about).
- **Blood** (`e64t_gore.c`, combat aftermath only; nothing is placed beforehand, nothing in the bedrooms):
  - the hit itself: a **spray** (`MODEL_T_SPRAY`, a billboard: a bright core, spikes, droplets; unlit) pops open over
    5 frames at the foe's chest and shuts by frame 10. The chunks alone (8-20 cm) were a few pixels at the wing's
    camera distance and did not read as a hit; a short billboard burst is the period answer (sprites in N64
    shooters).
  - a hit foe (`foe_damage`: punches, kicks, the katana, the shotgun) throws 7 (a kill or a hard hit: 12) tumbling
    chunks away from Mario instead of SM64's sparkles. Every third leaves a floor splat where it lands -- only when
    that floor is the ground the foe stands on (within 12 units of its `oFloorHeight`, flat): a chunk landing on a
    bed or a desk just vanishes.
  - a wall splat: spheres marched away from Mario from the hit (`find_wall_collisions`, 8 x 70 units); only a room
    wall (taller than 250 units, the hit's height inside it, facing back) takes one, projected onto its plane 1 unit
    in front (a decal).
  - a downed foe leaves a dark pool (`xludecal`) spreading over 2.5 s under it (frame 16 of its fall: flat on the
    ground), which stays after it vanishes.
  - Moloch's furnace, hit, sprays molten blood (`t_blood_molten` in `boss_take`): a big molten spray (`MODEL_T_MSPRAY`,
    yellow core, orange), 18 chunks 2.2-3.8x (half glowing embers: the fight's eye is 15-45 m away), and every third
    leaves a **molten splat** (`MODEL_T_MSPLAT`: unlit orange with a yellow heart, 1.4-2.4x) that glows on the dark
    floor for 4 s and is then swapped for the dark crust (`MODEL_T_SPLAT`, `cur_obj_set_model`).
  - Caps: 28 chunks in flight, 18 splats, 6 pools (rings: the oldest goes; a ring slot remembers its object's
    stamp so an area change's reused object is never deleted by mistake). `t_gore_reset` at each area's start.

## Tests

- **The review sheet.** `TEMPLE_SHEET=1 M64_RES=1280x960 test_temple.py ROM OUT` adds the sheet's shots to the
  playthrough (`s_*.png`): the lair from set spots before the fight, foes bleeding, the furnace close after the first
  three hits, the wing's corridor and each bedroom after the fight, a downed foe's coins. It holds the overlay's
  cinematic camera on a spot by writing `sCam` (overlay statics are in the ELF's symbols: `on, frames, total` = 1, 0, 0
  and all six eye / focus vectors the same). The fight's framing checks fail in this mode (the held camera); run the
  plain test for pass / fail. Every subtitle shot's text is in `OUT/subtitles.json`.
  `tests/base/temple_sheet.py OUT OUT/gore_v2.jpg` lays them out (a subtitle is picked by its text, `sub:<start>`).

- `tests/base/test_temple.py [ROM] [OUTDIR]` plays the whole egg through on `out/roms/lsj.z64`. Make the ROM with:
  1. `node tools/fetch_scene.mjs --bbox 18.2958,-64.8318,18.3008,-64.8248 --name "Little St. James" --out out/scenes/lsj`
  2. `node tools/generate.mjs --scene out/scenes/lsj --rom <USA z64> --out out/roms/lsj.z64 --bps none`
- What the test does:
  - the door opens, Mario walks in;
  - pushes the altar, ground-pounds the panel;
  - beats the 6 foes (one with the katana, one with the shotgun, the rest punched), smashes the bookcase, walks
    the stair;
  - fights Moloch through the 3 phases. The test keeps Mario's health up and sets `gE64Temple.test` bit 0, so a
    stagger window lasts until he is hit; the hits are real (the first window the katana, the second the shotgun,
    the rest punches).
  - collects the tapes, checks the save and that Mario is back outside.
- Debug env vars: `TEMPLE_FROM=<stage>` starts from that stage's mupen savestate (out/temple/states, saved by the
  last full run of the SAME ROM); `TEMPLE_STOP=<stage>` stops after it. A world run (lsjw) overwrites the same
  states, so run lsj in full again before using `TEMPLE_FROM` on it. A rebuilt overlay is not in an old state
  either: the state holds the unpacked overlay in RAM.
- `tests/n64/emu/ares_temple_fps.py ROM [OUT_JSON]`: frame rates per room in ares. It jumps between areas with
  `gE64Temple.test` bits 8-11 (debug warp nodes 0x21-0x25, `e64t_main.c`).
- A map without the landmark gets no type-8 object and no door code path. `e64_load_blob` falls back to a spin warp
  at the spawn for node 0x0C.

- `tests/base/test_moloch_bot.py ROM OUT` (suite `moloch_bot`, headless): an average-player bot fights Moloch with the
  pad only and must win the first try with more than half its health ("Difficulty (2026-12-09 QA)" below).
- `tests/base/test_temple_moloch.py ROM OUT` (suite `temple_moloch`, headless; `TEMPLE_SHEET=1` adds the shots).
  It jumps around with the debug warps and checks:
  - the plane: L / D-pad up / the summon bit in the lodge spawn no plane, Mario stays put, "No plane in here." shows;
  - a death in each room (health 0xFF): the room reloads once, Mario does the falling death exit, health 0x880, one
    life gone, no second death in 15 s;
  - the pit: Mario facing away when the idol wakes; the camera's angle to Moloch under 22 degrees from the swing to
    the look back; the whole idol in the picture while he stands; the line; no jump at the hand-back;
  - a death in the pit: Moloch asleep, 15 hp, the light back; the retry's short intro and its own line;
  - the escalation: light, sigil glow, rune colour and a room vertex step per phase; the phase table escalates;
  - the final blow (white flash, hitstop) and the light coming back while he collapses;
  - game over still works: with 0 lives a death leaves the temple.

## Death, the plane, the awakening and the escalation (2026-12-09)

- **The death loop.** Every room's death arrival (node 0x0B, the `ARRIVE` macro in `e64t_rooms.c`) was a
  `bhvAirborneWarp`. After a death `gMarioState` still has health 0xFF (dead); an airborne arrival keeps it, so Mario
  landed, `check_common_stationary_cancels` saw no health and started `ACT_STANDING_DEATH`, the death warp brought him
  back to 0x0B, and so on for ever. Lives never went down (only the death-exit actions take a life), so a game over
  never came either. Now 0x0B is a `bhvDeathWarp`: `MARIO_SPAWN_DEATH` -> `ACT_FALLING_DEATH_EXIT`, which takes a life
  and refills the health on landing, exactly as vanilla. The respawn point is the room's own entrance (in the pit:
  the arch, 2200 units from the idol); the area reload puts Moloch back asleep at full health. The lodge skips its
  entrance cinematic on a 0x0B arrival.
- **The desk plane.** `MODEL_E64_PLANE` (0x17) is a per-level model slot. In the temple level slot 0x17 is
  `MODEL_T_ALTAR`, so the summon spawned `bhvE64Plane` wearing the lodge's altar ("a desk"). `can_call()`
  (`e64_plane.c`) now wants `LEVEL_BOB` (the map); that also hides the pause panel's CALL A PLANE in the temple. The
  overlay answers L / D-pad up with "No plane in here." and the camera buzz. Lesson: a model id is only meaningful
  in the level that loaded it; any engine feature that spawns by model id must check the level.
- **The awakening.** The intro (`intro_cam(fwd, side, up, lookUp, frames)`, `e64t_boss.c`) no longer assumes Mario
  walked straight in: it turns Mario toward the idol and swings the camera to a wide shot of the whole throne
  (the dressing and walls stay behind the eye; the pit is a round room of radius ~2400, the throne at its back), a
  crane up as he stands, the roar push-in, the line, a cut to its high look down at Mario (the god's eye on the sacrifice, closing in) and a hand-back that
  eases into exactly the fight camera's first eye (`pit_cam_eye` / `pit_cam_focus`, split out of `t_pit_camera`).
  Beats: rise at 70, roar 154, line 178, look 238, back 282, fight 316 (a retry: 24 / 74 / 98 / 144 / 174 / 208, with
  "Back for more, little sacrifice?").
- **The fight's escalation (`sPh[]`, the FX block in `e64t_boss.c`).**
  - One table per phase: tell speed, light, sigil glow, pulse period, stagger window, rings per slam, columns per
    summon, breath sweeps, fireball rate, fire-rain period. Phase changes play `A_FURY` (56 frames: roar, flare,
    shake; in III a cut to silence, two heartbeats, then the final theme).
  - Music: II ducks the Moloch track (`seq_player_lower_volume`) and swells back after the fury; III fades it out
    and starts `SEQ_E64_MOLOCH_FINAL` after the heartbeats; the final blow silences it. Tempo cues were dropped: the
    sequence sets its own tempo and would overwrite any write.
  - The pit has no fog or lights: its light is the baked vertex colours. `fx_init` walks the room's, the dressing's
    and Moloch's display lists (G_VTX: count `(w0 >> 12) & 0xFF`, address w1), keeps one copy of every vertex colour
    (scratch RAM past `_e64templeSegmentEnd`, not .bss), and `fx_frame` rescales 4500 vertices a frame toward the
    goal light, writing through the uncached address (`| 0xA0000000`) so the RSP reads the new colours. White
    (emissive) vertices are skipped. The ~900 floor vertices near the sigil get colour x light + an orange-red glow
    that pulses (a sine; a lub-dub heartbeat in III). The rune and lava prim colours follow the same glow. A screen
    vignette (`t_pit_hud`) darkens the edges as the light drops. The braziers' flames shrink with the light.
  - The final blow: 26 frames of hitstop, a white flash, the sigil flares and dies, the music cuts, Mario is held;
    the light comes back while he collapses.
- **.bss costs ROM in the overlay.** The overlay is one packed image, .bss included: 70 KB of zero arrays cost ~8 KB
  of ROM after MIO0. Big scratch arrays go past `_e64templeSegmentEnd` (the overlay owns up to 0x80800000).

## Difficulty (2026-12-09 QA)

The party fight was far too hard, so Moloch was checked too. It was: an average player could not
win it at all. Measured and tuned with a bot that plays like one.

**The bot** (`tests/base/play_moloch.py ROM OUT [--profile average|masher] [--seed N] [--runs N] [--tries N]`). It
enters the temple and takes the debug warp to the pit (a shortcut), then walks in from the arch and fights with the
pad only: no health writes, no test bits, no `set_pos`. Its eyes are game memory, but a person's:
- decisions from the state 8-12 game frames old (a ring buffer); steady motion (a ring, a flying fireball) is
  extrapolated, every onset (a tell, a mark, the furnace opening) is seen that late;
- hazards judged by what is drawn (the flame sprite's 25 x scale), not by hit boxes;
- A held 5-9 frames, B 3, the stick turned at most 35 deg a frame, a random error on every jump (`--seed`); tell
  lengths and ring speeds learnt only by seeing them.

`average` circles ~9.5 m off, backs off the slam (sideways when the wall is behind), jumps each ring as it arrives,
keeps out of the drawn fire, sidesteps a charge from its first paw, runs in and punches when the furnace opens, and
heals (coins, the heart) when hurt. `masher` runs at the idol mashing B. Per run it logs win / loss, the fight's time,
the wedges left, every hit with its cause, every stagger window and the wind-ups as the game ran them:
`OUT/play_moloch.json`, `OUT/run_<profile>_<seed>.json` (`--trace`: a frame-by-frame trace).

**Before** (the final bot on master cf1018b's ROM, 10 seeds x 2 tries): the average bot won **0 of 20 tries**
(Moloch left at 3-15 hp). 5.7 hits a try, 30 of 114 stacked on the last one's knock-back. The masher died in 10 s
every time without landing a blow. Hits by cause: bulk 28, slam 25, column 22, ring 18, rain 11, charge 7. What was
unfair:
- **Fire hit boxes were scaled with the sprite.** `obj_set_hitbox` multiplies by the object's scale. A summoned pillar
  at scale 8 burnt 960 units out (height 4800) while its flame was drawn 200 wide; a landed fireball reached 224 for a
  drawn 80. The bot was burnt 270-380 units from a column it was dodging correctly.
- **A burn cost 2.5-4.5 wedges** (SM64's whole burn, `oMarioBurnTimer` 0 -> 160, -10 health a frame).
- **Hard knock-back on every hit.** `ACT_HARD_BACKWARD_AIR_KB` leaves Mario on his back ~110 frames, the blink was 40:
  the next slam or charge landed on him lying there.
- **Phase III rings were too fast to see:** 26 / tell = 40.6 units a frame; seen 10 frames late, the ring was on him.
- **The charge homed** (0x180 a frame for 10 frames, then 0x40): a sidestep was followed. Its hit circle was 405.
- **The slam tracked Mario to the last frame**, and its impact (320 round a point 513 out) reached 833 from the idol:
  near the wall there was no way out.
- **The window shutting** hurt: bulk contact (324, 2 wedges) came back the frame the furnace closed with Mario at it;
  the fire rain could erupt under him on that frame too.
- Damage 2-3 wedges a hit (8 in all), and the phase heart at y 300 (jump into it).

**Changes** (`e64t_boss.c`, the fairness block at its top; before -> after):

| What | Before | After |
|---|---|---|
| Ring / slam impact / charge / bulk damage (wedges) | 2 / 3 / 3 / 2 | 1 / 2 / 2 / 1 |
| Knock-back | hard (~110 frames down) | soft `ACT_BACKWARD_AIR_KB` (~30) |
| Blink after a hit | 40 frames | 60, and no hit while knocked back or burning (`ACT_FLAG_INVULNERABLE`) |
| Fire hit boxes | 70 / 120 x scale (pillar 960) | absolute: flying 70 (140 tall, centred), landed 22 x scale, pillar 22 x scale (176) |
| A burn | 2.5-4.5 wedges | starts at `oMarioBurnTimer` 100: ~0.9 wedge, then 45 frames' grace |
| Ring speeds | 26, 17, 11.5 divided by the tell (III: 40.6, 26.6, 18) | 26, 17, 11.5 in every phase |
| Slam aim | follows Mario the whole tell | the first 20 x tell frames (commits the last ~0.4 s) |
| Slam impact radius | 320 | 230 (the ring is what to jump) |
| Charge homing / hit radius | 0x180 x 10 frames, 0x40 after / 405 | 0x80 x 8 frames, none after / 297 |
| Bulk radius / when | 324 / all but kneel and hit | 270 / not in the roar (rising) or the fury either |
| Fire rain | any frame outside the window | not in the window, hit, fury, roar, summon, nor 40 frames after |
| Healing | heart at y 300 | heart at y 70 (walk through it); a coin out of every wound, thrown to its side 620 out (out of the next slam's lane) |

Unchanged: 15 hp, three phases, one blow per window, the phase table (`sPh`) and the tells: the shortest wind-ups
measured in the game are slam 37 / 30 / 25 frames (I / II / III), breath 30 / 24 / 19, charge 25, columns 28 / 22,
rain 22 -- all over 15 (0.5 s).

**After** (same bot, 10 seeds): the average bot wins **10 of 10 on the first try**, 4-8 wedges left (eight of ten at 7
or 8), 63-137 s; 4.8 hits a fight (ring 11, bulk 11, column 9, slam 8, charge 5, rain 4 in all), none stacked; it
heals 2-9 wedges a fight. Without the healing it would end with ~2-3: the fight still hurts. The masher loses every
try (5 seeds x 2, Moloch left at 2-11 hp: it runs into the bulk).

**The suite check** (`moloch_bot`, `tests/base/test_moloch_bot.py`, full tier, headless, ~90 s): seeds 1, 2, 5, 6,
one try each, M64_CPO=1. It fails when the average bot loses a first try, when more than one seed ends with 4 wedges or
less, when any wind-up is under 15 frames, when a hit lands while Mario is still knocked back / burning or within 10
frames of getting control back, or when a fire burns him beyond its drawn flame (+90). On the old ROM all but the
wind-up check fail.

Lessons:
- `obj_set_hitbox` scales the hit box by the object's scale; a sprite scaled 3-8x needs its box set in units after
  the call (`fire_hitbox`).
- A bot needs a person's delay before its results mean anything: with perfect eyes every attack is dodgeable; with
  0.33 s, the fast rings, the homing charge and the late slam aim were not.
- Measure every hit's cause and its distance to what was drawn: the fire bug showed up as "burnt 300 units from a
  200-wide flame", not as a feeling.
- SM64's Mario needs ~20 frames to reach running speed: a dodge starts at the tell, not at the attack. Keep moving.
- The level's own hazards count: a brazier's vanilla flame burns ~3 wedges (the bot ran into them; left as is).

## The last part played through (2026-12-09 QA: the stair, the pit, the fight, the exit)

The party was broken (guests flung sideways, a silent entry, silent sword strikes, a host
far too hard). The stair, the pit, Moloch and the way out were then checked the same way: played like a player in
a common player setup (mupen64plus, Glide64mk2, HLE RSP, CountPerOp=1, 1280x960) on the 1:1 world ROM, looked at, listened
to. Three parts: difficulty (above, "Difficulty"), sound (sound.md "Moloch's pit audio QA"), and this one, the picture
and the flow.

- **`tests/base/play_lastpart.py ROM OUT [--record] [--seed N]`** (`M64_RES=1280x960 M64_CPO=1`, the video plugin on):
  in through the island's door, the debug warp to the stair (a shortcut: test_temple.py plays the lodge, the party
  and the wing), then the pad only: down the stair, into the pit, the fight with play_moloch.py's average player, the
  collapse, the tapes, the star dance, out onto the island. Shots of every stage, the subtitles, the hits, and with
  `--record` the dumped audio cut per stage (`lastpart_<stage>.wav`). Master lost both tries (dead in 18 s, then in
  89 s); this branch won the first try in 108 s with all 8 wedges (seed 1), and again with the stair camera in
  (seed 3: 108 s, 7 wedges), and on master's party sound merged in (seed 5: 83 s, 5 wedges, 4 hits taken). The full run's audio: no dead air after boot (the longest gap 0.6 s, the pit's entry),
  the stair quiet (RMS ~870 against ~6200 in the fight); clipped peaks in the fight on master too (378 clip events,
  longest 28 samples; the branch 358, longest 18) -- the boss music's own mix, not a new sound.
- **The stair's camera hid Mario.** SM64's close camera (the stair had no camera of its own) lagged round him on the
  bottom landing and parked against the wall behind a rib's pilaster: Mario behind a stone post, the near plane cutting
  the wall black over a third of the picture. Now `stair_cam` (e64t_main.c): the eye on the flight's middle line,
  760 units up the stair behind him, 250 over the floor line, under the vault; the focus led 260 down the flight (the
  arch in the picture). test_temple.py's st_stair checks Mario in the picture and the eye inside the vault, off the
  walls (|x| < 200, 60..320 over the floor) every third frame.
- **The final blow cut to SM64's camera.** `t_pit_camera` ran for phases I..III only; the final blow sets B_DYING at
  once, so for the 26 frames of hitstop SM64's Lakitu came back, wherever it had drifted: inside the kneeling idol's
  body, a screen of bronze facets under the white flash. It now runs through B_DYING until the collapse's own shot takes
  over. test_temple_moloch.py checks the hitstop's eye (never within 420 of the idol, no jump).
- **The collapse's mist was a white band.** `spawn_mist_particles_variable(0, 0, 400)` at the idol's place when it
  vanishes: Glide64mk2 drew the 400-wide puff as a flat white band across the floor behind the tapes. The idol is sunk
  under the floor by then; the mist is gone.
- **A black blob over the star dance.** The tapes' star-dance camera (600 out, 0x1800 off his facing) could stand 2-4
  m from a brazier: its dark iron bowl, out of focus, covered the picture's corner and the lives / coins counters. In
  the pit it now takes the side of him with no brazier near the eye.
- **The braziers burnt like lava.** Their flames are vanilla `bhvFlame`: touching one set Mario alight for SM64's full
  burn (2-3.5 wedges for brushing scenery in the fight). A burn by them now starts at BURN_START like Moloch's own fire
  (`bhv_e64t_brazier_loop`): about one wedge.
- **The suite said PASS on a full disk.** The box's disk filled during a run: every test crashed, suite.py died writing
  its JSON and `_suite.rc` came out empty; `e64`'s `exit $(cat rc)` was then `exit` -- status 0, "full: PASS". An empty
  exit code is a FAIL now (with the test machine's `df`). Watch `df -h` on the test machine and in `/tmp` (a 9.5 GB tmpfs here: the
  session scratchpads fill it).
- **Blob finders.** BLOB_ROM moved to 0xA80000 on master while this work ran: every new script's finder must try
  0xA80000 first (play_moloch.py and temple_sfx.py did not).
- **The sound audit needs the decomp's `sounds.h`** for the sounds' names; `e64 push` sends it now (a fresh box folder
  had none, and every sound check failed by name).
- Looked at and fine (Glide64mk2, 1280x960): the stair's vault and torches, the pit's lair, the intro's shots, Moloch's
  model and poses through the fight (stagger, fury, charge), the rings and fires, the boss plate, the subtitles, the
  tapes' rise, the way out of the island's door.
- Left: Moloch's death sinks him through the floor in the collapse's close shot (by design, "crumbles into the floor",
  but the bottom of the picture cuts him at 120-175 frames); the island's camera after the exit sits close behind
  Mario with a vase near the eye (outside the temple's code).
  The star dance's later frames (Mario turned to the camera) show a dark smear on the pit's wall, top left: one of
  Moloch's cooled molten wall splats (e64t_gore.c), by design. A phase's heart heals every phase (no cap); the
  katana's hit (e64_weapons.c `kt_on_hit`) plays SOUND_ACTION_HIT_3 and then SOUND_ACTION_BOUNCE_OFF_OBJECT in the
  same frame: one ACTION channel, the bounce replaces the hit sound every time (on Moloch his own ACTION_HIT covers it;
  the fix is one line in the party / weapons area, not touched here).

## The Moloch model (v2, 2026-12-09)

`base/tools/temple/moloch.mjs` (`actors.mjs` re-exports `buildMoloch`; `MOLOCH_RIG` stays there). One smooth skin
per part instead of boxes and lathed lumps: rings through the body (`hring`: a superellipse, `sq` > 2 squares a
chest off), the skull and face one loft of flat-sided sections (`zr`), limbs and horns `tube`s along splines, round
joints as true ellipsoids. A bull's head: broad forehead, a dark scowling brow with slanted burning eyes under it on
the face's front corners (seen from the front, the side and the fight camera above), glowing nostril slits on a
dark muzzle, fangs, a gold nose ring, horns rooted inside the skull with gold bands. Gold-rimmed bronze pauldrons with
a horn spike each (the silhouette), the furnace door with its gold arch, gold belt, bracers and greaves; open hands
(the idol's offering hands, forward when seated). Bronze painted into the vertices (`paintBronze`): warm base,
polished highlights up, the lava's bounce down, crease AO with verdigris, three drips.

Traps met, all visible in GLideN64 and invisible in a quick look:

- **Two mirrored `dome()`s make a seam.** The lathe's normals at the rim of a dome are one-sided (tilted ~22 degrees);
  two domes met at an equator show a hard light / dark ring round every "ellipsoid". `lump()` is now an analytic
  ellipsoid: latitude rings, normal (x/rx^2, y/ry^2, z/rz^2).
- **`lathe()` wants its profile bottom to top.** Its normals are (dy, -dr): a profile written top to bottom turns
  the band inside out. Every gold band showed only its far inside, as thin slivers past the skin. `band()` sorts it.
- **A bow-tie quad.** The furnace arch's face was `quad(a, ob, oa, b)`: two triangles that cross, a sawtooth of holes
  round the arch. Ring segments are two triangles a, b, ob / a, ob, oa with the normal given.
- **A tube's frame must be carried, not rebuilt.** `frame(d, up)` switches its reference when the path runs near
  `up`; the ring turned 90 degrees there and pinched the horn. Rings now follow the previous ring's side vector
  (parallel transport).
- **The hands were inside the thighs and the forearms in the belly** at rest and in the walk: `boss_pose()` turned
  the arms in (`r[J_LARM][2] = -0x900`). They now hang out from the sides (+0x900, the right arm mirrored) and come in
  over the head for the slam (`- 0x1000 * armsUp`). Check a pose with numbers (a joint chain in a few lines of JS)
  when a part "disappears" in a shot.
- **Overlaps hide seams, close fits show zigzags.** A skin whose radius is within a few percent of the band or ring
  that should cover it pokes through on the diagonals (a superellipse against a lathe's circle): the belt, the
  pauldron rim and the pelvis top now clear each other by ~0.05-0.1 m; the pelvis's top narrows inside the torso.
- Preview first, then the emulator: `--preview`-style software renders of the posed rig (FK exactly like
  `GEO_ROTATION_NODE`'s `mtxf_rotate_zxy_and_translate`, row vectors; dyn colours tinted) catch shape problems in a
  second; GLideN64 shots catch the rest.

`tests/base/moloch_model.py ROM OUT` (GLideN64 1280x960) shoots the model in the pit: the rest pose from
front, three-quarters both sides, side, back, below, the fight camera, three head close-ups, the torso, and the
poses seated, slam, kneel, roar, stride (both legs), charge from several sides. It holds a pose with
`gE64Temple.test` bit 0x4000 (the boss loop only applies `boss_pose()` from `sB`'s fields and returns), writes the
pose fields and the boss position, hides the HUD and the subtitle and holds `sCam`. `MM_ONLY=pose_view,...` limits
the shots. Before / after: `out/tests/moloch_sheet/moloch_model_v2.jpg`.

Numbers: 3572 triangles, 3194 vertices (v1: 3414 / 3622), ~67 KB of generated C data; per part pelvis 186, torso
512, head 860, jaw 138, upper arm 255, forearm + hand 293, thigh 118, shin + hoof 272.

## World mode (a seamless world ROM, `--world`)

The 1:1 world is `node tools/generate.mjs --scene out/scenes/special/little_st_james --world --mpu 0.01 --rom <USA
z64> --out out/roms/lsjw.z64 --bps none` (about 70 s, under 3 GB). It has 11 x 11 regions of 8192 units. The door
(param 100) lands in region 2,8; the world starts in region 5,5, three regions away, so the door is not loaded at
the spawn.

- **The door is a region object.** A world blob keeps no top-level object list. `blob.js` puts every scene object
  into the region it stands in, region-relative (s16 from the region's centre). So:
  - `web/js/n64/level.js` must not drop door spots past +-32000 units when `scene.world` is set (it did: that was
    the first reason no door spawned).
  - `e64_world.c spawn_object_of` spawns `bhvE64TempleDoor` (`E64_OBJ_TEMPLE_DOOR`) when the door's region enters
    the 3x3 collision window, and `despawn` takes it away when the region leaves. It is only a trigger: no model, no
    children.
- **Finding the door at load.** `e64_world_find_object` (e64_load_blob, after `e64_world_load`) reads each region's
  collision head (16 bytes) and object list in small DMAs into the staging buffer, and only for regions with
  `objectCount != 0`. It is needed only to start the frame on the door's region on the way back out. (Until
  2026-12-08 it also loaded the leaves' segment; the leaves now live in the overlay.)
- **Coming back out (node 0x0C) starts on the door's region.** When `sWarpDest.nodeId == E64_TEMPLE_NODE_BACK`,
  `e64_world_start_at(door region)` moves the start frame there. The first `e64_world_update` calls `move_frame` on
  `gE64World.fi/fj`, no longer on the world's start. The 0x0C `bhvInstantActiveWarp` is placed in that region's
  frame, in the dark 3.25 m behind the door (see "The island door"), so its s16 spawn position is always in range. On other arrivals it sits at a
  meaningless spot and is never used. The tapes and EXIT COURSE both use node 0x0C, so both land in front of the
  door.
- **f32, not s16, for anything placed from the door.** The door can be up to 1.5 regions (12288) from the frame's centre, which still fits in s16, but the old `(s16)` casts
  were one region-size change away from wrapping. `gE64Temple.doorX/Y/Z` is refreshed every frame: `shift_world`
  moves the door whenever the frame moves.
- **RAM.** The overlay goes to 0x80600000 after the world level's pool is popped. The world's allocations
  (regions, page cache) are all level-pool and leave with it. Measured on lsjw: `loadOk 1`, 1149504 bytes in about
  525 ms, lodge 30 fps. If the overlay ever does not fit, `e64_temple_fail` sends Mario straight back to node 0x0C,
  in front of the door.
- **cworld (tools/cworld.mjs).** A continuous world's synthesized regions (`r == NULL`, `e64_cw_col`) bring no
  landmarks and no door. `e64_world_find_object` walks only the baked core, in big-grid indices (+ `sCoreI/J`), so a
  cworld with a baked LSJ core works the same way. Nothing else was needed.
- **Tests:**
  - `test_temple_gen.py [SCENE [WORLD_ROM]]` reads the world blob's region tables. It checks one type-8 door inside
    its own region, facing north, with param 90..110.
  - `test_temple.py out/roms/lsjw.z64 OUT` detects a world (header 0x90). It reads the door from the regions in world
    units and puts Mario in front of it with `gE64World.teleport`. It compares every position in the current frame
    (world - `gE64World.cx/cz`).
  - `TEMPLE_QUICK=1` runs only door, lodge, EXIT COURSE (back outside, the door shut again, nothing dropped). On a
    world it adds `stream`: Mario teleports to the spawn, three regions away, and the door object must be gone; he
    comes back, and it must be there again, exactly once.

## Lessons (traps met building it)

- **An area's music within a level.** A warp in or a death's reload fades the music out and forgets it
  (`fadeout_music`: `sCurrentMusic` none), and the arrival's `set_background_music` starts the area's own
  `musicParam2` when it differs. So the area's `SET_BACKGROUND_MUSIC` is the simplest "plays from the first frame";
  a scripted stop is `stop_background_music(seq)` (it keeps `play_music`'s queue right: a raw `seq_player_fade_out`
  leaves the entry queued, and a later `stop_background_music` of another sequence restarts it). Checked by the
  level player's seq and its notes' envelopes (temple_music.py `loudness`) and the dumpaudio output's RMS.

- **Holes need a floor below.** SM64 treats a step onto *no floor at all* as a wall. A Mario falling with no floor
  under him lands back at his last floor height. So a shaft (the altar's hole, the smashed dance floor) needs a
  collision floor far below; the fall warp (`gTAreas[].fallY`) fires before he reaches it.
- **Pushing.** Mario pushing is `MARIO_UNKNOWN_31` (the metal box's test). Against a block's corner SM64 reports
  `m->wall == NULL`, so the altar also accepts "pushing and standing at its west face" by position.
- **Mario does not scale with the map.** At 0.0247 m per unit (Little St. James) a metre is 41 units while Mario
  stays 160 tall and 50 wide. Two consequences:
  - The island door's reach (`max(6 m, 700 units)`), its gap test (his 30-unit half width) and its camera distance
    (`max(13 m, 600 units)`) are in units where they are about Mario, in metres where they are about the door.
  - The vestibule is 3 m deep: at 2.2 m Mario's wall radius stopped him before the trigger.
- **The camera needs room behind an arrival.** Arriving facing away from a wall puts the camera inside it, and the
  screen goes black:
  - the stair's top landing, now 8 m deep;
  - the way back out: Mario arrives in the vestibule's dark, facing out, with the door's own camera put out in front
    (a snap during the fade), not the player's camera behind him in the wall.
- **The HUD kit's fonts have small glyph sets.** E64F_UI has only " ABZGetinou", so the temple brings its own two
  fonts (now Fredoka Bold for the boss plate, Arimo Regular for the subtitles) (EXT0 / EXT1, the plane's slots; the plane's level init takes them back, and the temple's unload clears
  them).
- **Overlay C:**
  - `o` is a per-file `#define o gCurrentObject`.
  - `WARP_TYPE_CHANGE_LEVEL` is private to level_update.c (1).
  - `dma_read` has no header declaration.
  - Behavior scripts need behavior_data.c's macros (`e64t_bhvmacros.h`, with `OBJECT_FIELDS_INDEX_DIRECTLY`).
- **Jointed actors:** `GEO_ASM(joint, e64t_geo_joint)` comes right before its `GEO_ROTATION_NODE` (the pattern of
  `geo_mario_head_rotation`). Pitch: negative swings a hanging limb forward.
- **Test hygiene:**
  - Screenshots from an earlier run stay in the folder and look like rendering bugs (the "wing in the pit" frames).
    Clear the output folder before judging.
  - mupen savestates only load on the ROM that made them.
- **TMEM is 4 KB.** A CI texture (its palette takes the upper half) must be at most 2048 bytes, RGBA16 at most 4096.
  A bigger one draws as a doubled / smeared copy (the PARTY sign, RGBA16 128x32 = 8 KB). `kit.mjs` now refuses to
  emit one: use ci4 for 64x64 or 128x32, ci8 up to 64x32, rgba16 up to 32x64.
- **The room camera.** SM64's CLOSE indoor mode put Mario at half the screen and hid the rooms. `room_cam`
  (`e64t_main.c`) places the eye well back and a little high behind Mario, keeping it inside the box of the room part
  he is in. Pinned against a wall, it rises a little and leads the focus ahead, so it never looks straight down on
  his cap. It snaps for the first frames of an area.
- **A behaviour's frame 0.** The boss loop counts `sB.timer++` after the switch. A phase change made inside the
  loop with `timer = 0` therefore starts at frame 1, and the `t == 0` setup (letterbox, held Mario, first camera)
  never ran. Set `-1` instead.
- **Furniture vs. a push.** A candle stand 0.85 m from the altar's face left Mario (100 wide) squeezed between them,
  walking on the spot. Keep 1.5 m clear where Mario has to stand.
- **Scaled sub-parts.** In `buildTapes`, `R.translate` before `R.scale` is in the outer units. The stacked tapes
  overlapped into one block until the offset was scaled too.
- **A landmark edit needs its asset rebuilt.** `generate.mjs` reads the built `web/assets/landmarks/*.e64lm`, not
  the model: after editing `lsj_temple.mjs`, run `node tools/landmarks/build.mjs lsj_temple` (and commit the asset and
  `index.json`). The painted door face was missing from every ROM until then; the arch showed the vestibule's black
  back wall. (The painted face is gone since the sliding leaves, 2026-12-09.) `test_temple.py` projects the left
  leaf's top panel into the exit's shots: dark while the door is open, lapis blue once it is shut.
- **Faking stick input.** A cinematic that walks Mario (the lodge entrance) must clear `INPUT_UNKNOWN_5` (the
  "no stick" flag) as well as setting `INPUT_NONZERO_ANALOG` and `intendedMag`. Left set, Mario flips between
  walking and decelerating forever, and the game hangs in the action loop (the watchdog fires).
- **Test names for behaviours.** `testlib`'s `T.objects` only names behaviours in segment 0x13. The door
  (main segment) and the overlay's behaviours need a direct pointer compare (object + 0x20C).
- **Pool cost outside.** Any resident code can cost a whole 4 KB page of pool on every map. See the RAM numbers
  above; keep new temple code in the overlay, or (outside the temple) in a segment of its own loaded only where it
  is needed, as position-independent code ("The island door").
- **Loot coins need `oNumLootCoins`.** `obj_spawn_loot_yellow_coins(o, n, ..)` counts down from the object's
  `oNumLootCoins` and stops at 0: a foe that never set it dropped no coin at all (found 2026-12-08: every temple foe
  since the start). `bhv_e64t_foe_loop` sets 2 right before; `test_temple.py` checks a coin object exists after the
  wing's kills.
- **Bigger models:** a scaled model (`scale:` in models.mjs, a GEO_SCALE) needs the code's reach and heights
  scaled too (`BS` in e64t_boss.c).

## The island door

The temple's door on the island (2026-12-09): an entry door that really opens, a sliding door like
the doors in Shoggoth's Mask, nicely animated, and good when exiting again.

- **Look.** Two heavy leaves 0.3 m inside the arch (`base/tools/temple/door.mjs`, `DOOR`): lapis panels in gilded
  frames (the facade's blue, white and gold), a gilded sun split down the seam, a bronze edge and back. They are
  6.9 m tall and reach 0.12 m into the jambs; each slides 1.74 m into the wall, its masonry hiding it. One
  leaf is in the ROM: the right one is `gsSPMatrix(mirror x)` + `G_CULL_FRONT` around the left one's list (both
  plugins draw it the same). The slide is a `GEO_ASM` writing the next translation node's x from
  `gE64Temple.doorOpen` (0 shut .. 1 open).
- **Motion** (`e64door_code.c`): a velocity profile. The acceleration is `1 / (420 sqrt(scale))` per frame, the top
  speed 24 times that, and it brakes when `v^2 > 2 a left`, so the leaves speed up and settle. It takes about 27
  frames at Little St. James (param 33) and 41 at 1:1. It reverses midway when Mario changes his mind.
- **Sounds.** `STAR_DOOR_OPEN` / `_CLOSE` at a move's start; `ENV_METAL_BOX_PUSH` (looping) while the leaves move;
  `QUIET_POUND1` when they stop open; `CLOSE_IRON_DOOR` when they stop shut.
- **States** (`gE64Temple.doorState`):
  - 1 shut, 2 moving, 3 open: they open while Mario is near (`max(6 m, 700 units)`), in front of the door and facing
    it, and shut 20 frames after he stops wanting in.
  - 4: in he goes. He steps past the leaves' face with the gap wide enough for him (`|lx| k + 30 <= open *
    174 * scale`). `WARP_OP_WARP_DOOR` (the circle fade) runs, and the door walks him along its axis into the dark.
  - 9: coming out (`gE64Door.out`, set by `e64_temple_unload` / `e64_temple_fail` for node 0x0C). The door starts
    open. Mario stands in the dark 3.25 m + 60 units behind it, facing out. After 10 frames the door walks him out.
  - 10: once he is clear of the leaves, they shut behind him while he walks on to 1 m past them. If he turns back,
    the door opens again.
- **No clipping.** The leaves have no collision surfaces. While the gap is too narrow for him, Mario is put back at
  his radius in front of their face (a wall that moves with them); the vestibule's own walls do the rest.
- **The camera** (`e64_temple_camera` -> `e64_door_camera`, `gE64Temple.doorCam`):
  - It takes over as the leaves start to part with Mario coming, and lets go when he turns away.
  - The eye is in front of the door, 0.3 of its distance to the right, up `max(1.6 m, 140) + max(2.4 m, 110)`. Its
    distance is `max(13 m, 600 units)` (the whole 6.9 m door at 1:1, Mario big in it at Little St. James), but while Mario is further out it stays 0.45 of that behind him. It glides there
    (0.1 a frame, Lakitu's easing on top).
  - The focus is midway between the doorway's middle (2.9 m up) and Mario.
  - Coming out, it is put there at once (in the fade-in).
  - A shut door holds it 12 frames, then the player's camera swings back by itself (Lakitu's easing, no cut).
  - The stair's tree and the landing's palms at Little St. James stay out of the picture.
- **Position-independent code in a loaded segment.** The door's logic is 3.4 KB of code, and resident it would
  cost every map's pool (it did: 3328 bytes at `-Os`). It now lives in the segment with the leaves, linked at
  0x0C000000 and run where the pool put it:
  - `e64_temple.c`'s trampolines call `buf + (fn - 0x0C000000)`, after `osInvalICache` on the DMA'd buffer.
  - The file is compiled with `-mlong-calls` (Makefile.patch). A `jal` from a 0x0C000000 link address to the game
    at 0x80... is outside its 256 MB region, and the linker refuses it.
  - No static data, no switch (jump tables), helpers `always_inline`.
  - GCC loads every float constant from `.rodata.cst4` (`$LC` labels), even ones with zero low bits. `K(x)` builds
    them with `lui` + `mtc1` (inline asm), so constants are picked with low 16 bits zero (0.296875 for 0.3).
  - A `u32` -> float conversion pulls a 2^32 constant from .rodata: convert from `s32`.
  - `base/build.sh` fails the build if `e64door_code.o`'s code relocations name one of its own symbols, a section
    or `$LC`, if any `R_MIPS_26` is left, or if it has any data.
- **Tests** (`test_temple.py` `st_door` / `back_outside`, every run, both ROMs):
  - shut before;
  - opens while Mario is still more than 2 m out, over 15+ frames, never more than 0.1 a frame;
  - Mario never inside a leaf, per frame (his middle +-25 units against each leaf's slab from its slid inner edge to
    the jamb);
  - never stopped;
  - in;
  - out of the dark with the door open, shutting only once he is clear, over 15+ frames;
  - Mario in the door camera's picture every frame;
  - the panel dark when open and blue when shut;
  - shut again with the player's camera back.
  - `TEMPLE_DOORSEQ=DIR` saves every frame of both ways.
  - `tests/base/door_film.py ROM OUT [--gfx gliden64]` (with `M64_RES=1280x960`) films both ways with the emulated
    audio into `OUT/door.mp4`. `tests/base/door_sheet.py OUT.jpg NAME=DIR ...` makes the review sheet
    (`out/tests/door_sheet/door_v1.jpg`, GLideN64 + Glide64mk2).


## The party fight

`e64t_party.c` (the duel), `masque.mjs` (the fighters, the sabre, the cracked panel), `tools/music/party_fight.mjs`
(SEQ_E64_PARTY_FIGHT 0x2A, 152 bpm), tests `test_temple.py` (st_party: wins it with real checks),
`tests/n64/emu/temple_music.py --areas lodge,party` (the club from the entry, the drop on the host's line, the
hit on the pull), `tests/base/party_costumes.py`
(the costume line-up in GLideN64), `tests/base/test_party_duel.py` (the duel played through by an average player and
a button-masher: "The duel's tuning" below).

- **One model for all seven fighters** (`MODEL_T_GUEST` 0x3A). Every costume is the same rig; the pose's `costume`
  byte picks what is drawn and the colours:
  - `costume: mask` on a rig part -> `GEO_ASM(mask, e64t_geo_costume)` + a switch: the part draws only when
    `(mask >> costume) & 1`. His torso / her torso, his arms / hers, the seven heads, the cape, the cuffs.
  - `group: k` on a part -> `GEO_ASM(k, e64t_geo_tint)`: the materials with `tint: 'grad'` are drawn with
    `CombineLERP(PRIMITIVE, ENVIRONMENT, SHADE, ENVIRONMENT)`: the baked shade grey runs from ENV (the colour in
    shadow) to PRIM (lit), both from `t_costume_pal[costume][group]` (build.mjs writes it from `def.costumes`).
    Three groups: upper body, legs, straps. Teal latex and blue jeans are the same vertices.
  - `dl: 'other_part'` draws another part's lists: the right limbs are the left ones (the rig's joint mirrors them).
  - Three models (his, hers, the host) were 7.5 KB over BLOB_ROM; the one model is 3995 triangles, 4711 vertices,
    95 KB raw. Each fighter draws only its own parts: 1250-1420 triangles, the host 1890.
- **`lean` rigs** (build.mjs, the guest only): a joint is one `GEO_TRANSLATE_ROTATE` written by `e64t_geo_joint_tr`;
  a part riding its joint at [0, 0, 0] has no node of its own; costume / show switches are `GEO_NODE_START`s
  (switching `GRAPH_RENDER_ACTIVE` needs no matrix). Before, every part had a translate node and every switch a
  scale node: ~85 matrices a fighter, and ares measured the geo walk at 22-35 ms a frame for the seven; now
  14 a fighter and 14-16 ms. Every matrix node costs a matrix product, an `Mtx` and its conversion even with no
  list under it. The agents, guards and Moloch still use the old layout (they would gain the same way).
- **`near: d`** on a rig part: drawn only nearer the camera than d (`GEO_RENDER_RANGE(-1, d)` on the camera
  depth): the straps, bands and buckles (`NEAR` 1300): no ROM, the far fighters' triangles saved.
- **Gloss** (`kit.mjs`): `gloss` / `glossExp` per material add white highlights to the baked shade from four fixed
  half-vectors (key, fill, rim, side). Latex reads as latex at N64 cost zero. Low exponents (6-8) on the big body
  shells: at 14 the highlights land on single vertices and look faceted.
- **No gaps**: every limb runs past its joint into a ball (deltoids, hips, knees capped), masks close round the neck
  (`maskNeck`), straps are laid on the torso's surface function (`bodySurf`: the lathe profile + the chest bulges)
  offset along its normals. Checked at the poses' extremes (wind-up, strike, kneel, walk) in `party_costumes.py`.
- **The line-up test** (`gE64Temple.test` bit 20, yaw bits 24-31, pose bits 21-23: guard, wind-up, strike, block,
  walk, kiss, kneel): the guests stand in a row and hold the pose; the overlay's `sCam` is held on them.
- **The club, the drop, the hit** (2026-12-09; the old room was silent on entering):
  - *Entry*: the area's own music, `SET_BACKGROUND_MUSIC(SEQ_E64_PARTY)` (party.mjs, "Neon Ritual"). Every way in
    fades the music before it out (`level_trigger_warp` -> `fadeout_music`: `sCurrentMusic` = none), so the
    arrival's `set_background_music` (`init_mario_after_warp` for the altar's hole, `init_level` for a death's
    reload) always starts it, on the first frame. (Before, `e64t_party_music`, a level-script `CALL`, set the area's
    `musicParam2` to `0xFFFF` every load: the arrival then matched the faded-out "no music" and started nothing.)
  - *The host's line* (`lt == 126`; the retry's "Back again? Then dance."; with no intro, test bit 14, the first
    WAIT frame): `club_drop()` -> `stop_background_music(SEQ_E64_PARTY)`: its queue entry out, the level player
    faded to nothing in 20 audio updates (~5 frames) -- a hard cut, not a duck. A duck under the line would have to
    come back up for the walk to the blade, which can take any time; the silence makes the hit. `gTParty.dropAt`
    (0x4C) is its frame.
  - *The pull*: unchanged. The fight's sequence is asked for 3 frames before the blade comes out (`PULL_MUSIC`): the
    sequence player needs 1-7 frames to sound its first note; `gTParty.musicAt` (the beat lights) as before. The
    queue is empty after the drop, so `play_music` starts it at once.
  - *The win*: `fadeout_level_music(90)`, the victory jingle at 130, then `SEQ_E64_PARTY` again in `T_P_OPEN`.
  - *A death in the duel* reloads the level (node 0x0B): the club's music from the first frame again, the retry's
    short intro, the drop on "Back again?", the pull, the hit. *Test bit 15* (straight into the duel) queues the
    fight's sequence over the club's (priority 4 over 0): the fight plays.
  - *Crowd ambience: none.* The vanilla banks have no chatter or glass sample; the nearest (Boo laughs, Ukiki
    chatter, coin tinks) read as SM64's creatures and coins, and Earth 64's own ambience (e64_sound.c, bank 26)
    runs only in the map level and has no crowd either. A new bank was out of scope (ROM below BLOB_ROM).
  - Tests: `temple_music.py` enters the party the normal way (the lodge's altar pushed, down its hole) and checks
    the club's first notes within 45 frames of the area's first, its notes through the intro, the drop with the
    host's line on the screen (`sText`), no level notes from 15 frames after it to the pull, the fight's first notes
    within 4 frames of the blade; with `--record` the output's RMS (club, after the line, the hit) and
    `temple_party.wav` (the entry to 3 s after the pull); then a death in the duel (`party_retry`: the reload, the
    club again, the drop on "Back again?", the next pull). `test_temple.py` st_party: club then drop in the intro.
    Measured (mupen, the box, 2026-12-09): the club's first notes on the area's first frame (after a death: 1 frame
    on), the drop on the line's frame, output RMS club 6733 -> 2 from 0.5 s after the line (the fade and its reverb
    tail are gone in ~0.3 s), the fight's first notes 2 frames before the blade, RMS 4850.
  - The party's "square" and "saw" are bank 18 samples (`chan_setinstr` < 0x80 in encode.mjs), not SM64's synthetic
    waves: `build_synthetic_wave` (the Project64 change, 92f5acc) is not on their path. That change is the same
    periodic copy as before (`samples[o] = samples[o - lim]` for `o` in `lim..63`, `lim` a divisor of 64).
- **The weapon lock**: for the duel the katana is forced (the D-pad is stripped before the weapons' step), so a
  player cannot switch to a gun and skip the swordplay. When it is won (`T_P_OPEN`'s first 40 frames) he gets his
  fists back, as he came in: the wing's fight starts as it did before the duel existed (test_temple checks it; with
  the katana still out, the wing's camera check met a foe between eye and Mario once in 68 samples).
- **The duel's tuning** (2026-12-09: the fight against the host was far too difficult). The rules now:
  - *One attack in flight in the whole room.* A fighter is busy (`attackers()`) while it closes in with the right to
    attack, winds up, strikes, leaps, slams or is open after it (`openT`); `may_attack()`: nobody busy, `ATTACK_GAP`
    (20) frames after the last opening ended, Mario on his feet and not blinking. Wave 1 used to allow two attackers
    (three with a reckless one), the riposte ignored the count, and a guest's answer to a parry came "at once".
  - *Every attack told*: the blade up in `WIND_RAISE` (10) frames and held, the glint at `TELL_AT` (8), the fighter
    planted (it slid ~80 units on during the wind-up); wind-ups 20-22 everywhere (the answer to a parry 9 + 20, the
    host's chained cut 18). A cut into the raised blade is turned aside (`knock` 2) and the
    wind-up goes on; only a cut in its last 2 frames or the swing's first 2 is a clash (both thrown back, the guest
    staggered and open). Before, any earlier cut landed and broke the wind-up: mashing beat every attack.
  - *An opening after every attack*: `G_RECOVER` 48 (guests) / 54 (host, 46 raged), the slam 60 / 50, a clash's
    stagger 24 -- no parries and no attacks while `openT` runs (it outlives a hit: `G_HURT` -> `G_CIRCLE`, still open).
  - *No stunlock*: Mario blinks 45 frames after a hit, at least 30 left when he is back on his feet after any
    knock-back (`knocked()`), and no attack begins meanwhile; a fighter with the right to attack drops it when he goes
    down. A parry (or a cut turned aside) ends Mario's katana combo (`ACT_E64_SLASH` -> `ACT_IDLE`): his buffered
    cuts held him 20-40 frames, through the riposte.
  - *Parries* only on guard (circling / ring / hurt / block), never in an opening; a cut into a parry is parried
    without restarting it (a masher held one host in `G_BLOCK` for 915 parries); `POISE` 3 cuts in a row landed on a
    guard -> the next is parried whichever way he faces (a masher can't pin a fighter in `G_HURT`).
  - *The next wave in the ring is out of the fight*: a cut there does nothing (a sweep once pulled a wave-1 guest in:
    hurt, then circling and attacking beside wave 0, invisible to the "one at a time" count of the wave).
  - *Off the stage*: a circling guest may step off a ledge when Mario is below (`cur_obj_move_standard(78)`; -78
    otherwise): one followed him up on to the stage and circled its edge for ever, out of reach.
  - *Heal before the next wave*: 3 coins from each fallen guest at frame 40 (2 at 140); 90 frames between the
    couples' waves (45), the host's leap 80 frames after the last couple falls (at once before).

  | | before | after |
  |---|---|---|
  | host HP / guests' HP / katana per cut | 10 (rage at 5) / 3 / 1 | 8 (rage at 4) / 3 / 1 |
  | host's cut on Mario | 2 wedges, hard knock-back | 1 wedge, soft knock-back |
  | guest's cut | 1 wedge | 1 wedge |
  | slam / its ring of force | 2 wedges within 170 / 2 wedges anywhere on the floor unless jumped | 1 wedge within 150 / harmless |
  | Mario's blink after a hit | 36 frames | 45, >= 30 after getting up; no attack begins on him |
  | wind-up: first couple / second / host / raged | 17 / 15 / 15 / 12 (reckless -5) | 22 / 20 / 22 / 20 (reckless -0) |
  | sliding on during the wind-up | from 20 at 3 a frame (~80 units) | from 20 at 6 a frame (~40) |
  | the answer to a parry (riposte) | 9 + 8-9 frames, nobody else counted | 9 + 20, only when may_attack(); Mario's combo cut |
  | the host's chain | +1 cut (+2 raged) at 9 (7) frames | none (+1 raged) at 18, only after a miss |
  | the glint (tell) | 8 frames before the strike | frame 8; blade up in 10 frames and held |
  | strike's lunge guests / host | 26 / 30 for 3 frames | 22 / 24 |
  | recovery guests / host | 26 / 18 (parried from frame 10) | 48 / 54 (46 raged), open |
  | cool-down after it | 20 + 0-24 (reckless 8 + 0-24) | 30 + 0-29 (reckless 20 + 0-29) |
  | gap between attacks | 18 frames from the last wind-up's start (8 reckless); up to 3 at once in wave 1 | one at a time, 20 after the last opening |
  | parry on guard: couple 1 / 2 / host (raged) | 0.35 / 0.45 / 0.5 (0.35); the cut after a landed one always | 0.35 / 0.4 / 0.45 (0.4); 4th in a row on guard |
  | cut into a wind-up | lands, breaks it (clash in the last 5 + the swing's first 4) | turned aside (clash in the last 2 + the first 2) |
  | the host's leap | crouch 10, 1 in 70 frames (40 raged) | crouch 24 with a glint, 1 in 150 (90), and for sure when Mario kept out of reach (520) 75 frames or outran his approach (45 frames: `leapNext`, he leaps at the next chance from 250-1400 away, never walks him down); may_attack() |
  | after his slam | 44 (34 raged) | 60 (50), open |
  | after his rage | attacks after 12 frames | 45 + the gap |
  | a guest hurt: thrown back | 22 (host 12) | 12 (host 8) |
  | coins from a fallen guest | 2 at frame 140 | 3 at frame 40 |
  | between waves | 45 frames; the host at once | 90; the host's leap at 80 |

  `tests/n64/emu/party_duel.py ROM OUT --mode avg|mash|leap` (`test_party_duel.py` runs the three side by side, full tier,
  `party_duel` in suite.py's TEMPLE list): the normal way in (the temple door, the lodge's altar pushed, down its
  hole), the whole intro, B at the blade, then the duel with no test bits. *avg*: decides on what it saw 10 game
  frames ago; waits, runs from a raised blade / a parry / the host's leap, goes in on an opening (recover, slam,
  stagger, grief), up to 3 cuts while the fighter reels, backs off, picks up coins when nothing threatens; must win
  with > 4 of 8 wedges. *mash*: toward the nearest fighter, B every 4 frames, no defence; must win. *leap*: avg
  through the couples, then runs from the host (no cuts) until he leaps; his leap and slam must miss -- run three
  times, `--delay 0 / 17 / 45` frames more before the pull (mupen is deterministic for one timing: another timing,
  other dice), all three must draw the leap. Reads the
  fighters from `gObjectPool` (bhvE64tGuest: oTAux = index, oAction, oTimer, oTHp), logs the fight every 300 frames
  and each hit on Mario with the fighters' states 1-24 frames before it. A whole run takes 30-90 s on the test machine.

  | run (mupen, the box) | before | after |
  |---|---|---|
  | avg | LOST in 21.9 s: 0 kills, 8 hits by the first couple | won in 147.7 s, 7/8 left (lowest 6), 6 hits, 1 by the host |
  | mash | won in 49.9 s, 4/8 left (lowest 3), 7 hits (9 wedges), 2 by the host | won in 38.8 s, 6/8 left (lowest 6), 4 hits, 2 by the host |
  | leap | - | the host leapt once at the runner, the slam missed (0 hits in leaps / slams) |
  | leap after the partyfx merge, 3 timings | - | delay 0 / 17 / 45: the host leapt once each, 0 hits by the host, slams missed |

  (The merge changed the timing and the host walked the runner down: 4 cuts, 0 leaps in 130 s. His chase had 90
  frames, and the leap it fell back to needed Mario 380-950 away on the very frame it gave up, a frame later the
  "kept out of reach" count was reset by any distance under 520. Now the chase is 45 frames and its end sets a flag
  (`leapNext`) that stays until he leaps -- or Mario comes back within 250 -- so a player who keeps away always gets
  the leap, telegraphed by the 24-frame crouch, instead of a sword in the back.)

  (The bot is a floor, not a human: it walks off from a standstill, 8 units a frame at first, and its 5 hits by the
  guests came mostly so. Coins brought its power back each time. The old tuning's masher won only because mashing
  broke every wind-up; the patient player could not get past the first couple.)

- **Frame rate** (2026-12-09, after the lean rig, the cuts and `near`): mupen holds 30.0 in the party and 29.8 in
  the duel (`test_temple.py`). ares (`E64_PROF=1 E64_ARES_AREAS=2 ares_temple_fps.py`; bit 16 hides the guests:
  `party_bare*`) is the honest number and is short of 30:

  | View | fps | RSP ms | the same, guests hidden |
  |---|---|---|---|
  | party in / mid / stage (the intro's guests) | 26.8 / 22.9 / 24.6 | 33.6 / 44.9 / 40.3 | |
  | the duel, 3 views | 20.3 / 19.9 / 20.7 | 45.8 / 54.7 / 37.7 | 29.3 / 18.2 / - fps |

  The RSP is the limit: the seven fighters cost ~18 ms of it in view 0 (~10K triangles, ~1.7 us each with their
  vertices); the room itself is over budget in the duel's view 1 (54 ms with no guest drawn). Next steps: a far
  version of each fighter (`GEO_RENDER_RANGE`; ~12 KB more ROM, which BLOB_ROM does not have) or fewer triangles a
  fighter, and the room's costly view.

- **30 fps in ares (2026-12-09)**: measured with `tests/n64/emu/ares_temple_fps.py` (`E64_PROF=1`,
  `E64_ARES_AREAS=2`), then fixed in this order:
  1. **The guard band.** SM64's `init_rcp` sets `gSPClipRatio(FRUSTRATIO_1)` every frame: no guard band, every
     triangle that crosses a screen edge is clipped on the RSP. The world's levels set `E64_CLIP_RATIO` (3) in
     `e64_level.c`; the temple never did. `e64t_geo_room` now appends the four `G_MW_CLIP` words before the room
     (`gE64DebugCam.clipRatio` overrides it for A/B). The room hugging the camera (curtains, floor, lattice) was the
     "54 ms with no fighter" view: 3-6 ms of RSP back in every party view.
  2. **Room culling.** `party.mjs` splits the room into 20 parts (`R.part`); build.mjs writes `t_party_cull[]` (a
     sphere per display list, in the lists' order) and `room_cull()` (e64t_main.c) switches each list's
     `GRAPH_RENDER_ACTIVE` against the view frustum every frame (`gE64DebugCam.skipKinds`: bit 31 culling off, bit k
     list k skipped: `E64_ARES_PARTS`). Lists behind the eye cost their vertices even when every triangle is
     rejected.
  3. **The fighters' far version** (`masque.mjs` `FAR`: 0.6x the sides, a ring less, no straps / studs / filter
     holes; 1893 triangles for all costumes, ~53 KB raw) past `FAR_AT` = 760 units of camera depth. The duel's
     game camera sits ~1150 behind Mario, so the fighters round him are far ones; every cinematic close shot
     (< 500) is the full model. 950 left one view at 25.9 fps.
  4. **The fallen stay** (`TPose.body`): a fighter left lying is drawn as its far version at any distance
     (`GEO_ASM(at, e64t_geo_lod)` before the two `GEO_RENDER_RANGE` trees sets the shared nodes' ranges per rig as
     it is drawn). Seven rigs is the duel's start; the dead never cost more than the living did.

  | View (ares, desktop) | before: fps / RSP ms | after: fps / RSP ms |
  |---|---|---|
  | party in | 23.5 / 21.3 | 30.0 / 17.0 |
  | party mid | 22.4 / 43.1 | 30.0 / 26.7 |
  | party stage | 24.0 / 43.5 | 30.0 / 22.1 |
  | duel 0 (4 samples) | 20.1 / 49.0 | 29.8-30.2 / 22.8-27.7 |
  | duel 1 (4 samples) | 24.1 / 38.5 | 29.9-30.1 / 23.0-32.1 |
  | duel 2 (4 samples) | 20.2 / 49.2 | 29.8-30.4 / 23.9-31.2 |
  | duel re-entered 0 / 1 / 2 (`party_bare*`) | 27.4 / 18.6 / 19.4 | 29.8-30.0 / 29.7-29.9 / 29.0-29.4 |

  (after: runs `final1` and `final2`, `E64_ARES_REPEAT=3`; RSP from `final1`. In `final1` two of the twelve
  repeat samples dipped to 25.2 / 25.5 with low RSP and CPU averages: ares has no healing, the guests beat Mario
  down -- `final2` logs his action and health after each window, all 22 samples there 29.4-30.4. The steps' share,
  one run each: the guard band alone 23.2-27.2 in the duel; + culling + far fighters at 950: 24.5-30; + FAR_AT
  760: 25.9-30; + the room's slimming below: all >= 29.)
  After the sword pull (`final4`, `E64_ARES_REPEAT=1`, machine load ~30): every view
  29.4-30.1 but the duel 2 samples, 28.8 and 28.3 (the repeat, Mario down to 640 hp); `final6` (REPEAT=2) had
  duel 0 / 1 at 29.8-30.2 before the gdb stub dropped -- with the machine at load 35-43 the stub drops most runs.
  `final8` (REPEAT=2, complete): party 30.0-30.2, duel 0 29.8-30.0, duel 1 29.6-30.2, duel 2 30.0-30.2, re-entered
  30.0 / 30.0 / 29.0.
- **The room slimmed** where nothing shows: the lattice's clear 4 m pieces drawn as one beam up to 8 m (710 -> 452
  triangles), bottles as the two faces turned to the room (478 -> 334), the speaker cones and the stools' and
  tables' 1-3 cm feet as flat fans (their rims never seen). 5900 -> 5122 triangles, 8580 -> 7711 vertices.

  How to measure it: the free-running duel views are noisy (who strikes where, the gore in the air); a held eye
  (`E64_ARES_FIX=1`: the game camera frozen through `sCam`, bit 13 keeps the guests off Mario) gives the room's
  cost by group: ~10-12 ms of RSP in the duel views (bar + bottles, the DJ booth and the walls the most).
  `E64_ARES_PCS=N` samples the CPU's PC (where the frame goes: `geo_process_node_and_siblings`, `mtxf_mul`,
  `guMtxF2L` = the rigs' matrices); `E64_ARES_REPEAT=n` samples each duel view n more times. ares' gdb stub drops
  the connection now and then on a loaded machine (ConnectionResetError): run again, fewer PC samples.
  Test bit 16 (guests hidden) does not survive the debug warp's re-entry in `party_bare*`: those views are the duel
  again, all seven drawn.

- **The host's rage and his end, close** (`host_cam` / `host_cam_side` / `room_room`): the eye is put `ang` degrees
  round from where he faces, on the side with more room (walls, curtains, the bar's counter and the four high
  tables with their stools, 1.4 m), pulled in until it is inside. The rage (`G_RAGE`, 100 frames, immune; the
  boss plate hidden): low and wide off his front, laughing, arms up (head back only 18 degrees: the horse's face
  still to the eye); then three-quarters at his eye as he levels the blade. The finale: the last blow side on,
  then his face as he kneels ("So this is how the dance ends...", the plate gone at frame 40), 56-62 degrees off
  his facing so Mario is never the foreground. At the cut both are moved off the tables (3.6 m: he falls his length
  back) and off the walls (3.4 m of `room_room`): he never lies under a stool.
- **The broken dance floor** (`props.mjs` buildPanel, 1128 triangles, ~30 KB raw): shards round a crater, sunk
  towards the impact; a glow plane under them; light shafts (xlu, vertex alpha 200 -> 0) out of the hole and every
  crack; a pale disc of light spilled over the floor (2.6 m); seven glowing fissures (dark rim, flat glowing seam,
  3-5 m, forks) with a light curtain standing out of their first metres; floor chips, debris. It grows in three
  blows (0.35 / 0.65 / 1.0, small dirt chips, no mist: the mist whited out the frame), seen from 6 m up on the
  dance floor's edge. The decal ribbons were invisible at first: kit.mjs `quad` has no `flip` (the option was
  silently ignored) and they faced down -- wind a floor decal so (B-A)x(C-A) points up.
- **Gore** (2026-12-09: the scene may be very gory): the fallen are never removed (coins still come out of
  them at frame 40 since the duel's retune, 140 before), pools 2.4-3.1x and spreading over 110 frames, 9 of them; every hit also throws a splat onto
  the floor behind the guest (a felling blow two), 26 splats kept. Nothing is cleaned up for the crack: it reads on
  top of the blood.
- **The sword pull** (2026-12-09: Mario really grabs the sword, the blade fixed in his hand): his arms
  take two poses solved with Shoggoth's `tools/shoggoth/katana_poses.py` over `MARIO_ANIM_PICK_UP_LIGHT_OBJ` frame
  10 (square on his feet, knees bent): the brace, bent over the hilt (grip (12, -12, 34) from the right shoulder,
  lean 50: right fist 59 up, 38 before him), and the heave (grip (12, 0, 30), lean 10: 71 up, 22 before him), the
  left fist on the grip 12 over the right. `e64_weapons.c` `gE64KtPull` / `gE64KtPullT` (0 brace .. 1 heave)
  blends them; the party drives it: the brace to frame 10, tugs (0.12 +- 0.12) and a shake shared by him and the
  blade to the heave at 32, then straightening up to 44, the blade rising with his fists; then KP_RAISE. His fists'
  grip points are measured where they are drawn (`e64_weapons_part_drawn` for joints 7 / 11 ->
  `gE64KtFist`, `get_pos_from_transform_mtx` against the camera); each frame he steps (gain 0.5, at most 60) so
  the right fist is on the blade's axis, and the blade's height follows the fist (`HILT_Y` 73 = the grip by the
  guard). The floor blade stands 14 deep (`SWORD_SINK`) so the braced fists close on its grip without pushing it
  down. Check: `TEMPLE_PULLLOOK=1` in the temple test: side and front shots at pull frames
  and walking with it, the fists logged -- right fist within ~3 of the axis through the pull.
  Grab-heavy's last frame (Shoggoth's KP_PULL body) leans him back: his face to the ceiling, a leg forward
  hiding the blade from the front. Mario's reach is ~36: he can never stand further than ~38 from the hilt.
- **The bloody katana** (`gE64KtBlood`, resident: e64_weapons.c draws `kt_blood_dl[level]` after the katana,
  `base/tools/katana_blood.py` -> `model/katana_blood.inc.c`): unlit dark red bands over both edge faces of the
  blade, 1.5 units off it, from the edge toward the ridges; level 1 the last stretch to the tip, each level further
  toward the guard (4 levels, <= 60 triangles). The temple raises it on every bloody katana hit (`t_blood_burst`,
  `lastHitKind == E64_HIT_KATANA`); a new level (`e64_weapons_level_init`) cleans it. 16 samples a face: F3DEX2's
  32-vertex buffer.
- **The floor blade leans** 14 deg away from Mario about its grip as he braces (`PULL_TILT`, the sword faces him:
  a positive pitch tips an SM64 object's top toward its facing), straightening in the heave; the brace pose is solved
  for that blade (grip (12, -12, 36), blade (0, -0.97, 0.24), lean 55: the right fist 40 before him). Its point is
  out from his belly, not under it.
- **The host's levelled sabre** (`pose_level`): the sabre sits across the fist, forward with the arm hanging, so
  arm + forearm pitch turns it -- the arm raised forward (-84 / -6) pointed it at the ceiling. No wrist: the blade
  points at Mario only with the forearm turned about its own axis. Solved on the rig's maths (SM64 zxy joints, row
  vectors, the child first; the sabre along (0, 0.24, 0.97) in the fist): a high guard -- the arm up (-150, -60, 0),
  the forearm twisted 120 -- the fist over his head, the point 27 deg down along his line, at Mario. TEST_LINEUP
  pose 7 shows candidates side by side (`PARTY_LEVEL=1 tests/base/party_costumes.py`). Its close-ups are shot from
  his left (`sP.camSide = 1`, the eye toward his local +x), the free arm's side: from the room-picked side the raised
  arm crossed his face.
- **Test bit 16 (the guests hidden)** never hid them: `cur_obj_update` sets GRAPH_RENDER_ACTIVE again after the
  behaviour for any object with OBJ_FLAG_COMPUTE_DIST_TO_MARIO and not ACTIVE_FROM_AFAR (inside its drawing
  distance). The guests' hit blink was dead code for the same reason (removed: the fight was reviewed without it).
  The test path now sets ACTIVE_FROM_AFAR while hidden.
- **The pit's sheet-mode checks**: the idol wakes when Mario is within 15 m (z < idol z + 1500 = -100); the test
  aimed him at (0, 0) and only crossed the line on his run's overshoot -- from rest (TEMPLE_SHEET: the dressing shots
  first) he stopped at z ~0. He now walks to (0, -400).

Lessons:
- **The far guests were broken for every player and no test saw it (fixed 2026-12-09)**: build.mjs's far version
  skipped a `near` strap with a `return` placed after its costume switch had pushed `GEO_OPEN_NODE` -- 8 nodes left
  open in `t_guest_geo`, so in the far tree the rest of each fighter nested under the wrong joints (limbs and bodies
  flung, floating). The far tree is drawn past 1300 units of camera depth: the normal walk-in's camera. Every review
  shot was a close-up (near tree), and the pose checks read the TPose angles, which were right. Now: the skip comes
  before any node opens, build.mjs throws on an unbalanced rig, `tests/base/test_geo_rigs.py` (suite, no emulator)
  checks every temple layout's balance and that the far tree's joints nest exactly as the near tree's, and
  `tests/n64/emu/party_entry.py` walks in the normal way (door, altar, hole) with shots in Glide64mk2 / GLideN64
  (`box_batch.sh entry:GFX:ROM`, ROMs from `gen_lsj.sh`). Review shots must include the player's own camera.
- **`DEG()` saturates past +-180**: `(s16) (x * 65536.0f / 360.0f)` with x = -210 is an out-of-range float -> s16,
  which GCC folds to -32768, not 150 degrees: the solver's raw angles threw the left fist 16 under the grip. Write
  new rows wrapped into [-180, 180). The existing katana_poses.h rows (RAISE, the cuts, the spin's -203) carry the
  same saturation -- in Shoggoth too (same macro), so they match the reference look and were left alone.
- **Screenshots lag the camera by a frame or two**: write `sCam` (`cam_at`) and wait 3 frames before the shot, or
  the picture is the previous camera's (the "side" shots were the last "front" ones).
- When the tests run on another machine, copy `out/tests/party_shots/` back after each run: stale shots from the
  previous run look like the new build and are not.
- Never trust a review shot that matches the last change too badly or too well: check its mtime.
- `awake()`-style test helpers that rewrite Mario's action reset `actionTimer` every frame: an attack that keys
  off it never gets past frame 1 (the katana cut never sounded). Wake him once, then leave him alone.
- `pgrep -f NAME` in a wait loop matches its own command line when NAME is in it: it never ends, and it holds the
  tree's build lock (every build waits). Use a pid file.
- Hold a cinematic camera through `sCam` for shots; Mario out of the frame (`set_pos`) each frame or he walks in.
- The warp's fade hides the party intro's first ~60 frames: the kiss shot runs 100 frames (`INTRO_DROP`), or the
  player never sees it.
- mupen's frame counts do not see the RSP: the duel read 29.8 there and 18-21 in ares with the first models.
  Measure actors in ares (`E64_PROF=1`) before calling a scene done.
- The guests are kept in front of the bar's counter (x <= 1030): the host once leapt behind it and the duel's
  test stalled there with Mario stuck behind the counter.
- Judge a fight's difficulty with a scripted player that has a human's reaction (decide on the state 10 frames old)
  and a masher, both played start to finish with no test bits (`party_duel.py`). test_temple's duel heals Mario every
  frame and only shows the fight runs; it said nothing about whether it can be won.
- SM64's walk starts at 8 units a frame (`set_mario_action_moving` caps the start at 8) and needs ~14 frames to cover
  200: from 10 frames of reaction a 20-frame wind-up is the least a runner can get out of. Jumping clears a cut too
  (the strike checks |dy| < 140), but a normal player runs.
- A fighter state that a hit can re-enter (`go(g, G_BLOCK)` from inside G_BLOCK, `G_HURT` from inside G_HURT) never
  ends under a masher: count such loops (parries 915 in one run) before calling a fight fair.
- An attack the player cannot leave is unavoidable however long its tell: check what Mario is locked in (the
  katana's buffered chain, ~16-23 frames a cut) when the answer comes.

## The lodge and the ward played as a player (QA pass, 2026-12-09)

`tests/base/tqa_play.py ROM OUT [--record]` (suite `temple_qa`, with `temple_col_lint.py`; `TQA_ONLY=ward` starts in the ward by the debug warp).
It walks in from outside the temple door with no test bits and plays like a person: reactions read from 10 (+-2)
frames ago, no frame-perfect inputs. `PLAYER=avg` punches into a foe's windup when close, else runs from it;
`PLAYER=masher` walks at the nearest foe and punches. It logs every sound request (the `sSoundRequests` ring),
seq player 0, health, foes, subtitles and Mario's state every frame (`OUT/tqa_log.json`), and with `--record`
writes one WAV per area (dumpaudio). Only the party's finale is skipped (its state written: its own room,
covered by test_temple.py).

What it found, and the fix for each (each has its check in tqa_play.py):

- **Lodge, no goal.** Nothing told the player what to do, and the "scrape marks" the push text pointed at were not
  in the model. Now a line on the entrance's release ("The altar has scraped the floor before... push it.") and six
  dark grooves with light scuffs east of the altar (`lodge.mjs`, materials `scrape` / `scuff`).
- **Lodge, wrong faces silent.** Only the west face answered; the other three were a dead wall. And the "this way?"
  answer for a push from the west side facing elsewhere fired only when `gTFrame % 90 == 1` (a 36-frame push
  missed it). Now any push on any face that is not an eastward push gets QUIET_POUND1 + "It won't budge this way.
  The scrape marks run east..." at most every 75 frames.
- **Lodge, early fall.** Mario pushing walks behind the altar onto the bared strip of the hole and fell in at ~55
  units, before the jingle and the line. The altar now carries a lid (`sAltarLid`, a floor quad behind its west face
  loaded with its own collision for that frame) until the shaft is open AND he has stopped pushing for 12 frames (or
  the altar is at its stop). ALTAR_MAX 240 -> 150: at 240 he ended past the hole's east rim and teetered.
- **Ledge grabs in the shafts.** SM64 ledge-grabs any rim his wall check meets while falling: the party's panel
  shaft (after an off-centre ground pound) and the altar's west face (at its stop the face stands over the hole's
  east rim; his 50-unit wall radius reached it from the walk's leftover speed and he climbed back onto the altar).
  `shaft_no_ledge()` (first thing in `t_mario_before`): in the lodge's shaft he is kept 55 off the altar's face with no
  forward speed while falling; a ledge action within 70 of an open shaft (y -60..130) is turned back into a freefall
  at the shaft's centre. The panel break also centres him (+-25) with no speed.
- **Ward soft-lock after a death.** `enemiesLeft` was counted up by every foe's init and never reset: after a death
  reload it read 14-22 with the room empty, and the bookcase answered "the guards are still about" forever. Now
  `t_wing_update` recounts the standing foes every frame, and `kills` (the quicker tells after 4) resets with the room.
- **Ward too hard for an average player.** Three tells overlapped in the corridor: avg players lost 3-4 tries out
  of 5, the masher 1-2 deaths. An attack token (`e64t_foes.c` `sToken`): one foe winds up and strikes at a time,
  20 frames' breath before the next may take it, the rest hold just out of reach and step back when he comes in (a
  waiting foe parked at his shoulder stood between him and the camera: test_temple.py's framing check). The token
  alone made an idle Mario die faster (master's overlapping strikes were swallowed by one invincibility window;
  staggered ones all land), which broke test_temple_moloch's "alive 15 s after a death reload": the foes now also
  leave him be while he stands at the wing's door (within 250 of the entry, first 20 s of the room), on the first
  entrance and after a death: time to read the line and look down the hall.
- **The strike never did 2.** `obj_set_hitbox` copies `damageOrCoinValue` (and the interact type, health, loot) only
  on its first call (OBJ_FLAG_30): changing the static hitbox's damage per action did nothing, every touch hurt 1 --
  a foe walking or recovering as much as its blow. 28 of an average player's 35 hurts were such bumps. Now
  `oDamageOrCoinValue` is written every frame: only a strike hurts (the agent's punch 1, the guard's staff 2), any
  bump is a 0-damage shove. (With the agent's punch at 2 an average player still lost 4 tries of 5: its lunge, 32 a
  frame for 8 frames, outruns a step back; the bots' runs are in out/tests/tqa/v7*, v8*.) (Any object that changes its damage by state needs the same.)
- **A death keeps the foes already down.** A player who died with one foe standing faced all six again.
  `gE64Temple.wingDown` (a bit per anchor, bit 31 "died in here") survives the reload when his health ran out in the
  wing. Not an overlay static: a death reloads the whole level, the overlay is unpacked again and its statics start
  over (the first try with a static did nothing). (`t_wing_enter`,
  called by the manager's init: the room's first object, so before the foes'. Not "a life less": SM64 takes the life
  in the death exit, after the reload);
  a fresh entrance and the bookcase opening clear it.
- **Bots and bedrooms.** A foe's shove can leave Mario in a bedroom; a straight walk to the bookcase from there is a
  wall. test_temple.py and tqa_play.py leave through the doorway (rooms at x -1100 / 0 / 1100, doorways 300 wide)
  and tqa_play.py tries a random way round furniture when stuck. (The test machine's disk filled up during these runs:
  a "No space left" in a log fails tests at random; `TQA_RECORD=0` for the ward-only batches.)
- **Tells a person can read.** With the strike really at 2, an average player (10-frame reactions) lost 4 tries of 5:
  the agent's 14-frame windup (10 after 4 kills) left 2-4 frames to act. Windups now 20 (agent) / 26 (guard), no
  speed-up after kills. The windup is also heard now (agent: ACTION_THROW, guard: ACTION_SPIN; GENERAL_SHORT_STAR, tried first, carries SOUND_LOWER_BACKGROUND_MUSIC and ducked the music at every guard windup),
  not only seen: a foe off screen behind him wound up silently.
- **Blood in the bedrooms.** Gibs, wall and floor splats and pools could land in the bedrooms and on the beds.
  `bedroom(z)` (|z| > 310 in the wing) stops all of them there (the content rule: nothing on the ward beds); the
  check scans splat / pool objects after the fight.
- **The plane's refusal vs a line.** "No plane in here." only showed when no subtitle was up, so L during the
  lodge's new hint answered with a buzz alone (test_temple_moloch). It now cuts in on any line but a cinematic's
  (letterbox / held camera) and the line comes back for what it had left (`sResumeS`, e64t_main.c).
- **The fall was silent.** The fall warp now plays SOUND_MARIO_WAAAOOOW.
- **Camera while pushing.** The room camera stayed on the far side and the altar hid him: `room_cam` now swings
  behind him while `MARIO_UNKNOWN_31` is set on the ground.
- **Collision lint** (`tests/base/temple_col_lint.py`, offline, 2 s): the lodge nook's west wall was wound to face
  the void (walk-through from inside); fixed in `lodge.mjs`.

Traps in the tool: SM64's sound ring is reset by `sound_reset` on an area change (resync when the gap is > 96, or
120 fake TERRAIN_JUMP entries appear); `M64_ELF` must be the box's own ELF path; a bot that stops "within 60" of a
block's face often stands on its corner, where SM64 reports no wall (walk to the face's middle).
