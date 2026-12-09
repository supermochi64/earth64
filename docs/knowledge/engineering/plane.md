# The plane (Dec 2026)

Since 2026-12-07 (branch `jet`) the plane is a grey camo VTOL attack jet (our own design: no real type, no
insignia); the UI still calls it PLANE. The prop plane it replaced is described in git history.

Code: `base/src/earth64/e64_plane.c` / `.h` (the physics, Mario in it, spawning, the camera, the HUD, the geo layout),
the model `base/tools/plane_model.mjs` → `model/plane_model.inc.c`, its fonts `tools/hud_fonts/build_hud_fonts.py` →
`e64_planefont.inc.h`, the sounds in `e64_sound.c` (`synth_sounds.py`: `jet`, `stall`), the spots
`web/js/n64/planes.js` (blob header 0x98). Tests: `tests/base/test_plane.py` (in `run_all.sh`),
`tests/n64/emu/plane_world.py` (a world: the flight + the streaming speed), `tests/world/plane_hud_shots.py`,
`tests/n64/emu/ares_plane_fps.py`, `tests/n64/emu/ares_plane_high.py` (ares at 150–400 m: fps, the view's state,
shots), `tests/n64/emu/plane_avoid.py` (the assist's look-ahead), `tests/n64/emu/plane_spot_takeoff.py` (a level's spot:
board, take off, climb out), `tests/world/plane_airfield.py` (the first spot on a real runway), `tests/world/jet_shots.py` + `jet_sheet.py` (the jet's
contact sheet from mupen: parked views, take-off, chase, bank, cockpit, afterburner, low over the city),
`tests/n64/emu/ares_plane_cost.py` (the plane's own RSP / CPU cost; `--parked` for a clean A/B).

## Controls

| | on the ground | in the air |
|---|---|---|
| stick | steer (and the rudder) | pitch (pull back: nose up) and roll |
| A / B | throttle up (the lever stays) / down; B also brakes | throttle up / down |
| C-left / C-right | steer | rudder |
| C-up / C-down | chase / cockpit view; look back while held | same |
| R | assisted controls on / off | same |
| Z | get out (stopped) | hold ~10 frames: bail out |
| L or D-pad up (on foot) | a plane where it fits (below), Mario in it | the same, 400+ units up: it comes flying |
| B by a parked plane's cockpit | "Get in" | |
| pause menu: CALL A PLANE (4th line, only when L would call one now) | the same as L | |

Assist (on by default, for kids): the stick asks for a bank (≤ 50°) and a climb (≤ 27°) and the plane flies to them and
levels itself when let go; it never stalls (the nose goes down near the stall speed), it rotates on the take-off run by
itself and climbs out to 450 units, it flares near the ground (the sink limited to a gentle touch-down), and an
upside-down plane rolls back. Off: rates (free rolls and loops), a real stall (the nose drops and wobbles).

**Look-ahead (assist, manned).** `avoid()` probes the tops (`find_floor` from above the ceiling) along the velocity at
6, 12, 20, 30, 44, 64, 90 frames ahead, plus 4 side probes (±35°, 25 and 50 frames). Each frame: one near probe (the
three nearest, alternating lateral offsets 0 / ±360, the worst kept) plus one of the rest, so a full sweep takes 8
frames. A top counts when it stands 250+ over the ground reference and the path would not clear it by 320: the climb
asked for grows (more for near ones, ≤ 0x1C00, ≤ 0x600 near the stall) and is held 12 frames; when a wall is too steep
to climb over (climb > 0x1000, or near and slow) the plane banks (0x3000) to the side whose probes are lower and climbs
at most 0x900 while turning. `gE64PlaneAvoids` counts the frames it steered. Measured (`plane_avoid.py`, Midtown 1:1,
8 headings x 240 frames hands off): 100 m up 1 hit assisted vs 5 off; 40 m up (deep in the canyon) 11 vs 46.

**Take-off and climb-out (bug A-013, Dec 2026).** Hallstatt's lakeside jet lifted off, the look-ahead banked it 67°
at take-off speed, then at the north border the soft wall turned it the short way -- into the mountain and the
houses on its slope. Now:
- *Just off the ground* (< 120 frames in the air and slower than V_STALL + 35 or under 600 up) the look-ahead never
  banks: it climbs straight, up to 22° with the throttle open.
- *Climb-out:* hands off after a take-off (`sClimbOut`) the jet climbs on at 10°, 20° once fast, until 600 over the
  tallest top (`sTopY`, capped 1500 under the ceiling); the stick pushed or turned, or a landing, ends it.
- *Which way round:* `pick_side()` scans both sides wide (rays 30°-120° off the heading, a turn's circle out, and
  the far end of the turn's own arc -- radius 18 x speed, measured: Paris 1550 at 85 -- 150°, 180° and one radius on
  back: 19 floor probes, once a turn; beyond the border counts as a wall; the rays alone missed a tower beside a
  U-turn off the border, the arc alone steered worse low in Midtown: plane_avoid 11 vs 41 hits at 40 m) and sums how far the tops stand over the jet; the look-ahead's
  turn and the border's turn both go to the lower side (the border before: always the short way). A fast jet
  out-climbs more before it turns (up to 31° instead of 22°) and climbs up to 22° in the turn (was 12°).
- *The border turns earlier when fast:* the soft wall starts `max(2500, 45 x speed)` inside the edge, and turns at the
  full rate from half way (at 130 units a frame the jet ground along the edge).
- *A blocked take-off run is broken off* (`run_blocked()`, assisted only, throttle open, > 20 k units a frame): one
  probe a frame along the run, from 400 out to 3000 k past the lift-off; something higher than the wheels take
  (150 + 1 in 8) before it, or than the climb-out clears (150 + 1 in 4.5) after it, brakes the jet to a stop and shows
  "B Blocked ahead". A probe from before a turn of the nose (> 5.6°) does not count.
`tests/n64/emu/plane_spots_all.py ROM OUT` runs plane_spot_takeoff.py for every spot of a ROM (headless, ~3 s a spot);
`world.py` runs it in the gen step (`planeSpots`; the report marks **FAIL (plane spot)**). The lift-off counts once
the jet is in the air *and* 150 over the ground (an Amsterdam run hopped over a canal bridge's 50-unit hump at 29 units
a frame: `hops` in takeoff.json), and hits count from the start of the run. Dec 2026, all 9 world-suite places
(suite11): 34 spots, all pass; Midtown, Corcovado and Shinjuku park none (no direction has a safe climb-out).

## How it flies (units a frame, 30 fps; 1 unit = 1 cm at mpu 0.01)

- The body is a basis (fwd, up, left) turned by the controls each frame and re-orthonormalised; the renderer's angles
  come from it (`pitch + = nose down`, `roll = atan2s(up.y, left.y)`). Banked turns are coordinated: the whole plane
  turns about the world's up by `TURN_RATE x left.y`.
- Speed is energy: `+ THRUST x throttle − drag (THRUST / V_LEVEL² x v²) − G_PATH x fwd.y`, so climbing costs speed and
  diving gives it. V_STALL 46, rotate 54, level top 196 (~212 km/h at 1:1), never-exceed 250 (THRUST 0.95, TURN_RATE 0x180,
  assisted climb / dive ≤ 30°; the jet's numbers, the prop plane had 136 / 178 / 0.62 / 0x150 / 27°).
- The flight path lags the nose (`dir += (fwd − dir) x 0.22`: weight), lift ∝ (v / V_STALL)² caps at 1, the missing
  lift becomes a sink (eased) up to 30.
- Shrunk maps (mpu > 0.01) scale every speed by k = 0.01 / mpu (min 0.35): Manhattan (mpu 0.025) flies ~0.4 x in
  units so it covers the same real distance per second.
- Ground: ground_at = the floor or a water surface (water is ground: floats). A touch-down at vy ≥ −17, bank < 35°,
  pitch > −17° is a landing; harder or on a wing bounces (set level, half the speed, crash sound, a shake). Walls are
  probed at the nose, the tail, both tips and the middle (`find_wall_collisions`): a hard hit mirrors the path off the
  wall and loses 45 %; a graze scrapes. Ceilings (bridges) push down. Nothing kills.
- Limits: a soft ceiling (see below), the border (a soft turn back over max(2500, 45 x speed) units, to the open side;
  a level without a
  border uses its halfExtent − 900), and a last-resort restore (no floor under the plane at all: back to the last safe
  spot, turned around - vanilla would warp Mario to his death if his seat were over nothing).

**The height ceiling.** From the blob's tallest building: the spot table (v2) carries `topY` (the highest building or
landmark top) and `groundY` (the median building foot); the ceiling is `max(150 m, 1.5 x (topY − groundY))` (≤ 45000
units) over the ground reference, and never above y 28000 absolute (an eye past 32768 would overflow the s15.16
matrices). Old blobs (v1: no tops) get 150 m. Midtown 1:1 with its landmarks: tallest 440 m → capped at y 28000 ≈ 429 m
over the start. The nose is pushed down over the last 1500.

**The view from high up** (`view_update`, run by the level's frustum function `geo_e64_view` every frame). `gE64View`
(e64_plane.h: `h k fogNearU fogFarU lodDrop near far fogN fogF`) follows the camera's height over the ground (eased).
Fog positions (0..1000) are linear in 1 / distance: `pos = 500 (A − B / d + 1)`, so a fog that starts late is narrow
and a narrow range overflows the RSP's fog multiplier (everything turns the fog colour). On the ground the blob's fog
stands (994 / 999: ~9000..16800 units). Up high: the fog starts only past the farthest point of the streamed window
(`sqrt(h² + (0.9 df)²)`), is complete 1.6 x further (≤ 56000), and near grows so the range stays as wide as the
ground's (`zn = w / (1000 (1/dn − 1/df))`, ≤ 450 in the cockpit, ≤ 1250 in the chase from 350 m: the camera is ~3000
over the plane then). Far = 1.15 x the fog's end, up to 65000: `GraphNodePerspective.far` is read as a u16 in
`rendering_graph_node.c` and past 32767 the projection is scaled by 0.5 (the clip w stays inside s15.16).
`e64_level.c` takes the fog from `e64_view_fog` and measures the LOD / view distances from `lodDrop` (0.85 h) below the
eye: the window is drawn as far out as on foot. **What the plane cannot show:** the world streams a window of ~±200 m
around the camera at 1:1; beyond it is the far layer (e64_cworld.c): from 150 m up the window's edge is
in sight. The chase camera looks down more the higher it is (~35° at 150 m, ~50° at 250 m, ~75° from 350 m with the
plane in the middle) so the screen is mostly the window; the cockpit looks at the horizon (the far layer's skyline).
gE64View is the hook for the far layer (its fog distances in units, `k` = how much further than on the ground).

## Mario

The plane reuses the car's action (`ACT_E64_DRIVE`) and hooks: `e64_car_drive` hands over to `e64_plane_act` while
`e64_plane_aboard()`, likewise the camera, the HUD, the per-frame step, the world shift and the level init. No decomp
file changed for it (except `sm64.ld`, below). In flight Mario sits at the seat (local 0, 100, 4) with the plane's
angles, hitbox 220 (he collects coins flying through them), `peakHeight` follows him (no fall damage ever).

Bail-out: a sky dive (MARIO_ANIM_DIVE, terminal −58, the stick moves him relative to the camera); ~400 units over the
ground he becomes vanilla's ACT_DIVE (a belly slide on landing; into water: freefall) with peakHeight = his height. The
empty plane flies on: assisted level, throttle 0, a gentle spiral down (−0x900 climb, 0x0C00 bank) until it lands and
stops; out of the collision window it is deleted and comes back at its spot.

## Spawning

Not world-tracked objects: e64_plane.c spawns its own (≤ 6) from the spot table every 8 frames when Mario is within
~16000 units and the spot's collision is loaded (floor within 600 of the spot's y), and deletes a parked one beyond
19000 (it returns to its spot later). The summoned one (BPARAM2 0) is reused.

`planes.js` picks ≤ 4 spots: runways (aeroway lines: an end, facing along it) > taxiways / aprons > open ground
(landcover park / grass / fields / sand…, plazas: the longest clear line from a grid of points) > drivable roads ≥ 6 m
(each straight segment from either end) > the clearest point near the spawn (always at least one plane). "Clear" is a
raster (cell ≥ 100 units): buildings, water, trees, landmarks, steep cells (> 1 in 6) and the border are blocked; a
chamfer distance field gives every cell its distance to the nearest obstacle, and the run goes on while it stays ≥ 420
(the half span) and the ground stays within 120 + 6 % of the start's height. A spot needs a run ≥ 2600 k. Spots are
4000 apart and 900 from the spawn.

Climb-out (Dec 2026, reworked for bug A-013): a `top` raster (ground, water, building tops, and every other collision
triangle of the level standing over its ground: props, hedges, rocks, car models, railings, trunks, landmark shapes,
bridge decks -- `obstacles` from level.js; and the drivable car objects, which are not in the collision list --
`solids`, 260 round, 180 high: an Amsterdam road spot stood in one and never moved; a wall-like triangle where its footprint crosses a cell and it reaches 60 over the ground -- a
planter's rim stops the wheels (a floor 70-120 over them), benches pass under --, a floor-like one where its own plane is 150 over the ground) gives every direction a corridor: from the lift-off point (LIFT: 2500 k on land, 3000 k
on water, measured below) the path rises 1 in 6; the corridor (±360 for the wings) ends where something stands above
the path + 3 m, at the border's soft wall (2500 inside the edge: the base turns the jet there) or at 14000 k + 6000.
It must reach LIFT + 2500 k, and where it ends the jet must be able to turn: on one side the whole turn (the arc
of radius 1400 k and 2000 k, 30°-180° round, then 1000 k and 2500 k on back: the base's `pick_side()` arc) must
stand lower than the jet then (the path, capped at the climb-out's end 600 over the
tallest top, climbing on 1 in 6 in the turn). Directions that fail are dropped (the log counts them: "N directions
without a safe climb-out (M of them: no turn at its end)"). The fallback near the spawn (kind 5) is parked only when
it passes too: a level with no safe take-off gets **no** parked plane (L calls one; the world suite notes "no parked
plane"). Spots score `min(run, 2 x good) / good + 1.6 x corridor share`.
Water (lakes, rivers, not channels) is a spot kind of its own (6, between taxiways and open ground): the
spot's y is the water level, the plane floats, and Mario boards from swimming at the surface (220 tolerance). The base
spawns a water spot's plane on the water when the water there is within 200 of the spot's y (a deep lake's bed lies
far below: before A-013 such a spot never got its plane).

Measured take-offs (plane_spot_takeoff.py, assisted, full throttle, Dec 2026): lift-off after 1678 units on land at
k 0.75 (Hallstatt), 1829-1948 at ~0.9 (Paris), 1890 (Midtown), 2234-2237 at 1 (Amsterdam, Rio); on water 1959 at
0.75, 2790 at 1. The base's own estimate (run_blocked) is (V_ROTATE + 8)² / 1.8 k.

Real airfield check: `out/scenes/plane_airfield` (Bad Vöslau, `tools/fetch_scene.mjs`, 3 runways): the first spot is
a runway spot 0.0 m off the centre line, 0° off its heading, a 446 m run (`plane_airfield.py` PASS); the take-off from
it (`plane_spot_takeoff.py`) boards, lifts off and climbs out with no hit. The aeroway data: `vectortiles.js` reads the OpenMapTiles `aeroway` layer,
`osm.js` asks Overpass for aeroway runway / taxiway / apron, `features.js` → `scene.aeroways`.

## Calling it: room for the jet (A-006)

L (D-pad up, the pause panel's CALL A PLANE) never puts the jet into anything (`e64_plane_room.c`). Its hull is 7
boxes over the mesh (`gE64PlaneHull`: gear and belly, fuselage, tail skid, nose, fins, wings, tailplanes; local x
across, y up from the wheels' ground, z to the nose; the wheels' lowest 25 units are left out so they can stand on the
ground) plus a 24-unit margin (not below). A pose is clear when no level triangle (pending world shifts paid) and no
solid object's triangle (every `OBJ_LIST_SURFACE` object with collision, posed from its own data whether loaded or
not: cars, traffic, other jets; the called jet itself left out) cuts a box (separating axes), and on the ground the
three wheels have ground under them (none over a drop of 70+). The search, in this order:

1. Mario's spot: his facing, then 22.5° steps both ways (16 headings);
2. rings of spots 260 / 520 / 800 units around him (the slot nearest his facing first), each on ground within 300 of
   his and in his sight (a ray at the cockpit's height), 9 headings (±90° of his facing: the jet is about as long
   behind as in front);
3. the sky: over the highest floor or water within 700 of him (+140; higher by 360 twice if even that is cut), 16
   headings, with a clear 2400-unit run ahead: the jet comes flying, as the call in the air does. Old towns' lanes are
   narrower than its wings (Hallstatt's spawn: nowhere on the ground within 1200), so in town it mostly comes this way;
4. nothing: "No room here" (L button, grey) for 2.5 s and the buzz.

It runs a budget a frame (2600: surfaces looked at + triangles tested; a spot's triangles are gathered once, ≤ 320,
for all its headings): 1 frame when his spot fits, 6-10 frames to the sky in Hallstatt's lanes. `gE64Plane.room`
(0xB4: 1 looking, 2 on the ground, 3 none, 4 flying in), `roomFrames` 0xB8, `roomPos` 0xBC, `roomYaw` 0xC8.

`tests/n64/emu/jet_room.py ROM OUT` calls it at five Hallstatt spots from the bug audit and at tight ones (lanes 240-330
wide, under a roof, by and on the parked car, 27° slopes, the lake's edge, the pause panel's call) and checks each jet
with its own test: the real mesh (body, gear, canopy and the moving parts at their hinges) cut into 20-unit cubes
against every collision triangle in RAM, when it was put there and (on the ground) again once the cars around it are
loaded. `--old` runs a ROM from before (its jets are only checked where they stand).

## The model, the code and where they live

`base/tools/plane_model.mjs` (node) writes `model/plane_model.inc.c`; `--json FILE` also dumps every triangle (part,
vertices, colours, uv) for `base/tools/jet_preview.py`, a numpy software render (front 3/4, side, top, rear, low,
chase; `--flame`, `--noz DEG`, `--lod`) to judge the shape without a ROM build.

1865 triangles in all, ~1640 drawn in flight (gear up, the cold nozzle face off): body 1172, gear 212 (nose leg + two
mains with doors), canopy frame 48, two all-moving tailplanes 34 each, rudder 16 (one list, drawn twice), aileron 15
(one list, drawn twice), front / rear lift nozzles 72 each (one list, both sides), the hot / cold nozzle face 12, the
canopy glass 96 (XLU), the afterburner flame 70 (XLU). LOD past 2800 units: 480 triangles (`GEO_RENDER_RANGE`) plus
the frame, the glass, the gear and the flame. **The chase view's model** (`E64_PLANE_MID_RANGE` 950 .. 2800, A-007): the
hero model's fuselage, wings, nozzle, cockpit, markings and lights (`e64_plane_mid_dl`, 542, textured) plus the far
model's intakes, fins and stores (`e64_plane_mid2_dl`, 250, plain), the moving parts as before: ~1300 triangles in
flight instead of ~1640. The chase camera sits 1150+ behind, the boarding camera 700 (the hero model). Preview:
`jet_preview.py JSON OUT --mid`.

- **Shape:** a 12-point fuselage loft from a pointed radome (z 566) to the nozzle (z −432, y 158, r 40), a cockpit
  dip under a bubble canopy (9 rings), D-shaped side intakes with a lip and a dark mouth, 10° anhedral swept wings
  (leading edge 30 → −184 from x 50 to the tip at 320) with an airfoil thickness, twin canted (16°) fins, a pylon pair
  per wing (a rocket pod at x 136, an olive missile at 236) and white wingtip missiles, a seat with a headrest,
  warning triangles, nav lights (red left, green right, white tail), four lift nozzles (visual only).
- **Paint:** grey (120, 127, 133) with a sine-noise camo of darker greys and a lighter belly on downward faces,
  a dark anti-glare panel ahead of the canopy, a dark radome tip, steel at the nozzle; vertex-colour baked sun like
  the car. `UNLIT` materials (glow, nav lights, the cold nozzle) skip the lighting.
- **Texture:** one 32x32 I4 panel-line tile (`e64_plane_panel_tex`, 512 bytes, wrap) on the body: 2-cycle with fog,
  `TEXEL0 x SHADE`; 3 units a texel, uv per loft along its arc ('z' / 'x' / 'y' modes, flipped with the winding).
  The LOD is untextured.
- **Glass and flame:** 1-cycle without fog (with fog the second cycle replaces the shade alpha), `G_RM_AA_ZB_XLU_SURF`,
  no culling. The glass's colour is a dark blue-grey plus a white specular streak; alpha 84–210.
- **Moving parts** (only for the flown plane; GEO_ASM `geo_e64_plane_part` writes a rotation node's `rotation[]` in
  SM64 angle units): the tailplanes (pitch 0.6 x elevator ± 0.3 x aileron: tailerons), the rudders (yaw), the ailerons
  (∓), the lift nozzles (0x2C00 down parked / slow, 0x1000 rolling fast, in the air 0x4000 x clamp((120 − v) / 60)).
  The fin cant and the wing anhedral are fixed `GEO_ROTATION_NODE`s (degrees!) between the translate and the moving
  node, so each part is modelled flat about its own hinge. `geo_e64_plane_show` cases: 0 the gear (retracts 20 frames
  after lift-off over 320 up, comes down below 260 when sinking or slow), 1 hot or cold nozzle face (spool > 0.25),
  2 the glass and 4 the canopy frame (both hidden in the cockpit view), 3 the flame: an `alloc_display_list` with a
  `guScale` push (width and length from `sFlame`: 0.25 + 0.55 x throttle, up to +0.6 more past 0.85, a random flicker).
  The ASM sets its layer bits in `node->flags` (flame: transparent).
- **The seat** is unchanged for the `chars` branch: Mario sits at local (0, 100, 4).
- Collision: four boxes (fuselage front, the middle with the intakes, the tail, the wing slab −310..310 at y 150..186).
  Mario stands on the wing; walk-under is blocked by the wing's underside as a ceiling.
- ~55 KB of model data (it was ~20 KB): e64_plane.o is ~125 KB of text + data (was ~72 KB), all in the engine segment.

**Main segment full → engine segment.** `_mainSegmentRomEnd` was 0xfbb70 of the 1 MB IPL3 copies. `sm64.ld` excludes
`*e64_plane*.o` from the main segment's `src/earth64*.o` rules and adds `src/earth64/e64_plane*.o` to the engine
segment (`.text`, `.data*`, `.rodata*`, `.bss*`), which `load_engine_code_segment` DMAs with no size limit. With the
Expansion Pak the framebuffers and the main pool start after it, so it costs pool RAM. e64_plane.o was 27.5 KB code +
44.8 KB rodata (model ~20 KB, fonts 24 KB) + 19.8 KB bss (the HUD's recorded lists) = ~92 KB; with the jet ~145 KB
(+53 KB, the model).

## HUD

The car's dial with `plane = 1` (300 km/h scale, the shift LEDs show the throttle, no gear badge) plus, in the plane's
fonts (PUI / PSMALL, registered as E64F_EXT0 / EXT1): a compass ribbon top centre (recorded once, slid by a matrix
under a scissor; the heading's three figures live), an attitude ball over the dial (rim and scale recorded, the sky /
ground split live: ~40 vertices), the altitude in metres over the start's ground with a climb / sink arrow, a slim
throttle bar left of the dial, "STALL" pulsing red in the middle, the prompts (Throttle, Get out, Bail out, Assist
on/off). km/h = speed x 30 x 3.6 x mpu.

**Cockpit dashboard** (cockpit view, flying): instead of the dial a dark panel across the bottom with a grey coaming, four
bezelled gauges (airspeed with green / yellow arcs and a red line at the plane's V_NE, the attitude ball with bank
ticks and the plane symbol, the altimeter, the climb / sink needle), the throttle lever in its slot on the right, a
centre stick (`dash_stick`) leaning with the controls, and a green conformal head-up display on a glass combiner over
the coaming (`dash_hud`: centre (160, 97.6), 3.87 px a degree = the cockpit FOV, so its lines lie on the real
horizon): a pitch ladder every 10°, the boresight W, the flight-path marker. The still parts are recorded once (`sDashGfx`), the needles, ball, knob and yoke
are live. No text on it: at 320x240 it could not be read. `gE64PlaneDashTicks` times it.

## Camera

Chase: behind the flight path (70 % path, 30 % nose, eased), 1150 + 3.2 v back, 320 + 0.5 v up, looking ahead; the
horizon tilts with 45 % of the bank through `gLakituState.keyDanceRoll` (its sign: −roll); FOV 50 + 0.06 x min(v, 200). Pulled in
by `e64_ray_clear_distance` (walls) and kept 90 over the floor. High up it rises and looks down (above). Cockpit (C-up): the pilot's eyes (0, 254, 30)
looking at (0, 166, 900) (pitched down so the nose and the HUD show), full roll, FOV 62, Mario, the glass and the
canopy frame hidden. Sky dive: behind and above him.

## Measured (2026-12-07)

- **Streaming at speed** (`plane_world.py`, mupen, Midtown world at 1:1, straight legs through the middle 600–2400 units
  up, the speed forced): 60, 90, 120, 150, 180, 250, 350, 500 units a frame all keep the near chunks in (the longest
  wait 1–2 frames, waiting in 0.5–2 % of the frames; 8192-unit regions rebase every ~45 frames at 180). The plane's own
  top is 178 (V_NE at 1:1), so the world cap `E64_PLANE_WORLD_CAP` is 180 (= no limit) and only the adaptive brake
  stays: more than 3 near chunks missing pull the cap down to 62 % (recovering 0.4 % a frame). mupen's DMA is
  instantaneous: re-measure in ares if the page sizes grow.
- **Frame rate** (`ares_plane_fps.py`, ares, Midtown with street life): cruise 29.1, bank 28.6, turn 26.9, climb 26.4,
  level 28.6, low over the roofs 28.9, cockpit 28.7 (on foot at the spawn: 30.0). The HUD (the dial + the plane's)
  costs ~1.8 ms a frame.
- **Size:** e64_plane.o in the engine segment ~92 KB RAM (27.5 KB code, 44.8 KB data, 19.8 KB bss); the main segment
  grew ~3.5 KB (hooks, sound, HUD kit). Sound samples +6 KB ADPCM.
- **High up** (`ares_plane_high.py`, ares, Midtown 1:1 with the landmark-aware ceiling, heading 30°): 150 m 20.8 fps,
  250 m 21.8, 350 m 20.9, 400 m 24.9, cockpit at 400 m 24.8; no crash, the view's near / far / fog as designed
  (e.g. 350 m: near 625, far 64400, fog 993 / 999 = ~38000..56000 units). After the near-pass work (below, "Frame
  rate high up"), same test, 2 runs before / 4 after (it flies on: each run measures other places): 150 m 22.0 ->
  24.0-26.9, 250 m 21.8-24.2 -> 22.9-25.4, 350 m 20.2 -> 21.1-29.8, 400 m 23.2-24.1 -> 28.6-29.7, cockpit 27.0-28.5 ->
  26.1-28.8. `ares_plane_fps.py` on the same base before that work: cruise 25.5, bank 24.0, turn 22.0, climb 28.4, level
  26.8, low 24.9, cockpit 24.8 (lower than the numbers above: the world grew since).
- Midtown at 1:1 is a canyon: below the 300 m towers walls throw the plane about (10 hits on the scripted world flight);
  climb before turning.

## Frame rate in flight (A-007, 2026-12-08)

Target: ares, Hallstatt (`out/a007c/hallstatt.z64`, the worst place found), 29 fps mean / 27 min in flight. **Not
reached.** Measured with `ares_plane_fps.py ROM OUT --held` (9 fixed views: the jet held over the spawn at 4 headings,
2 heights, banked, cockpit; `E64_VIEWS` picks some) and the flown plan (no `--held`); SM64's profiler (logic, render,
RSP ms of the last frame, 8 frames averaged), `gE64CullTicks` / `gE64CullN` (the culling's parts).

| | held mean / min | flown plan mean / min |
|---|---|---|
| before (the base at 2d7fb1e) | 21.2 / 19.8 | 22.6 / 20.0 |
| after | 22.9 / 20.0 | 26.3 / 22.8 (cruise 25.6, bank 22.8, turn 25.0, climb 29.4, cockpit 29.0) |

The held views' CPU (logic + render) went from 35-38 ms to 29-36 ms; the RSP stays at 35-44 ms in the views over the
town (s_3500 and s_cockpit, looking at the lake, ~28-30: 30 fps). 30 fps needs both under 33.3 ms (they run in
parallel), so the RSP is what holds it at 20 now. Kind skips (`--skip`, n_1200 / e_1200, RSP ms saved): buildings
b/bs/bd/bt 3.8 / 4.6, q/l/sky/gf 4.1 / 1.5, terrain hi tiles `h` 1.9 / 3.1, ground `g` 0.7 / 0.5 -- the cost is spread
over everything in view; the jet itself ~6 (now ~4), the plane HUD ~1, the radar < 1. A nearer fog in flight
(`sFlyFogK`, a test switch, 1 = off) gave only 2-5 ms at 0.65 (and a hazy town): not used.

What was done (all flight-only or output-identical on foot):
- **The prefetch's scan spread over 4 frames in flight** (`stream_update`, `PREFETCH_SPREAD`): every page's distance
  each frame was ~2.4 ms; now ~0.8. The last complete scan's list is asked for each frame (a world's stale slot pages
  skipped). `gE64CullOff` bit 32: the old one-frame scan.
- **The level's chunks per layer counted once** (`cull_chunks`; reset when a level loads, `sGroupsGen`): ~1 ms a frame.
- **Groups wholly in view**: their chunks are no longer read in the group loop (the draw pass reads them once, and
  checks the layer's list and the test camera's kinds there).
- **The flight LOD from lower down**: `sLodH0` / `sLodH1` 400 / 2400 -> 150 / 1200 (the chase view over the roofs is
  ~1200 up: the factor was still 0.82 there, now 0.5). RSP -2..-5 ms in the low views; a few roof props go sooner.
- **The jet's chase model** (above): RSP ~-2 ms, CPU ~-0.5.
- **The townsfolk's reach x the flight LOD** (`e64_life.c`, at least half): fewer drawn from the air.

Measuring notes:
- One held view's RSP varies by +-3 ms between runs (streaming state, the flame's flicker): compare several views
  and repeat.
- Timed parts include whatever preempts them (the audio thread): `cullp`'s "sets" stays ~7 ms though the chunk loops
  are ~1.2 and the draw pass ~1 -- most of the rest is the audio thread, not the group tests. `gE64CullTicks[4..7]` and
  `gE64CullN` are published at the end of `cull_chunks` (read mid-frame they were partial: "0 drawn").
- ares' GDB PC sampling is by host time: FPU-heavy code (cull_set) looks far hotter than it is on the N64.
- The ares process dies now and then under memory pressure (`ConnectionResetError` in the script): run again.
- Test switches: `gE64PlaneOff` (1 the jet not drawn, 2 no plane HUD, 4 no look-ahead), `sLodK` / `sLodH0` /
  `sLodH1` / `sLodDropK` / `sFlyFogK` (`--poke NAME=F`), `gE64Map+0x38` = 1 no radar (`--pokei NAME+OFF=I`),
  `--skip MASK` (chunk kinds), `--pcs N` + `E64_PCLINE=func` (PC samples, by 32-byte bucket without line info),
  `E64_VIEWS`.

### 2026-12-08: shadows, parked vehicles, vertex runs

Same tools; "before" = the ROMs as generated at the start of this pass (`hallstatt.z64`, `midtown.z64`, base with
the first pass), "after" = base g12 spliced into the same scenes regenerated with the vertex runs (`blob.js`), the weapons
merged in. ares, held views mean / min, flown plan mean / min:

| | Hallstatt held | Hallstatt flown | Manhattan midtown held | Manhattan midtown flown |
|---|---|---|---|---|
| before | 22.3 / 20.0 | 26.0 / 22.0 | 23.5 / 19.8 | 25.7 / 22.4 |
| after | 25.2 / 20.0 (g8: 26.1 / 23.9) | 27.7 / 25.8 | 27.1 / 20.0 | 26.8 / 25.0 |

**Target (29 / 27) not reached.** The CPU is now 27-30 ms in the town views (was 34-37). The RSP is still 35-40 ms over
Hallstatt's roofs and 29-35 over Midtown, and it holds those views at 20-24 fps. A view whose RSP pushes it to 20 fps
also reads ~5 ms more CPU (the audio thread preempts more per game frame), so e_1200 / e_bank flip between
~29 and ~35 ms CPU from run to run.

Where the time went (held views, `gE64GeoTicks` spans, `E64_VARIANTS` A/B):
- **Shadows were ~6 ms of CPU in flight.** `find_floor` is ~100 us a call in ares (it scans the cell's whole floor list
  for the highest floor). A 9-vertex shadow is 11 calls, and coins, cars and parked jets all have one. Now
  (`e64_shadow_skip`) a small object's shadow is left out farther than 40 x its size from the camera (a coin's at
  2000: a few pixels). The pilot's shadow is the one under the jet low down: the jet's own fades out 600 up. It stays,
  but in flight it is a 4-vertex circle on the floor's plane (`e64_shadow_type`: 2 calls instead of 11; keeping the
  9-vertex one cost 1.5-3 ms).
- **Objects in view were ~6 ms of RSP** (`gE64GeoOff` 16): parked jets in the middle model (~1300 + 212 gear
  triangles each) and parked cars in their full model. In flight a parked jet is drawn from its far model beyond 1400
  and without its gear beyond 4500 view depth (`geo_e64_plane_lod`: a GEO_ASM before the render ranges sets their
  distances per object). A parked car uses its far model from 1300 (`geo_e64_car_lod`). On foot nothing changes.
- **Vertex runs** (`blob.js` emitDisplayList): consecutive single-batch draws without box tests share one G_VTX, so
  Hallstatt's h tiles need 2008 vertex loads instead of 7051 and g needs 1086 instead of 2445; dlsim draws the same.
  ares showed no clear RSP change: the vertex loads were not the cost.
- **What the chunk RSP is**: per-kind skips (`gE64DebugCam.skipKinds`, e_1200): b 6.2, h 4.6, bf 3.4, gf 3.3, g 1.2
  ms. In n_1200 the same skips add up to well under the chunks' ~20 ms (each skip saves 1-3), which looks like fill /
  RDP time behind them. By the cost model (`cam_cost.mjs --ms`, which now applies the flight LOD and FOV) n_1200 sends
  5322 triangles, 9904 vertices and 560 texture loads (~12 us each in ares). The texture loads are the largest single
  lever left: each building / h-tile draw loads its own texture and TLUT. Sharing them across chunks, or one palette
  per kind, is generator work not done here.
- Pulling the b -> bf switch nearer (`cam_cost --lkv`) gains little: the b chunks right under the jet stay.
- The flown plan now sets test bit 8: since the crash work it hit a Midtown tower and blew up mid-run.

Test switches added: `gE64GeoOff` (1 no sky, 2 no life, 4 no shadows, 8 the flight shadow rules off, 16 no objects
but Mario and the jet), `gE64GeoTicks[8]` (sky, chunks, life, crash, objects, sky..objects, shadows ms, objects
drawn), `gE64GeoObjs[32]` (the objects drawn last frame), `gE64FloorCalls` / `gE64FloorTicks` (find_floor,
cumulative), `gE64PlaneOff` 8 (the pilot not drawn); `ares_plane_fps.py` reports them as geo / floor / objs / cam, and
`E64_VARIANTS="name:SYM[+OFF]=I,...;..."` measures each held view once per set of pokes.

## The jet (2026-12-07): sound, measurements

**Sound.** `E64_SND_JET` (was `E64_SND_PROP`; the same bank slot, sfx 20, `14_jet.aiff`): `synth_sounds.py jet()` a
1 s exactly periodic loop at 16 kHz -- a 2100 Hz turbine whine with beating partials and harmonics, a 350 Hz fan buzz,
roar noise shaped to loop, a crackle envelope. `plane_tick` (e64_sound.c): pitch 0.62 + 0.5 x throttle + min(v / 600,
0.18), spooling slowly (0.025 up, 0.015 down), volume 0.32 + 0.28 x throttle on CH_ENG_LO; the roar is the road-noise
sample on CH_ENG_HI (0.3 throttle² + 0.3 wind, pitch 0.55 + 0.35 roar + 0.3 wind). No starter sound: the spool starts
at 0.25.

**Measured** (Midtown 5x5 world spliced on the base: `out/jet/splice.py` pattern -- pad the base z64 to 0x900000
with 0xff, append the world ROM from 0x900000, copy the ELF to `<rom>.elf`):

- `plane_world.py` (mupen): PASS, max streaming speed 350 (250 u/f: longest wait 2 frames, 1.5 %, 25.8 fps); take-off,
  cruise 184 km/h, landing; 12 wall hits in the Midtown canyon (as before: climb before turning).
- `ares_plane_fps.py` old -> jet: cruise 20.0 -> 20.2, bank 19.9 -> 19.7, turn 24.6 -> 20.3, climb 29.8 -> 20.0, level
  30.0 -> 20.1, low 25.2 -> 25.2, cockpit 19.8 -> 20.3. Not an A/B: the faster jet is somewhere else at each sample
  (climb / level: 16-17 chunks in view for the old plane, 56-80 for the jet); both are CPU-bound (~38 ms CPU) by the
  world.
- `ares_plane_high.py` (jet): 150 m 26.2, 250 m 28.0, 350 m 28.6, 400 m 27.8, cockpit 25.1 (mean 27.1).
- `ares_plane_cost.py` (new: the plane's own cost; flown, so again not the same place): chase without the world RSP
  10.9 -> 13.5 ms, cockpit 14.7 -> 15.9 ms. `--parked`: the plane summoned at the spawn, the debug camera at three
  fixed spots 1500 back / 520 up (behind, 3/4 rear, front), old -> jet: RSP without the world 7.6 -> 10.3,
  7.4 -> 10.0, 9.4 -> 11.6 ms (the jet costs ~2.3-2.7 ms more RSP than the prop plane's ~2 ms), CPU +0.3-0.6 ms
  (the geo nodes); fps unchanged with the world (19.5-20.2 both: the spawn is CPU-bound at 34-37 ms), without it
  29.8 -> 28.5 / 27.5 behind (the CPU sits at 30-31 ms, the extra half ms tips frames over).
- `plane_spot_takeoff.py` on Midtown spots 0-2: both planes board, take off and then touch a tower climbing out
  (FAIL for both, 1-3 hits; the jet is higher at the check: agl ~2000 vs ~1000). The test is for level spots (the
  airfield); generating that level ROM needs more than the 4 GB scope (node killed, 137).


Where the frame goes (ares, Midtown 1:1, the plane held over one spot: `ares_plane_high.py` flies on, so each altitude
is a different place; a held plane gives repeatable A/B numbers). SM64 overlaps the CPU of frame N with the RSP of
frame N-1: a frame is ~max(CPU, RSP) rounded up to whole VIs, so either side past ~31-32 ms costs frames.

| held, 1:1 Midtown | RSP ms | CPU ms (logic / render) | fps |
|---|---|---|---|
| ground (before -> after) | 25.1 -> 26.5 | 28.0 (7.1 / 20.8) -> 26.2 (7.2 / 18.9) | 29.6 -> 30.2 |
| 150 m | 34.0 -> 32.0 | 29.2 -> 25.7 | 27.5 -> 30.0 |
| 250 m | 43.7 -> 40.4 | 30.3 -> 26.5 | 22.2 -> 24.4 |
| 400 m | 55 -> 51 | 35 -> 28 | 18.5 -> 19.5 |

- **The CPU** was near the limit everywhere (the ground too): `cull_chunks` took ~13 ms a frame. Of that, walking all
  25 slots' chunk tables to count the chunks per layer (only to size the layer lists) cost 3.4 ms, and the prefetch's
  walk over all ~1800 page boxes 1.5-2 ms. Now the layer counts and the page box of each slot are made when its region
  arrives (`slot_info`, from `e64_world_slot_loaded`) and the prefetch skips slots whose pages all lie beyond
  PREFETCH from the focus: cull_chunks 13.3 -> 8.7 ms on the ground, 15.6 -> 10-12 ms high up.
- **The RSP** high up is the window itself in its far tiers: per-kind skips (`gE64DebugCam.skipKinds`) at 400 m:
  bf (far buildings) ~18 ms, gf (far ground) ~10 ms, b ~10 ms, landmarks' mid tier ~4 ms, everything that is not a
  chunk ~15-16 ms (13.4 on the ground: the plane 2.1, Mario 1.3, the radar ~0; the rest the HUD, sky, life, objects).
  The far tiers are already the cheapest data in the window; from 250 m the whole lowered-eye patch (radius ~19000
  units around the point 0.15 h above the ground) is on screen.
- **Tier switches from the real eye** (`E64_LOD_TRUE` 26 in e64_level.c): `lodDrop` measured *every* limit from 0.85 h
  lower, so full facades (b), the near ground (h, g), props and dressing were drawn under a plane 150-400 m up. Limits
  up to 26 x 256 units now use the real eye (as on foot at the same distance: invisible), the far tiers' outer limits
  (79) and the longer single tiers (water / quays 30, far trees 30 / 48, landmarks 36+) keep the lowered eye. A near /
  far pair shares one switch value, so the rule (by value, not by kind) keeps both sides on the same eye: no gap, no
  double draw. Saves 1-4 ms RSP high up and culls whole near-tier groups on the CPU. Shots A/B: no visible change.
- **Banked views** (rollScreen, the plane's keyDanceRoll): the frustum test now turns with the screen (it did not:
  the corners of a banked view could lose chunks).
- Tried and dropped: a box-vs-frustum test after the sphere (tall tower boxes): the extra chunks it culled were off
  screen anyway (their CULLDL blocks already rejected them) -- no RSP change, +1.3 ms CPU at 150 m, +5 ms at 400 m.
  A group wholly in view and range now passes its chunks without their own tests (`inside`): small (~0.5 ms).
- **Still slow, not in the near pass:** (1) in motion the logic rises from ~7 to 11-17 ms on the frames the world's
  collision regions are built (`col_service`: LOAD_BUDGET 300 triangles a frame cost ~7 ms in ares) -- the main
  loss at 150-250 m in `ares_plane_high.py`; (2) from 250 m the far tiers of the visible window cost 22-35 ms of RSP
  on top of ~15 ms of non-chunk work: 30 fps there needs coarser data for the far tier seen from above (an aerial tier:
  untextured building boxes, merged ground), a smaller drawn patch with the fog closing on its edge, or less fixed RSP.
- Tools: `gE64CullOff` (bits switch each refinement off for A/B), `gE64CullTicks` (cull_chunks' parts in osGetCount
  ticks, plus groups / chunks tested). Tick spans include preemption by the audio thread: compare totals, not parts.

## The crash (2026-12-08)

Crashing the jet into the ground or a building sets off a huge explosion, the camera shows it cinematically, and
then Mario is dead. `e64_plane.c` decides, `e64_plane_boom.c` (engine segment, like
every `e64_plane*.o`) draws and times it.

**What is fatal** (only while Mario flies it, `MS_FLY`; the empty jet coasting down, the sky dive, taxiing are never):
- the ground, a roof or the water (`touch_down`): sinking faster than max(1.6 x LAND_VY, 34 x sScale) units a frame,
  or a dive steeper than 34° (`climb < −0x1800`) above 60 x sScale, or on a wing (|bank| > 67°) above 50 x sScale
  while sinking. Below that it is a landing (≤ 17) or the old bounce (17-34: test_crash checks a 10° touch-down at 120
  still bounces);
- a wall (`plane_walls`): the speed into it > 40 x sScale (~15° off the wall at full speed) in the air, > 60 x sScale
  rolling (a head-on hit on the take-off run). Glancing hits still scrape or bounce off as before (until Dec 9 2026: see "No being repelled").
- `E64Plane.test` bit 3 turns it off (the hits bounce as before): plane_avoid's unassisted runs count every hit.

**Then** (`boom_begin`, after the step that hit): the jet object is deleted (`untrack`: its spot gets a new one later),
`mstate = MS_BOOM`, Mario hidden at the impact (on the ground in front of a wall), out of reach (`invincTimer`), still
in `ACT_E64_DRIVE` so `e64_plane_act` keeps calling `boom_act`. At explosion frame 84 `level_trigger_warp(m,
WARP_OP_DEATH)`: SM64's own death (the Bowser fade, a life lost, the respawn at the spawn, or the game over). Fired
again only if no warp came of it after 150 frames (another warp under way). `e64_plane_level_init` resets everything.
`E64Plane.booms` (0xCC) counts them; `gE64Boom` (e64_plane.h) is the test-readable state (frames, at, kind, strength,
quads drawn, its tick's CPU time, the display-list pool left, the death frame).

**The look.** SM64's own textures, nothing copied: found once through the display lists that set them (the first
`G_SETTIMG` in `flame_seg3_dl_*`, `burn_smoke_seg4_dl_04022070`; segments 3 and 4 are always loaded). Up to 120
parts, billboards batched 8 quads to a vertex load:
- the core: the blast's light, a 12-sided shaded disc (white-hot centre, yellow ring at half the radius, orange rim at
  alpha 0), drawn over the fire with **no depth test** (it is light: the roof it sits in never cuts it). First it was
  SM64's explosion frames 0-1: RGBA16 has a 1-bit alpha, so at ~600 px the 32x32 silhouette read as a blocky square,
  and the z-buffer cut its bottom straight along the roof (review of the first sheet);
- ~25 fire balls: the burn smoke's IA16 billows x a shade ramp by age - white-yellow, orange, red, sooty brown, grey:
  the fire turns into the smoke. (SM64's explosion frames are mostly grey smoke: as fire balls they looked olive; and a
  `T + T x S` combine wraps past 1 on the N64 - blue rims. Keep combines ≤ 1: `(1 − T) S + T` or `T x S`.)
- black smoke puffs rising in a column (~3 s), sparks (untextured streaks), 18 tumbling grey plates (6 trailing fire,
  then smoke), 6 flames standing on the ground after 0.5 s, a scorch (opaque-decal layer: under the fire) on the ground
  and on the wall it hit; a full-screen white flash over 8 frames; a camera shake over 26.
- Fire and smoke billboards are turned in the view's plane (each its own angle, slowly spinning): unturned, the
  overlapping quads lined up into a square cluster.
- Billboards are pulled towards the eye by 0.8 x their size and kept a third out of the ground (the z-buffer otherwise
  slices them along the roof they stand in).
- **The flat bottom edge (fixed Dec 9 2026, the promo's tower-crash shot):** a big billboard still reached under the
  street or into the wall it hit, and the z-buffer cut the fireball straight along them (a hard horizontal bottom, a
  vertical edge along a house front). `quad()` (in the transparent list, `sPull`) now slides each fire / smoke /
  flame billboard along the rays from the eye - all four corners by one factor, so it stays flat and parallel to the
  view: on the screen exactly the same, only nearer - until all of it is in front of the ground under the impact
  (+44: kerbs) and of the wall's plane (+36), never nearer than the near plane + 60. Each part also stays out of the
  wall (mirrored out of it, what rolls at it spreads along it): the fireball hugs the wall, rounded.
- **The dark blobs along its bottom** were SM64's hit particles: `crash_fx` spawned the triangle and ground-pound star
  spawners at the nose on the fatal step (the step-up stop on the ground calls both), and they lay black in the fire.
  `crash_fx` skips them when the hit is fatal (sound and shake stay).
- The fire's ramp ends in smoke: red → sooty brown (k 0.56) → grey (62) with the alpha easing off from 0.45; the
  smoke puffs are grey 40-72 (were 26-54, a murky brown-black blob late in the boom).
- Review runs: `tests/n64/emu/boom_look.py OUT --where street|high --cam game|street` (Club Quarters' north wall in
  midtown, ~3 m or 70 m up; `--base-dir` + `--elf` for another base's ROM, a before / after).
- Three `GEO_ASM`s in `e64_level.c`'s area geo (opaque: the plates; opaque decal: the scorch; transparent: the rest),
  each list putting the layer's render mode and 1-cycle back at its end (test_crash walks the frames with dlstate.py:
  no leaks).
- **Bug found on the way:** the batch's pending quads must go out before any state change (combine, render mode) - 
  flushed later they drew with the next state (the black smoke came out white).

**The HUD in the cinematic**: from the impact to the respawn only the lives, coins and stars (`e64_plane_cinematic()`:
the plane HUD returns at once without the instruments' 8-frame fade, `e64_map.c` skips the radar). test_crash reads the
HUD's element boxes every explosion frame from 3 on.

**The clock.** The effect's own time runs at half speed for the first 24 frames (the slow motion), back to normal by
36. Fire for the first ~16 clock frames, smoke until 150, the wreck's flames from 14.

**The camera** (`e64_boom_camera`, from `plane_camera` while `MS_BOOM`): a cut side on, 2100 out and 650 up, at
whichever of 8 angles 50-135° off the approach's chase view is clear (`e64_ray_clear_distance`, once: the first try
was 40° off, and the shots barely showed a cut); then an orbit of 48 angle units a frame, pulling back to 3000 and up
to 1300 (eased over 90 frames), the focus rising with the smoke (+700), FOV
50 → 44; pulled in front of any wall each frame. test_crash: the first view 74-102° off the chase view,
distance 2100-3000, height 690-1290, ~0.35 rad of orbit before the warp.

**The sound**: sound.md "The crash" (samples 22 boom, 23 fire; synthesised, seeded).

**Measured.** mupen (test map): ≤ 109 quads, the tick ≤ 0.63 ms, the display-list pool never under 66 KB free; the
level pool after the respawn as before. ares, Hallstatt (`tests/n64/emu/ares_crash_fps.py`): the dive 19.4 fps, the
explosion mean 19.8 / min 18.5 (the flight's own rate: it costs nothing visible), RSP ≤ 34 ms, tick ≤ 0.54 ms, pool
≥ 26 KB free. Shots: `tests/world/jet_crash_shots.py ROM OUT [--gfx gliden64|glide64] [--wall]` (1280x960; GLideN64,
Glide64mk2 and ares look the same).

**Tests.** `tests/base/test_crash.py` (in run_all.sh): a hard touch-down bounces; a 40° dive and a level hit on
building D's wall blow up (kind 0 / 1, at the wall's face), the parts drawn, the tick cheap, the pool, the render
state, the cinematic camera, the death warp, a life lost, back at the spawn with no plane state left; bit 3 bounces.

### The jet against cars (Dec 9 2026, evening)

The jet passed through parked and stopped cars: `plane_walls`' probes sit 150-170 up, the cars' collision is 64-86
tall. Now `plane_cars` (e64_plane.c, after `plane_walls` each step) tests the hull's boxes (`gE64PlaneHull`) against
every solid car's box (212 x 464 x 86; a 2D separating-axis test in the jet's frame plus the heights) from
`e64_car_list` (e64_car.c: the parked `bhvE64Car`s not driven, the traffic `bhvE64Traffic`s, none in the air):

- **< 4 units a frame (a crawl):** stopped at it, backed out of it, speed 0 (a soft thud).
- **4-18 (a slow roll):** it shoves the car out of the hull's way (`e64_car_shove`, a little turn), the jet slows
  (x0.82 a frame of contact), a thud (`E64_CAR_EV_CRASH` 45 + 2 x speed, once per 12 frames) and a small shake.
- **>= 18, or in the air at a car's height:** the car is thrown (`e64_car_fling`: along the jet's way at 0.9 x its
  speed, up 18 + speed / 2, tumbling) -- `crash_fx` (the crash sound, shake, puffs). Flown by Mario, faster than
  WALL_FATAL_GROUND (30) on the ground or at all in the air, the jet blows up too (`fatal`, kind 0 at the car); else
  it slows x0.7.
- **The wreck:** `oE64CarWreck` (object field 0x1D) 1 while it flies (`e64_car_wreck_step`: gravity, walls, bounces
  with a pound and dust, no collision loaded), 2 at rest -- on its wheels or its roof (roll snapped, lifted 86), solid
  again where it lies, no getting in. A traffic car hit is off its way for good (`update_car` skips it; the others
  stop behind it, then ghost round it).
- Tests: `gE64PlaneCarHits[3]` (stops, shoves, throws), `gE64PlaneCarLast`; test_planekill runs C1-C4 on the test
  map's red car (crawl stops, slow roll shoves, 25 throws it +109 up and 400 along to lie as a wreck with a crash
  heard, in the air at its height a hit). Recorded (dumpaudio, RMS over the 0.5 s after vs before): the throw +6.1 dB (peak 0.998), the shove +2.8 dB (peak 0.74 vs 0.46).

### Into a tower: the wall camera (Dec 9 2026, evening)

The tower crash has to read at a glance: the jet hits the tower and explodes. The orbit round the impact (2100 out, 650 up) showed a fireball against the sky, the tower
unseen. Now a crash into a wall (kind 1, normal |y| < 0.7) is filmed by the **wall camera** (e64_plane_boom.c):

- **Before the hit.** `plane_camera` (e64_plane.c) casts a ray from the nose along the path each flown frame (fatal
  hits possible, >20 units a frame): `max(900, speed x 20)` ahead. If it meets a wall the jet would blow up on (into
  speed > 2 x WALL_FATAL), the camera goes to the wall spot at once (`e64_boom_precam`): the last ~0.5 s are the jet
  flying into the tower, the focus between the jet and the impact. `gE64RaySurf` (e64_car.c) is the surface the ray
  stopped at. If the jet turns away, the chase camera eases back.
- **The spot.** `wall_cam_pick`: 4800 units (~57 m) out from the impact, 25 / 39 / 11 / 56 / 73 / 0 / 90 degrees off
  the normal, the jet's approach side first (it is seen flying in); 15 % of the distance below the impact (looking
  up at it and the tower over it; never under the street). The first spot with a clear ray wins, else the clearest
  (pulled in to what is clear, >= 1700).
- **The boom keeps it** (no cut): it drifts back 14 % and up with the smoke; the focus climbs the facade. The shake
  is added before the wall test (it shook the camera into a narrow street's wall). FOV 56.
- **The facade bursts.** The fire and smoke are 1.4x (`sBig`), 8 more fireballs spread along the wall, 18 pieces
  of the wall (concrete, glass: K_PIECE var 3/4) blown out and falling down its face, 26 big sparks (22-38 units:
  visible from 57 m). The wall's scorch glows orange-hot for the first ~2 s, then is a black scorch.
- BOOM_PARTS 160 (was 120). The real tower runs (boom_look.py, Glide64mk2) peak at 157 quads, >= 27.8 KB of the pool
  free, never starved.
- `gE64Boom.precam` (0x30: frames the camera showed the jet flying in) and `.wallCam` (0x34) for the tests;
  test_crash's wall case checks the wall camera (out >1500, drifting back and up), the ground cases keep the orbit.

## Lessons

- XLU lists that rely on shade alpha (glass, flame) must be 1-cycle without fog: in 2-cycle fog mode the fog's
  blender cycle takes the alpha and the glass turns opaque.
- `GEO_ROTATION_NODE` takes degrees; a GEO_ASM writing `rotation[]` writes SM64 angle units (0x10000 a turn). A fixed
  rotation node (fin cant, wing anhedral) under the hinge's translate lets the moving part be modelled flat.
- The debug camera's bit 2 hides Mario; for shots of the plane with him in it use `on = 1 | 4` (no HUD).
- Shots of a held plane (pinning `pos` from a script) must also restore the basis (dir 0x10, fwd 0x80, up 0x8C,
  left 0x98): the test stick still turns it, and the take-off after it veered into a building.
- Comparing two models by flying them is no A/B (the faster one is elsewhere): park both at the spawn and put the debug
  camera at fixed spots (`ares_plane_cost.py --parked`).

- Comma-list hinge macros (`#define HINGE 0, 151, −350`) do not expand before a macro's argument count is checked:
  `GEO_TRANSLATE_NODE(l, HINGE)` fails; an indirection (`#define GEO_TRANSLATE_NODE_V(l, xyz) GEO_TRANSLATE_NODE(l, xyz)`)
  works.
- A GEO_ASM's returned list is appended in the node's own layer: set `node->flags` layer bits before returning (blades
  opaque, the blur disc transparent).
- The harness's button bits (`harness.py`: A 0x80) differ from SM64's (A 0x8000): the plane's test inputs take SM64's.
- Walking under the wing is blocked (its underside is a ceiling at y 80 < Mario's 160): the "Get in" zone reaches ahead
  of the wing's leading edge and onto the wing.
- An object farther than 32768 units from the camera overflows the fixed-point matrix: `guMtxF2L`'s float-to-int
  conversion traps (a floating-point exception: the game thread stops, the audio plays on). With the far plane past
  32767 that happened at 250 m; `obj_is_in_view` (rendering_graph_node.c) now skips objects with any translation
  ≥ 32000 (and NaN).
- `M64_ELF` must be absolute for `run_all.sh` (the emulator runs in another directory).
- **A list must hand its layer's render state back (bugs A-002 / A-005, 2026-12-08).** SM64 sets each layer's render
  mode once, before the layer's first list (`geo_process_master_list_sub`); every list after it in the same layer
  inherits whatever the one before left. The jet's (and the prop plane's) glass and flame tails ended on
  `G_RM_AA_ZB_OPA_SURF`: with a parked plane in the view, everything drawn after its glass in LAYER_TRANSPARENT came
  out opaque -- the car's tyre smoke as squares with a black frame, the swim wake as a white rectangle.
  `plane_model.mjs` TAIL now restores one cycle and the layer's own mode (XLU_SURF for the XLU lists, OPA_SURF for the
  rest). Any hand-written list that changes the render mode or cycle type must do the same.
- **Shadows on water are drawn translucent after the water (layer 5), not in vanilla's layer 4.** Vanilla's layer-4
  water shadow (alpha-tested, writing z) relied on the water drawn over it; a map's sea is drawn before the layer's
  objects and cannot cover it: a solid black disc under the jet on the sea (`rendering_graph_node.c` patch,
  `geo_process_shadow`).
- Checks: `tests/n64/emu/dlstate.py` walks a frame's display list from RDRAM (the render state at a chosen list's
  first triangle; lists in the 3D scene that return with another render mode / cycle type to a next list);
  `tests/base/test_smoke.py` (in `run_all.sh`: the car's wheelspin smoke over the parked plane, no leaks, the puffs
  only brighten the sky) and `tests/n64/emu/blend_world.py WORLD_ROM OUT` (a world: Mario's shadow, a coin, coin
  sparkles, the swim wake, the wake beside the jet parked on the water, the jet flying low and its shadow on the sea;
  run it with both plugins: `M64_GFX=<GLideN64.so>`, `M64_RES=1280x960`). The old base fails both, the fixed passes.
- In the overlays (HUD) the lists are *meant* to set up state for the next (an image-begin list in COPY mode, then
  the texture loads and texrects): leak checks only count lists under a perspective projection (Mtx m[2][3] = −1) with
  the z-buffer on. Coins and sparkles are LAYER_ALPHA (TEX_EDGE: coverage x alpha, no alpha compare, no FORCE_BL).
- An object's collision data runs vertices, then groups of (type, count, triangles) until `TERRAIN_LOAD_CONTINUE`
  (0x41): surface types go past 0x40 (`SURFACE_NO_CAM_COLLISION_77`), so a loop "while type < 0x40" stops early and
  misses most of a car (the first room search put a jet's tail into the parked car that way).
- SM64's pause panel shares one key-repeat state between the up / down cursor and the camera line's left / right
  (`gMenuHoldKeyIndex`): on the CAMERA line the horizontal handler clears it every frame, so a stick held up / down
  went on past that line every frame. Vanilla never showed it (CAMERA was the last line); with lines below it the
  camera options now keep a state of their own.

## No being repelled (2026-12-09)

The jet is no longer repelled by the ground and buildings: it can simply be crashed into them. While Mario flies it (`fatal_ok`: MS_FLY, not test bit 3):
- **Walls:** `WALL_FATAL` 40 -> **6** x sScale (any hit steeper than ~2 degrees at full speed blows up; only a
  brush along a wall still scrapes); rolling `WALL_FATAL_GROUND` 60 -> 30 (slow taxiing into a wall only stops).
- **The ground / a roof / water:** the bounce band (harder than a landing, below the old fatal line) is a crash now;
  a landing (vy >= -LAND_VY, level enough) is still a landing.
- **A bridge's underside / an overhang** (`find_ceil`): a crash (kind 1, normal down) instead of the push down.
- **A step too high for the wheels** on the take-off run, faster than 30 x sScale: a crash.
- **The assist** no longer saves the jet when the pilot points it somewhere: the look-ahead (`avoid`) only steers
  with the stick centred (|sx|, |pitch| < 0.15); the near-ground flare only with the stick at most half pushed
  (the assisted landing pushes gently, test_plane's sy 30 = 0.24) -- pushed harder it dives into the ground.
- Test bit 3 still bounces everything (the assist A/B runs). test_crash: 1 (the hard touch-down) blows up now, 5 a
  12-degree glancing wall hit, 6 / 7 the same with the assist on (pushed into the ground, steered at the wall).

## No planes in a landmark's setting (Dec 2026, the DC map)
- A jet stood on the Capitol's West Front plaza; the Mall's lawns were candidates too. planes.js now skips every
  spot (open ground, roads, water, the fallback near the spawn) within a landmark's radius + min(500 m, max(200 m,
  3 x its height)), and within 250 m of the straight line between two landmarks less than 3 km apart (the vistas:
  the National Mall between the Monument and the Capitol, the Reflecting Pool, the White House - Jefferson axis).
- 150 m was too narrow: a seaplane still floated on Constitution Gardens' pond (the Signers' memorial island), 158 m
  off the Lincoln - Monument line; the Mall is ~470 m wide, so 250 m covers it.
- The log line counts them: `planes: ... (N candidates, M spots in a landmark's setting or vista, ...)`.
- A place with a big landmark and little else may then park no plane (L calls one): that is the intended trade.
