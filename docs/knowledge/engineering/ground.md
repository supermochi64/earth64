# The semantic ground: photo classes as regions, not texels (beauty pass, Dec 2026)

Code: `web/js/n64/ground.js` (`composeGround`, `cleanTownIslands`, `sampleTex`), patterns in `pattern.js`.
Look loop: `node tests/n64/ground_debug.mjs SCENE OUT [--at x,z]` (whole map + a 60 m crop at 1:1 next to the photo,
no ROM needed, ~15 s), then in-game shots of the same cameras before / after (`tests/world/shots.py ROM OUT
out/world/<id>/views.json` on two ROMs built from one frozen base snapshot). Sheets: `out/look/beauty/`.

## What was wrong

Ground that no map feature names (the space between buildings and the kerb, yards, lots, the beach) was classified
**per texel** from the photo's colour: dark + grey -> asphalt, brown -> dirt / soil, green -> lawn, pale grey on the
coast -> rock. The photo has tree crowns, the buildings' own shadows and lean, cars, parasols and people in it, so
the classes followed those: in Manhattan every sidewalk was camouflage -- blue-grey asphalt blobs and brown soil
islands on the NYC slabs (the sidewalk pass only paints over photo / plaza / lawn texels, so it left the islands);
Rio's beach was dotted with rock / gravel / grass rings round every parasol.

## The fix

1. **Islands join their surroundings** (`cleanTownIslands(mat, pcls, nx, nz, res, sel)`): the texels the photo
   classifier decided are flagged (`pcls`: 1 = town leftovers, 2 = natural ground and the beach test). Connected
   regions of one material smaller than a real lot take the material that borders them most: town minimum areas
   asphalt 45 m2, dirt / soil 30, sand 20, plaza 10, lawn 8; natural 5 m2. Two rounds, then a 5 x 5 mode filter on the
   flagged texels for the ragged photo edges. Town runs before the roads are painted, natural after the beach test.
2. **Sidewalks win over photo classes**: the sidewalk stroke now also paints flagged texels (it used to keep any
   asphalt / soil island in the walkway). Side effect, wanted: the street furniture placement (street.js, props.js)
   asks the material raster, so the cleaned walks also got their kerbs, lamps, bins, hydrants and signals back.
3. **No asphalt next to walls from the photo**: dark grey ground within 6 m of a building is its photo shadow or
   lean far more often than a parking lot -> plaza.
4. **Natural colour without the small things on it**: natural materials take their colour from the photo at ~1 m;
   where that strays from the photo at ~6 m (a second, wider blur, `blurW`) by more than ~5 % it leans to the wide
   colour (rock / scree only 60 %: real bands stay). Parasols, towels, a car on a track no longer leave smudges.
5. **Natural patterns fade with coarse texels**: `sampleTex` raised the pattern contrast for texels > 10 cm so joints
   of paving stay readable far away. On natural ground (no joints) that turned the pattern's tile period into a
   lattice over beaches and hillsides from the overview cameras. Natural / macro materials now fade towards the
   pattern mean instead (gain 1 at 10 cm, 0.76 at 25 cm, >= 0.45); paving and asphalt keep the boost.

Cost: none in the ROM (the same tiles, materials only change colour); ~1 s more compose time per place (the
labelling and the extra blur on a 2000-2400^2 raster).

The minimap (minimap.js) paints from the same material raster, so its town ground is cleaner too (no code change).

## Gotchas

- N64 fog cannot simply start later: `fogStart` 0.58 (fogNear 994 vs fogFar 997 on the base's depth scale) left
  every view solid fog colour (most likely gSPFogPosition's multiplier 128000 / (far - near) overflowing its s16 for a
  range under ~4). The ramp from 0.45 (992) is close to the limit already; change the fog look by colour, not distance.
- `ground_debug.mjs` composes with `res 0.15` (the level uses the photo's resolution, 0.12-0.2): the min areas are in
  m2, so they hold at any res.

## Results (2026-12-07)

ares A/B on one frozen base snapshot (Manhattan, the place that gained the most street furniture): overview 30.0 ->
30.2 fps (CPU 30.4 -> 30.7 ms, RSP 22.1 -> 21.9), street0 29.7 -> 30.2: no cost. World suite full tier on Manhattan,
Tokyo, Paris Opera, Hallstatt, Amsterdam, Rio Copacabana: every play test passes (ground 16/16, roofs 8/8, walls 6/6,
kicks 6/6, all border runs), mupen 30.0 everywhere, ares min 29.8-30.0. Sheets: `out/look/beauty/<id>.jpg`.

Still open: Rio's overview keeps a faint lattice on the dry-grass hills (the far ground LOD's merged tiles, not the
near pattern); Hallstatt's steep slopes stretch the top-down ground texture (needs per-slope uv, not a colour fix).

## The photo's own shadows on natural ground (Dec 2026, the DC map)
- Natural materials take the photo's hue fully. In the aerial photo's deep shadows that hue is the sky's blue, so a
  lawn in the shadow of a tall building (the Lincoln Memorial's, falling north-west in the photo while our sun is in
  the south-west) baked navy. Where the photo is well under the palette's brightness (pl < 0.62 of it, fully at
  0.32) the palette's hue now takes over (ground.js, NATURAL branch).
- PHOTO ground (no OSM material, ~1 % of a city) shows the photo itself, so its deep shadows stayed navy too. Under
  lum 90 they are greyed (fully at lum 45) and lifted up to 2.4x (a 45-grey shadow ends near 100: mid stone grey,
  never navy). A first, gentler pass (under lum 70, 1.9x) still left a dark slate band at the Lincoln terrace's
  foot in the game (64,66,79): judge such fixes in an emulator shot, not from the texture numbers.
