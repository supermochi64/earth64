# Cars (parked cars.js, the drivable base car)

Code: `web/js/n64/cars.js` (models, textures, country styles, `lintCars`), placed by `web/js/n64/street.js` (kerb-side
parking lanes) and built by `web/js/n64/level.js` (chunks `car_` / `carf_`, collision boxes). Tools: `tools/cargallery.mjs`
(software-rendered gallery of a country's cars, culled like the game), `tests/world/car_shots.py` (in-game close-ups from
four sides, the suite's `cars` step), `tests/n64/cars_test.mjs`. The drivable car is the base's (`base/src/earth64/e64_car.c`,
`model/car_model.inc.c`, far model `car_lod.inc.c`).

## The see-through cars (Nov 2026): root cause

Parked cars were drawn as two side fans plus a "top strip" (front, bonnet, windscreen, roof, rear window, boot, rear)
swept along the side profile. The strip's normal was computed as `(dy, -dx)` of the profile segment and then negated in
the a-axis: for a profile that runs clockwise (front bottom, up, over the roof, down the back) that is the *inward*
normal, so `tri()` wound all 18 strip triangles inwards and G_CULL_BACK removed them from outside. From any angle only
the near side panel was left (the far one is culled from inside too): from above a car was two thin slivers, from the
front an open box. The underside was never closed either. Nothing about alpha, layers or z-buffer: RGBA16 texels all had
alpha 1 and the layer was opaque. Reproduced with `car_shots.py` on Stephansplatz (out/look/cars/before.jpg).

Rule: the outward normal of a segment of a clockwise loop in (x right, y up) is `(-dy, dx)`; in the car's local frame
(a forward = -x of the profile, y up, c right; right-handed like the world) that is `(a: dy, y: dx)`.

The fix is structural, not a sign flip: every triangle is wound by its exact local normal (unrounded coordinates, so
slivers can not flip), and `lintCars()` (run by `tests/n64/cars_test.mjs`) checks every body type and tier:
- the shell is closed: every edge used exactly twice, in opposite directions;
- its signed volume is positive (wound outwards: SM64 draws the counter-clockwise side);
- the separate parts (wheels, mirrors, roof signs, racks, contact shadow) face away from their own centre / the car's
  centre line (flat discs) / up (the shadow);
- no RGBA16 texel has alpha bit 0.

Gotchas found while building the closed shell:
- Ear clipping a self-intersecting side polygon falls back to a fan and makes garbage. Self-intersections came from the
  chamfer: each loop point is moved inwards along its normal by the chamfer width b; at a rounded corner tighter than b
  (convex) or any sharp concave corner (cab -> pickup bed, cab -> truck box, the windscreen's foot) the offsets cross.
  Now: corners whose radius is < 1.05 b stay sharp, concave corners get b <= 0.6 x their radius (0 when sharp), and loop
  points closer than 4 cm are merged.
- Two vertices can round to the same game unit; the lint works on edges by position, so emit order must still be
  consistent (decided in exact local coordinates).

## Model

A body type is a side profile of control points `[x from the front, y, corner radius]` (front bottom -> over the top ->
rear bottom; the underside closes it), a width, a taper (roof half-width / body half-width above the belt line), glass
line, wheels, light heights and flags (chrome, clad, bed, box, bus, decks, canvas, fins ...).
- Near tier: corners rounded (radius >= 0.18 m: 3 points, else the corner cut once; smooth shading does the rest), each
  loop point a 4-point cross-section (side-panel edge, chamfer onto the top, both sides): the car is round in plan and
  section. Sides: ear-clipped polygons. Wheels: an octagon of the rim texture + 3 tread quads at the bottom (the top is
  in the arch), 1.2 cm proud of the body. Door mirrors (open boxes), roof rails / racks, a spare wheel (offroad), taxi
  roof sign. ~110-230 triangles (buses fewest: flat sides).
- Mid tier: the control polygon, no chamfer, hexagon wheels without tread, the roof sign: 46-72 triangles.
- Both: a contact shadow (2 triangles, ground + 2.5 cm, near-black under the body) so the cars sit on the street.
- On slopes the body is sheared along the ground under the axles (pitch <= 9 %); the collision boxes stay level.

LOD: per car, not per 2400-unit chunk: cars go into cells of ~6 m (`car_<i>_<j>` near, `carf_<i>_<j>` far, blob.js kinds
`car`, `carf`). Near within ~7 m of the cell's box (lodFar `round(7 m * U / 256)`, 2..8), far from there to the props'
lodFar (10). At the game camera's distance (7.5 m behind Mario) most cars beside Mario are already the far tier, so the
far tier has to look good on its own (tools/cargallery.mjs --mid).

## Cost (ares, measured 2026-11-30)

A/B ROMs of Manhattan (the same level with `--street-skip cars`), two cameras along a kerb lined with 13 parked cars
within 25 m (taxis, SUVs, pickups): +1.7 ms and +1.5 ms of RSP (22.6 -> 24.3, 24.0 -> 25.5), 30 fps both. With the
first try (near within 11 m, 9 m cells) it was ~0.5 ms more. The world suite (12 places, gen + cars + fps steps) stays at
30 fps (min 29.9) in ares everywhere; the suite's own street cameras mostly see no car chunks (cam_cost).

Gotcha: `ares_prof.py --skip car,carf` is useless for these kinds: the test camera's skipKinds mask is 32 bits over
`kind & 31`, so kind 37 (`car`) aliases kind 5 (`b`, the buildings) and 38 (`carf`) kind 6 (`bs`). Its "saves 5.5 ms" was
mostly the buildings. Measure cars with A/B ROMs.

## Textures

One 64x32 RGBA16 per (type, paint), 4 KB:
- rows 0-15: the side view, x along the length (`s = x / L * 63 + 0.5`), y from the roof to the sill (`t = (top - y) /
  (top - sill) * 15 + 0.5`). Windows (dark blue-grey glass, the sky reflected in the upper third with a soft edge; no
  streaks: diagonal highlights read as noise at this size), pillars (blacked out on modern cars, body colour / chrome
  frames on old ones), door seams, handles, the shoulder crease highlight, darker lower body, dust (by region), black
  cladding (SUV), chrome sill strips (classics), dark wheel arches with a lip, lights wrapping round the corners, the
  side repeater.
- rows 16-31, columns 0-61: the top strip along the profile, weighted so vertical faces get ~3x the texels per metre
  (headlights, grille, plate, tail lights need them); v across the width, the outer 10 % = the chamfer (windscreen
  pillars). Front: bumper, grille, headlights, plate; rear: tail lights, plate, rear-door windows and tall lights on vans.
- columns 62-63: eight solid 2x2 blocks (underbody, black trim, chrome, paint, glass, roof sign, roof colour, red), sampled
  at the block's integer centre so bilinear filtering never mixes neighbours (both texel-centre conventions agree).
- Shared 32x32 `car_wheels`: four rims (alloy 5-spoke, black steel, hubcap, chrome whitewall) + a tyre-black corner.

Cost: a parked car is 1-2 texture loads (body + wheels per material group in its chunk).

## Country styles

`makeCarModels(region, light, { iso, vehicles, lat, lon })` (level.js passes the prop kit's culture: `propkit.iso`,
`propkit.C.vehicles`, `propkit.place`):
- base mix by climate.js country style (`MIX`: types and paints incl. metallics), + `ISO_TYPES` per country, + keywords
  in the culture's `vehicles.iconic` (`ICONIC`: jeepney, matatu, dolmus, danfo, double-decker, school bus, tuk-tuk /
  auto-rickshaw / CNG / keke, 1950s American, Lada / Zastava / W124 -> classic, Beetle / Fusca, Kombi, Land Cruiser /
  4x4 -> offroad, Hilux / ute / bakkie -> pickup, minibus / marshrutka / colectivo / trotro, Ambassador, kei, city bus);
- taxi from `vehicles.taxi`: hex codes first, then colour words; two colours with "roof / upper half / and" = two-tone;
  "any colour / no livery / mixed" = the normal paints with a roof sign; plus cities: NYC yellow cabs (a crowd: 22 %),
  London black cabs, Mumbai black-and-yellow (kaali-peeli), Kolkata yellow Ambassadors, Hong Kong red with silver roof
  (Crown Comfort shape), Bangkok pink / green-yellow / blue / orange, CDMX white with pink, Tokyo indigo JPN-taxi-like
  hatch + two-tone Crown sedans, Cairo white with a chequer band, Lagos yellow with black stripes, Havana yellow-black;
  roof sign colour by country (DE/AT/CH and GB yellow, RU orange);
- plate from `vehicles.plate`: "X on Y" colours, yellow / blue / black plates, EU blue band, UK / HK / KE yellow rear,
  Austria's red-white-red bands, Japan's green characters.

Placement (street.js): vehicles longer than 5 m need plain kerb-side asphalt over their whole length and a clear radius of
half their length; otherwise the spot is skipped.

Never copy real brand logos or trademarks: shapes are generic (a "Crown-like" boxy sedan, a "Kombi-like" bus).

## Solid parts, the auto-rickshaw, the 1950s car, scooter rows

- **Solid parts** (`B.parts(paint, B)`): closed prisms of a side loop `[x from the front, y]` between `c0` and `c1`,
  coloured by the vertex colour on a shared 8x8 white texture (`car_solid`). Flags `near` / `mid` pick the tier. The lint
  treats every closed part like the shell (closed, consistent, positive volume); open parts (wheel discs, mirrors) must
  face away from their centre. Use parts for anything that is not one loft: roofs on posts, seats, fins, bumper bars.
- **Auto-rickshaw** (`tuktuk`, IN / BD / LK / PK / NP / TH / KH / LA / EG and wherever the culture says tuk-tuk, CNG, keke):
  ~2.65 x 1.3 x 1.7 m. The loft is only the floor tub (black or colour) with the rear panel / backrest; the narrow nose
  over the single front wheel, a headlight, a small windscreen, the canvas roof that curves down at the back, two rear
  posts, the driver's seat and the passenger bench are parts, all seen through the open sides. Mumbai black body +
  yellow roof, elsewhere green / yellow, Bangkok one bright colour. Collision: `B.coll` (floor 0.6 m, roof 1.7 m).
  Before, it was the generic loft with dark "windows": read as a big closed van.
- **1950s American** (Cuba): 5.6 x 2.0 m, roof at 1.43 m, long overhangs; a chrome grille over the whole front with round
  lamps, chrome bumper bars (parts, near), tail fins (parts, both tiers), a two-tone sweep under a chrome spear, whitewalls,
  always two-tone paint.
- **Scooter rows** (`scooters`, cars.js `buildScooters`): in a share of the parking slots (`min(0.55, 0.6 x
  vehicles.twoWheelers)`, only where motor scooters rule: South / South-East Asia, China, Taiwan, Hong Kong, Italy,
  Greece, Spain, Portugal, Malta, Croatia, Cyprus, Albania, Turkey, Egypt, Morocco, Tunisia, Iran; not the bicycle
  countries). A slot (3.6 m) holds up to 4 scooters (some gaps) angled 30 degrees off the kerb normal (street.js passes
  `kerb`, the unit vector to the kerb), rear wheels at the kerb, random colours. Near ~60 triangles a scooter, mid ~30.
  No collision (`noCollision`): Mario walks between them. Bangkok: 21 rows of 62 parked vehicles.

## The drivable car

The Shoggoth convertible (452 body + 4 x 69 wheel triangles) was opaque and closed where meant to be (open top by
design); it was never the see-through car. A later pass rebuilt its look with `base/tools/car_model.mjs`, which rewrites
only `e64_car_body_vtx` / `e64_car_body_dl_opaque` and the wheel DL in `model/car_model.inc.c` and keeps the
collision, the windscreen glass + shadow (transparent DL), the three light states, the steering wheel and every symbol:
- a loft of 19 cross-sections along z (each 18 points: underside, sill or wheel well, side, shoulder, top), smooth
  vertex normals, baked light; two sections at the same z make a sharp wall (dash, rear bulkhead) where the top turns
  into the cockpit tub (floor at y 34, as before, so Mario sits where he did);
- wheel wells: in sections within 44 units of an axle the side turns in under a fender lip on a circle round the wheel,
  and the shoulder rises over it (fender bulges); end caps close nose (dark grille) and tail; the generator checks the
  body is closed and wound outwards before writing;
- seats, dash, windscreen posts and top bar, door mirrors (paint), rear chrome bar, twin exhausts, a splitter;
- wheels: tread, a dark sidewall, a bright five-spoke alloy (lit from above: the +x face points away from the baked
  sun, so lighting it by its normal made the rims dull grey), a dark inner disc;
- paint: body vertices are (214, 18, 26) x light + gloss, so `make_variant_of` recolours them per paint; nothing else
  may read as red there (light floor 0.34 keeps dark paint vertices red enough).
Cost: body 852 + 4 x 80 triangles (was 728 in all); far model (`car_lod.py`, grid now 70) 164 triangles (was 162; grid 50 gave 255 and cost the Manhattan overview ~0.9 ms with six cars).
ares with a drivable car 4.5 m in front of the camera (Stephansplatz): 30 fps, RSP 18-20 ms. tests/base all pass
(car: in, drive, ramp, building crash, out).
Gotcha: the transition from a plain section to a wheel-well section folds a little (a dark sliver at the arch's front
edge); more sections round the arches would smooth it.

## The HUD while driving

The speedometer, the "B Get in" / "Z Get out" prompts and the restyled counters: see `hud.md` (e64_hud.c).
`e64_car_hud()` only hands the car's speed, gear (shifts at 32 / 62 units a frame, as the engine sound), revs and
braking to `e64_hud_drive()`; `hudFrames` (0x80) still counts the frames it showed something (tests/base/test_car.py).
