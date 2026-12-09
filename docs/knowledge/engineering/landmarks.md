# Landmarks: precomputed models of famous buildings, placed at their real spot

A famous building (the Eiffel Tower, the Sydney Opera House, Stephansdom ...) is modelled once, offline, by hand-written
procedural code, baked into a compact asset, and dropped into any level whose rectangle contains it, replacing the
generic OSM building(s) it stands for. Generation stays fast: the browser only fetches and places the assets
inside the rectangle (lazily, like the fonts), it never models them.

```
tools/landmarks/models/<id>.mjs   SPEC (anchor lat/lon, bearing, OSM ids, LOD distances, budgets) + build(M)
        │  node tools/landmarks/build.mjs [ids]       (lib/: mesh, shapes, tex, ao, impostor, render)
        ▼
web/assets/landmarks/<id>.e64lm  + index.json        (manifest: id, version, bbox, lat/lon, bytes, triangles)
        │  index.js generateRom: prepareLandmarks(scene)   lmasset.js: only the manifest entries touching the bbox
        ▼
lmplace.js applyLandmarks(scene, assets)   metres, once: anchor -> frame, fit, replace buildings, flatten, proxies
lmplace.js emitLandmark(placement, ctx)    per compileLevel: LOD chunks lm_ / lmm_ / lmf_ / lmi_, light, collision
```

## The asset format (.e64lm, `web/js/n64/lmasset.js`)

zlib deflate of `"E64M"`, u32 format (1), u32 header length, a JSON header, padding to 8, a binary section. Every typed
array in the header is stored as `{ o, n, t }` (offset in the binary section, count, type i8/u8/i16/u16/u32/f32,
little-endian); `decodeLandmark` turns them back into typed arrays. Header fields:

| field | what |
|---|---|
| `id, name, format, q` | q = metres per position unit (1/64: Int16 holds +-512 m) |
| `anchor` | `{ lat, lon, bearing (deg, clockwise seen from above: the model's north -> compass), osm: [...], wikidata, heightM }` |
| `fit` | `{ enabled, maxShiftM, maxTurnDeg }` for the placement fit |
| `bbox, radius` | model frame metres (x east, y up, z south when bearing 0; origin = the anchor on the ground) |
| `footprint` | the ring the fit matches against the scene's OSM buildings (best: the OSM outline itself, ref_ring.mjs) |
| `solid` | rings where the model stands on the ground (trees, props, the spawn, car spots keep off) |
| `proxies` | `[{ outline, height, roofed }]` stand-in buildings for the ground's baked shadows, roof mask and the map |
| `spots` | `[{ kind: 'star' | 'coin' | 'view', p }]` gameplay / camera spots |
| `lodM` | `{ near, mid, far }` switch distances in metres (3D distance to the chunk box, the base's cull) |
| `textures` | `{ name: { fmt ci4/ci8/rgba16, w, h, bytes, palette } }` exactly as the compiler loads them |
| `materials` | `[{ name, tex, layer 1/4/5, cull, cms, cmt, prim?, shadow, emissive? }]` |
| `lods` | `{ near, mid, far, impostor }`: `[{ mat, pos i16x3, nrm i8x3, col u8x4 (albedo rgb + baked AO), uv f32x2 (texels), idx }]` |
| `collision` | `{ pos i16x9 per triangle, kind u8, kinds: ['wall', 'floor', 'roof', 'stair', 'shell', ...] }` |
| `stats, credits` | triangle counts; "Model: Earth 64 (procedural, MIT). Reference: OpenStreetMap contributors (ODbL)." |

Light is *not* baked into the asset, only albedo, normals and AO: the level's light (light.js: sun direction, sky,
climate preset) is applied at placement, so a landmark matches its scene at any latitude.

## The builder (`tools/landmarks/`)

- `build.mjs [ids] [--check]`: runs `build(M)` three times (M.lod = near / mid / far), packs textures, bakes AO
  (lib/ao.mjs: the near model voxelised, 24 cosine-weighted rays per vertex, the ground plane blocks, cut-out lattice
  lets 25 % through; sampled 1.5 m in from a big triangle's corner and out of buried geometry), renders the impostor
  (lib/impostor.mjs: two crossed cut-out cards, 64x64 CI4, orthographic renders of the far model), writes the asset
  and the manifest, lints the budgets (below; a texture that does not fit TMEM is an error).
- `lib/mesh.mjs` Model: `mat(name, { tex, texM: [m per repeat u, v], layer 'opaque'|'alpha'|'xlu', cull, cms, cmt,
  color, shadow, ao })`, `tex(name, painter)`, `tri / quad` (vertex `{ p, n?, uv? (metres), c? }`; with normals on all
  three vertices the winding follows them), the transform stack (`push/pop/with, translate, rotateY (deg clockwise
  from above), scale, mirrorX/Z` -- mirrored winding is fixed automatically), collision (`colTri/colQuad/colPrism/
  colBox/colFloor`, near model only), placement data (`footprint, solid, proxy, spot`), `seg(n)` for LOD-scaled
  segment counts. Big opaque faces (> 60 m2, edge > 20 m near / 32 m mid) and any triangle spanning > 900 texels are
  split automatically (vertex light / AO / fog need vertices inside a 50 m wall; s10.5 texture coordinates).
- `lib/shapes.mjs`: `grid` (parametric surface), `lathe`, `dome` (+ onion), `semidome`, `prism` (tapered n-gon),
  `spire`, `box`, `extrude` (walls of a ring), `polyFill`, `archWall` (a wall with round / pointed arch openings and
  soffits), `archCurve`, `column` (base, entasis, capital), `stairs` (visual steps + one collision ramp), `beam`
  (tapered square girder, e.g. lattice with a cut-out material), `statue` (a figure from primitives), `minaret`
  (Ottoman: base, shaft, serefe galleries, lead cone, finial), `ngon`, `rect`, `around`.
- `lib/tex.mjs`: Canvas (float RGB + 1-bit alpha): `rect, ellipse, ring, line, poly, arch, archShape, ashlar, grain,
  shadeV, blur, cut, map, shape(inside-fn, colour)` (4x4 supersampled edges), `pack(canvas, fmt)`. Our own
  procedural work only: no photos. CI8 holds 2048 texels next to its palette (64x32): bigger CI8 drops to CI4.
- `osm_ref.mjs <id>`: the OSM data around the anchor (the OSM API's map call, no Overpass needed) into
  out/landmarks/ref/<id>.json + .svg, a summary of buildings / building:parts with heights, and the main element's
  oriented rectangle (centre offset, size, long-axis bearing). `ref_ring.mjs <id> <way/..>`: that outline in the
  model frame, simplified, to paste as the footprint / podium.
- `gallery.mjs <id>`: the sheet out/look/landmarks/<id>_model.png through the game's own emission path: near from
  four sides, a street close-up, mid / far / impostor at their switch distances, and the top view with the model's
  footprint (green) over the OSM reference (red: the listed element, orange: parts).
- `views.mjs <id> [--lod near|mid|far] [--eye x,y,z --at x,y,z --fov deg]`: out/look/landmarks/<id>_views.png, the
  four elevations from far away with a narrow lens (front +z, back, east, west: compare proportions with drawings
  and photos), the top, and a 3/4 street view or a custom camera (model-frame metres) to inspect one spot.
- `lib/facade.mjs` (added with the European landmarks; new helpers only, shapes.mjs is unchanged): `face` (the front
  face of a wall with arch openings, no soffit, optional `cell` subdivision), `vault` (the soffit / barrel vault of an
  opening between two depths, facing into it), `wallPoly` (a concave polygon on a wall plane, uv relative to a box:
  spandrels), `decal`, `archRing` (a raised archivolt), `band` (a moulded band / cornice along a ring, sloped top,
  underside), `offsetRing`, `parapet` (a low wall along a polyline), `merlons` (crenellations, Ghibelline
  swallowtails), `orb`, `quadN` (a quad cut into cells of at most n metres: per-vertex AO / light without long
  wedges), `rotateX` / `rotateZ` (the transform stack has only rotateY: leaning towers), `cylinder` (a band of a
  cylinder with uv in repeats round it), `annulus`.
- `tools/landmarks/data/<id>.json`: extracted OSM data for area landmarks whose model is generated from it (the
  Kremlin's walls, towers and buildings); the model reads it with fs at build time (models/ holds only models: the
  builder imports every .mjs there).
- `view.mjs <id> --view "ex,ey,ez:ax,ay,az[:fov[:lod]]" ... [--tall]`: free cameras on the built asset (model frame,
  metres) into out/look/landmarks/<id>_view.png -- a statue's face, a crown, a bridge tower top. `--tall` adds six
  views for a tall model (street looking up, the top close, mid / far / impostor whole); it previews at a smaller U
  for models over 300 m (the emission clamps y above 32000 units: at U = 100 a 443 m mast is flattened at 320 m).
- More helpers (Nov 2026, the Americas / Africa / Oceania set; all additive):
  - `lib/loft.mjs`: `loft(M, mat, sections, { segs | angles, a0, a1, capTop, capBottom, c, side })` -- a tube through
    cross-sections `{ c, r: [rx, rz], rf(angle, t) }` (radius factor: folds, a face's nose and brow, superellipse
    boxes), `angles` puts vertices where a face needs them (a nose between two 16-degree segments is invisible);
    `tube(M, mat, path, radii)`, `sweep(M, mat, path, shape2d)`, `sag(p0, p1, sagM)`. Statues (Liberty, Christ), the
    Sphinx's body and head, arms, cables.
  - `lib/tower.mjs`: `stack(M, tiers)` (setback prisms from OSM part rings, walls + roofs + collision), `band`
    (a cornice / parapet lip), `ringOffset`, `ccwRing` (the footprint winding: OSM rings come either way),
    `windowGrid({...})` (a facade texture: window columns, floors, piers, spandrels, lit windows), `obelisk(M, {...})`.
  - `lib/bridge.mjs`: `deck` (roadway, sidewalks, cut-out railings, walkable floors + railing walls), `truss`
    (cut-out stiffening truss), `curtain` (the suspenders between a cable curve and the deck as cut-out strips),
    `parabola` / `parabolaY` (hanging cables), `cable`, `stations`.
  - `SPEC.unitsPerM` (build.mjs): position units per metre (default 64: Int16 holds +-512 m). Supertall towers use 32
    (CN Tower, 553 m), long bridges 16 (Golden Gate, 2.1 km). The builder throws when a model leaves the range.

## How to add a landmark (step by step)

The list to work through is the research: `docs/knowledge/landmarks/landmarks.json` (163 records: id, lat/lon,
`bearing_deg` + `front_deg`, OSM elements with roles, heights, footprint, colours, ordered features, LOD and texture
budgets, `fits_1to1`) and one page per landmark, `docs/knowledge/landmarks/<id>.md` (dimensions, colours, features in
order of importance, reference views, open doubts). `node tools/landmarks/build.mjs --todo` lists the ones without a
model, by tier. Parallel work: one person per model file; never hand-edit `index.json`.

1. Use the research id as the model id (`tools/landmarks/models/<id>.mjs`; the builder warns when the id has no
   record, when the anchor is > 30 m from the record's lat/lon, and when a research `outline` element is missing from
   `SPEC.osm`). Read the page first.
2. Start the file with `export const SPEC = { id, name, wikidata, lat, lon, bearing: 0, osm: ['way/123'], refRadius }`
   (lat/lon, osm from the record) and an empty `export function build(M) {}`.
3. `node tools/landmarks/osm_ref.mjs <id>` (the OSM API, no Overpass needed; if you need Overpass, the VK mirror
   `https://maps.mail.ru/osm/tools/overpass/api/interpreter` works, retry 504s): read the summary (heights, roof
   shapes, parts) and the `main ...` line. Put the anchor where you want the model's origin -- usually the outline's
   centre (`lat -= dz / 110540`, `lon += dx / (111320 cos lat)` with the printed offset). Choose the model's axes
   (e.g. the nave along +x, the main front facing +z) and set `bearing` so they match: model +x maps to compass
   `bearing + 90`, model +z (south when 0) to `bearing + 180`; so a model built with its front facing +z gets
   `bearing = front_deg - 180` (the record's `front_deg` resolves the axis's 180-degree ambiguity).
4. Paste `node tools/landmarks/ref_ring.mjs <id> <outline element>` as the footprint (`const OSM = [...]`,
   `M.footprint(OSM)`): the fit and the building removal then match the real outline (~0.2 m, see the table below).
5. Model it, far first: the silhouette and colour masses (all tiers), then the record's features in order behind
   `if (!M.far)` / `if (M.near)`, segment counts through `M.seg(n)`. Materials and textures first (texM in metres,
   `fmt` ci4/ci8; colours from the record), geometry for whatever breaks the silhouette, textures for repetition,
   cut-out (alpha, `cull: false`) for lattice / railings. Collision: closed prisms for masses (`colPrism`), walkable
   floors (`colFloor`, `stairs`), roof planes (`colQuad('roof', ...)`); walls face out, floors up. `M.solid(ring)`
   where it stands on the ground, `M.proxy(ring, h, { roofed })` for the ground's baked shadows / the map,
   `M.spot('view', p)` for a good camera direction. Plinths reach a few metres below 0 (the ground around may fall).
6. `node tools/landmarks/build.mjs <id> && node tools/landmarks/gallery.mjs <id>`; look at
   out/look/landmarks/<id>_model.png, compare with the page and your knowledge of the real thing, iterate. Fix every
   WARN; budgets beyond the defaults go in `SPEC.budget` with a reason. The build fails while the model check finds
   see-through faces, cracks, z-fights or flipped normals (below: `check.mjs <id> --png out/look/check` shows where).
7. A world-suite place containing it: reuse one (`tests/world/places.json`, add the id to its `"landmarks"`) or add
   one (lat/lon/size, `"landmarks": ["<id>"]`), fetch it (`tests/world/fetch.sh <place>`, then
   `node tools/fetch_horizon.mjs out/scenes/world/<place>` and `node tools/add_waterways.mjs out/scenes/world/<place>`).
   A landmark taller than ~250 m needs a rectangle of > 300 m or it is scaled down (below).
8. `node tests/n64/landmarks_test.mjs` (asset sanity, fit round trip, collision, the real scenes) and the suite:
   `tests/world/run.sh --tier full --lean <place>`; the `landmarks` step writes
   out/world/<place>/lmshots/landmarks_sheet.jpg (before / after at street, close, mid, overview) and ares at those
   cameras (status.json `landmarks.ares`): every view at 30 fps.
9. Commit the model, `web/assets/landmarks/<id>.e64lm` and `index.json` together. `index.json` conflicts between
   parallel branches: take either side, then run `node tools/landmarks/build.mjs` (all models; deterministic, ~3 s).

### Landmarks that do not fit 1:1 (`fits_1to1: false`)

The level has ~26000 units of vertical room (s16 vertices); at 1:1 (0.01 m/unit) that is ~250 m. applyLandmarks scales
a model uniformly when its height does not fit (`25500 x metersPerUnit - (ground at the anchor - lowest ground)`),
never squashing only the height, and logs a warning that a bigger rectangle keeps it whole (the scale is chosen from
the rectangle: 400 m -> 0.0134 m/unit -> ~340 m of room). Model such landmarks at full size anyway. Not done yet: a far
backdrop for landmarks just outside the rectangle (vertices beyond the level would overflow s16 at 1:1; it needs its
own impostor placed at the border). Test places for supertall ones are sized to hold them whole: Empire State 540 m,
CN Tower 700 m (`size >= height / 0.85`).

### Long bridges (`SPEC.bridge`)

A long bridge is modelled whole (Golden Gate 2.1 km, Sydney Harbour 1.13 km) along the model's z axis, the deck's
centre line at x = 0, with `unitsPerM` 16-32, and placed along the scene's own bridge roads; a level shows the part
inside its rectangle (the emission clips visual *and* collision triangles at the border, so nothing beyond it
overflows s16).

- `SPEC.bridge = { axis: [[0, z0], [0, z1]], deckW, deck?: ring }`: the deck's centre line and width (model frame),
  `deck` the deck's outline when the footprint is only the part standing on the ground (towers / anchorages: then
  buildings under an approach -- Fort Point under the Golden Gate's south arch -- stay). `flatten: false`.
- Inside test: the length of the axis inside the rectangle, at least 30 m (the footprint's area share would skip a
  bridge whose 300 m window is a tenth of it).
- Fit: the axis is fitted to the scene's `bridge` roads within deckW/2 + 25 m (sampled every 2 m): shift + turn
  maximising the share of their points within deckW/2 + 1.5 m of the placed axis (kept when it gains > 0.05; Golden
  Gate: 0.20 -> 0.77, shift 2.5 m, turn 1.5 degrees).
- Height: the model's origin is the water level -- the 8th percentile of the ground along the axis inside the
  rectangle (scene heights are relative: San Francisco's strait sits at 25.7 m in sf_golden_gate). Piers and towers
  reach a few metres below 0; anchorages / approach housings only as deep as they show (the cliffs are terrain).
- The roads it carries: every scene road with `bridge` (or `layer > 0`) whose points lie >= 60 % in the deck ring
  (+3 m) gets `lmBridge: id`; level.js skips their generic decks (the minimap still draws them).
- Suite cameras: planned by lmcams.js like every other model's (see "Suite cameras" below). The planner only counts the
  far-tier triangles whose centroid is inside the rectangle, so a bridge's cameras look at the part of it in the
  level (the old special case -- the `star` spot or the axis middle from a 1.6 x deckW radius -- is gone).
- Chunks: a bridge's near and mid tiers are cut into 120 m pieces along its axis at emission (`lm_<id>_<k>`), each
  switching by its own distance (far / impostor stay one chunk each). Without it the Brooklyn Bridge drew its whole
  near tier from the Brooklyn end (+12 ms RSP at the suite's street2 camera; with the pieces it costs nothing over the
  place's generic bridge decks).
- Cost (before the pieces): one chunk per tier held everything inside the rectangle, so the near tier was all of it
  when you stood near any part. Keep suspenders, trusses and railings (cut-out, fill-heavy) in the near tier only; big faces are split
  for vertex light (deck slabs, tower legs), so a longer mid-tier step does not save triangles -- leave such faces out
  of the mid tier or trim what is underground (anchorages below the cliff tops). Golden Gate in a 500 m rectangle:
  near 2028 / mid 1066 / far 248 triangles drawn; the suite's `roof` camera there costs 33 ms RSP without the bridge
  and 36 ms with it (the place is over budget on its own).

### Big models in pieces, sunken models

- Only bridges are cut into pieces. A 120 m grid over other big models (a stadium bowl, the pyramids) was tried and
  dropped: near and mid triangles of different tessellations met at the piece borders and left holes (seen on the
  Giza faces from the overview camera); bridges are safe because their deck stations (40 m near, 120 m mid) line up
  with the pieces. Big bowls stay within budget by fewer near triangles instead (Maracana near distance 60 m).
- `SPEC.sink` (metres): the origin and the flattened ground under the footprint go down by that much -- a building
  cut into the rock in its own pit (Lalibela's Bete Giyorgis, 12 m). The model lines the pit and lays a lip over the
  3 m feather round it.

### Groups (`SPEC.group`)

One asset for a group of structures that belong together but stand hundreds of metres apart (the Giza pyramids:
Khufu, Khafre, Menkaure, the queens' pyramids, Khentkawes; 900 m): placed when any of its `solid` rings is >= 25 %
inside the rectangle, and it replaces the buildings under every one of them. The footprint is the centre piece's
base (the fit is off: the positions are OSM's). The impostor's two crossed cards cannot stand for a spread-out group
(it shows the far tier squashed): set `lodM.far` past any distance inside a rectangle (1500 m).

## Placement and fit (lmplace.js `applyLandmarks`)

1. Anchor -> the scene frame (geo/proj.js `makeFrame(bbox).toLocal`); the placement `{ x, z, bearing, s: 1 }` maps
   model (x, z) to `R(bearing) (x, z) + (x, z)_anchor` with `R = [[cos, -sin], [sin, cos]]` (clockwise from above).
2. Inside test: the footprint's area share within the rectangle; < 25 % -> skipped (the generic building stays).
3. Candidates: scene buildings with a listed OSM id, or the centroid inside the footprint grown by 4 m, or >= 50 % of
   their area inside it.
4. Fit: rasterise (0.5 m; 1 m for big models) the candidates' union and the footprint, pattern-search shift (step 2,
   1, 0.5, 0.25 m) and turn (2 ... 0.25 deg) maximising IoU, within `fit.maxShiftM` / `maxTurnDeg`; kept only if IoU
   gains > 0.03 (the anchors come from OSM itself; the scene's vector-tile / ML outlines are rougher: a 0.01 gain was
   noise that moved Sydney 7 m). Reported: IoU before / after, the outline distance (mean both-way boundary distance
   via chamfer distance transforms of the two rasterised unions -- internal edges between parts don't count).
5. Replace: every candidate leaves the scene, and so does any building standing mostly (centroid, or >= 50 % of its
   area) in one of the model's solid rings -- an area landmark's footprint is only a band along its walls, and the
   Kremlin's own Senate / Ivan the Great kept their generic grey OSM twins round the modelled ones (Dec 2026 review); proxies come in (`lmProxy`: buildings.js skips them, ground.js uses them
   for shadows, and for the roof mask only when `roofed`).
6. Ground: y0 = median ground over the solid footprint; the heights grid is set to y0 inside the footprint and
   feathered over 3 m (`flatten: false` in the SPEC to keep the terrain, e.g. a model on a slope with its own plinth).
7. Trees in the solid rings (+1.5 m) go, the spawn moves to the nearest free spot (2.5 m clear of solids, not in a
   building), car spots inside are dropped. `scene.lmTallest` lets prep.js plan the vertical range for tall models.
8. Lint (index.js logs `landmark lint:`): overlaps with remaining buildings > 6 m2, drivable road points inside, water
   under it > 20 m2, a footprint > 3 m from the OSM outline.

## Emission (lmplace.js `emitLandmark`, level.js)

- Chunks per tier and layer: `lm_<id>` near, `lmm_` mid, `lmf_` far, `lmi_` impostor; suffix `a` = alpha (cut-outs,
  double-sided lattice), `x` = translucent. lodFar / lodNear chain: near (0 .. near), mid (near .. mid), far (mid ..
  far), impostor (far .. ). One chunk per tier (not cut per map cell): every tier's box is the whole model, so the
  hand-over happens at the same distance everywhere; blob.js `cullBlocks` splits it into G_CULLDL blocks.
- Light per vertex: `L.shade(n_world, { ao: 0.35 + 0.65 ao, shadow })` x a 0.86 .. 1 AO dim on the direct part;
  self-shadows: rays towards the sun (in the model frame) against the far mesh's shadow-casting triangles (alpha =
  0.45); `emissive` materials keep their colour (the impostor, whose light is in its texture).
- Texture coordinates shifted per triangle by whole periods (2 x size: mirror-safe) to stay inside s10.5; a triangle
  still spanning > 960 texels is halved (safety net).
- Models reaching the rectangle's edge are clipped there (triangles cut at the border - 2 units); vertices above
  32000 units are clamped (and warned).
- Collision kinds `lm_<kind>`; level.js's border pass then drops walls facing out of the level, as for buildings.
- level.js keeps the solids for `inAnyBuilding` (trees, lamps, street furniture, dressing, hedges) and gives the
  prop kit avoid circles; `model.landmarks` / the ROM result's `landmarks` list the placements with the suite's
  cameras (street, close, mid, overview: the most open of 16 directions).
- One tier at a time (blob.js `landmarkAltPages`, Dec 2026): the base draws a chunk inside its lodNear as a stand-in
  while its `altPage` (the page of the nearer version) is not loaded. blob.js picks that page generically (the largest
  overlapping chunk ending before this one starts), which for a landmark's far / impostor tier could be an unrelated
  scene chunk's page or the near tier's: while that page streamed (or was never wanted), the far mesh / impostor
  cards drew together with the mid or near tier -- the dark halos round St Basil's domes, the pale stack of dome
  outlines behind St Peter's, Notre-Dame's ghost spires. Now the mid tier stands in only for its own near tier
  (same layer flavour), far and impostor never do (a frame of pop-in beats a second copy). landmarks_test.mjs checks
  every asset at every band edge x every page-readiness subset: at most one tier of a layer flavour drawn.
- PVS occluders (pvs.js): landmark roofs (`lm_roof`) count like building roofs, and walkable tops (`lm_floor`) where they
  stand 6 m over the ground. Before, replacing the generic Palace of Westminster by the model opened the view behind
  it (Westminster street1: 48 chunks hidden instead of 63, props streaming in behind the palace).
- A/B fps with `generate.mjs --no-landmarks` needs `missing` 0 on both sides: the generic Westminster wanted 103 chunks
  at street1 and the page cache held only 66 (37 missing), so its 30 fps / 26 ms RSP were not the full view.
- The suite's cameras (street, close, mid, overview) come from lmcams.js `planViews` (Dec 2026; see "Suite cameras"
  below): they aim at what is visible of the model, not at its bbox centre, and are ray-tested against the ground,
  buildings, trees and forest canopy.
- Chunk kinds (blob.js CHUNK_KINDS) are appended: lm, lma, lmx, lmm, lmma, lmmx, lmf, lmfa, lmfx, lmi, lmia, lmix
  (indices 40-51: they alias kinds 8-19 in ares_prof's `--skip` mask; measure a landmark by an A/B ROM with
  `generate.mjs --no-landmarks`).

## Budgets

| | near | mid | far | collision | asset | textures |
|---|---|---|---|---|---|---|
| default (build.mjs `BUDGET`, SPEC.budget overrides) | 4200 | 1800 | 700 | 1500 | 400 KB | 48 KB |

Near is drawn only within ~45-70 m: from a street most of it is off screen or back-facing (cheap in ares: only its
vertices cost). Every texture is one TMEM load (CI4 <= 4096 texels, CI8 <= 2048, RGBA16 <= 2048).

## The first seven (Nov 2026)

| id | place | near / mid / far tris | collision | asset | fit (IoU, outline distance) | ares worst fps (RSP ms max) |
|---|---|---|---|---|---|---|
| arc_de_triomphe | paris_arc | 3798 / 1348 / 272 | 124 | 72 KB | 0.99, 0.14 m | 29.9 (24.4) |
| big_ben | london_westminster | 1392 / 784 / 216 | 62 | 30 KB | 0.66, 1.20 m | 29.9 (24.8) |
| palace_of_westminster | london_westminster | 3341 / 1495 / 818 | 342 | 82 KB | 0.78, 5.66 m | 29.9 (34.0) |
| brandenburg_gate | berlin_brandenburg | 3808 / 1742 / 850 | 768 | 85 KB | 0.98, 0.17 m | 29.9 (33.0) |
| cologne_cathedral | cologne_dom | 4284 / 2358 / 758 | 312 | 106 KB | 0.97, 0.34 m | 29.9 (32.9) |
| colosseum | rome_colosseum | 4578 / 1425 / 451 | 893 | 100 KB | 0.99, 1.31 m | 30.0 (32.2) |
| florence_cathedral | florence_duomo | 2271 / 1551 / 675 | 245 | 61 KB | 0.61, 7.55 m | 29.9 (25.7) |
| leaning_tower_pisa | pisa_miracoli | 2170 / 1294 / 342 | 434 | 55 KB | 0.97, 0.12 m | 29.9 (23.5) |
| moscow_kremlin | moscow_redsquare | 9360 / 6182 / 2413 | 1167 | 260 KB | 0.05, 130.55 m | 29.9 (19.0) |
| neuschwanstein | neuschwanstein | 2652 / 1521 / 392 | 326 | 58 KB | 0.59, 5.70 m | 29.9 (29.1) |
| notre_dame_paris | paris_notredame | 3626 / 1938 / 451 | 352 | 81 KB | 0.98, 0.28 m | 30.0 (30.8) |
| parthenon | athens_acropolis | 4930 / 1400 / 618 | 638 | 91 KB | 0.99, 0.14 m | 29.9 (31.8) |
| sagrada_familia | barcelona_sagrada | 6364 / 3777 / 790 | 375 | 149 KB | 0.98, 0.24 m | 29.9 (32.2) |
| st_basils_cathedral | moscow_redsquare | 4075 / 2090 / 734 | 462 | 94 KB | 0.98, 0.23 m | 29.6 (34.5) |
| st_peters_basilica | rome_stpeters | 5575 / 3410 / 1207 | 479 | 138 KB | 0.49, 11.71 m | 30.0 (30.2) |
| stonehenge | stonehenge | 1510 / 860 / 356 | 654 | 50 KB | 0.00, - m | 29.9 (22.0) |
| tower_bridge | london_towerbridge | 2216 / 1564 / 708 | 186 | 54 KB | 0.79, 2.21 m | 29.9 (26.9) |
| bryggen | bergen_bryggen | 410 / 362 / 206 | 130 | 13 KB | 0.67, 2.31 m | 29.9 (22.2) |
| atomium | - | 1930 / 1130 / 540 | 214 | 49 KB | - | - |
| belem_tower | - | 1186 / 996 / 344 | 26 | 29 KB | - | - |
| berlin_tv_tower | - | 912 / 676 / 184 | 34 | 24 KB | - | - |
| buckingham_palace | - | 871 / 481 / 163 | 40 | 15 KB | - | - |
| charles_bridge | - | 4718 / 1942 / 938 | 44 | 78 KB | - | - |
| galata_tower | - | 308 / 232 / 120 | 68 | 13 KB | - | - |
| hallgrimskirkja | - | 461 / 305 / 211 | 180 | 11 KB | - | - |
| london_eye | - | 4010 / 1950 / 674 | 30 | 81 KB | - | - |
| louvre_pyramid | - | 252 / 164 / 30 | 48 | 5 KB | - | - |
| milan_cathedral | - | 3121 / 1625 / 685 | 284 | 75 KB | - | - |
| pantheon_rome | - | 1346 / 890 / 457 | 342 | 37 KB | - | - |
| reichstag | - | 2128 / 1078 / 513 | 108 | 48 KB | - | - |
| sacre_coeur | - | 2478 / 1635 / 757 | 98 | 63 KB | - | - |
| st_marks_campanile | - | 358 / 244 / 188 | 20 | 7 KB | - | - |
| st_pauls_cathedral | - | 2166 / 1373 / 961 | 98 | 61 KB | - | - |
| the_shard | - | 1220 / 908 / 74 | 20 | 28 KB | - | - |
| trevi_fountain | - | 956 / 686 / 346 | 34 | 28 KB | - | - |
| wiener_riesenrad | - | 2354 / 1302 / 566 | 50 | 53 KB | - | - |

Kremlin: an area landmark (700 m) whose near / mid tiers are effectively always drawn; ares stays at 30 fps on Red
Square (St Basil's street camera RSP 34.5 ms is the worst view of the set). The landmark cameras for it were outside
the level before level.js clamped them.

## The Asian set (Dec 2026): new builder options, helpers, tools

47 models (`node tools/landmarks/build.mjs --todo` no longer lists any Asian id). What was added for them, all
backwards compatible (the first seven build as before):

- **SPEC options** (build.mjs / mesh.mjs / lmplace.js):
  - `posPerM: 32` -- position units per metre (default 64). Int16 at 1/64 m holds only +-512 m: Burj Khalifa,
    Shanghai Tower, Skytree, Abraj Al-Bait, Canton Tower and Lotte World Tower use 32 (+-1024 m). The header's `q`
    carries it; lmplace / the impostor read `A.q` already.
  - `maxEdge: { near, mid, far }` -- the automatic split length for big opaque faces (default 20 / 32 / 0 m). A
    supertall shaft does not need a vertex every 20 m (Petronas went from 7000 to 4200 near triangles with 60 m).
  - `groundRing: [[x, z], ...]` (model frame) -- the ring whose median ground is the model's level y0, instead of the
    solids. For models draped over the terrain with `flatten: false` whose solids run up and down slopes (the Great
    Wall's corridor, the Potala's wings, Kiyomizu-dera's stage).
  - `replaceInSolids: true` -- the placement also removes generic buildings whose centroid lies inside one of the
    model's solids (the Great Wall's towers came as vector-tile blocks without OSM ids, sitting inside the towers).
- **lmplace.js**: the fit's rasters are scan-converted (per row the edge crossings, even-odd like `pointInRing`):
  Angkor Wat's placement went from 4.8 s to 0.11 s, Taj 287 -> 57 ms. The self-shadow caster bins the far mesh's
  triangles once per sun direction into a grid across the ray (brute force was ~0.3 s for 1000 triangles). The
  self-shadow sample falls back to the vertex lifted along its normal when the inward sample is shadowed (coarse
  curved tiers -- a far dome, a mid prang -- sat inside the far mesh and went black); the less shadowed one wins.
- **build.mjs AO**: the same fallback for the baked AO: when the inward sample reads < 0.75, the vertex lifted
  1.2 voxels along its normal is sampled too and the brighter value wins (coarse tiers on hollow shells were dark).
  Real crevices stay dark in both. Rebuilding the first seven changes their AO slightly (brighter in a few spots).
- **lib/asia.mjs** (new, additive): `latheFn` (a lathe from a profile function), `onionFn` (Mughal / Persian onion
  profiles), `finial` (stacked bulbs, optional crescent; `simple` for small / far ones), `beamQuad`, `chhatri` (the
  domed kiosk with a cut-out arcade), `curvedHipRoof` / `curvedPyramidRoof` / `curvedConeRoof` (East Asian roofs
  with sagging slopes and upturned corners), `skirtRoof` (the lower eave of double-eaved halls, Japanese castle
  tiers), `hall` (a timber hall: body, bracket band, single or double eaves, hip / xieshan / pyramid roof),
  `eastAsiaMats` (the textures + materials of a Chinese / Korean / Japanese hall in a palette: tiles, brackets,
  red lattice walls, marble balustrade cut-out, terrace face, paving), `balustrade`, `thaiRoof` (stepped Thai gable
  tiers with gold bargeboards and chofa), `prang` (Khmer / Thai corn-cob tower, `bud` = convexity), `bellChedi`
  (Sri Lankan bell chedi), `loft` (walls between two rings of equal length: tapering / flaring sections),
  `scaleRing`.
- **tools**: `tools/landmarks/lodsheet.mjs <id> [--az --el]` -- the four tiers side by side from one camera (the
  quickest check that the tiers look like the same building); `tools/landmarks/union_ring.mjs <id> <el> ...
  [--grow]` -- the union of several OSM outlines as one footprint ring (towers + links, a hall + its podium).
- **tests**: landmarks_test.mjs skips the fit-accuracy and IoU checks for `fit: { enabled: false }` models
  (multi-building precincts on unmapped terraces, the wall draped over the hills) and gives the synthetic scene room
  for the tallest model (`metersPerUnit = max(0.02, (top + 20) / 25000)`).

### Asian gotchas

- `lathe(..., { a0, a1 })` sweeps from a0 to a1 (degrees); `prism(..., { a0 })` only rotates. A lathe with
  `a0: 45` and no `a1` leaves a 45-degree wedge open (the first prangs were missing one). Use `a1: a0 + 360`.
- Rings must be CCW-from-above in this frame (`signedArea < 0`); a hand-written ring listed the other way extrudes
  inside out (Wat Arun's / Borobudur's redented terraces). Check with `signedArea`, or build rings with `ngon` /
  `rect` / the ref tools.
- Wings, sails and other free-standing quads whose winding is not obvious: orient them against the plan's centre
  (burj_al_arab.mjs `quadOut`) rather than guessing `flip`.
- A tall prang / chedi built of short 2-point lathe tiers needs the ledge between tiers closed (a 3-point profile)
  or the overhang leaves a ring open to the inside.
- The suite's landmark cameras used to aim at the model's bbox centre: for a wall 500 m long or a precinct of
  separate buildings they framed empty ground. Fixed by lmcams.js (below).
- Two Asian places fail generation with or without the landmarks (`texture coordinate out of s10.5 range` in a
  non-landmark chunk: bangkok_wat_arun, yangon_shwedagon; reproduced with `generate.mjs --no-landmarks`). Fixed
  (2026-12-02): the Thai-temple lower roof tier in buildings.js drew each eave edge as one quad, so a whole temple
  compound mapped as one building gave s > 1024 texels (chunk kind `bm`). It now splits the edge into pieces of
  <= 900 texels, each shifted by whole double periods. To find such a chunk: the error names the chunk index; its
  header `flags` byte is the CHUNK_KINDS index, and runDisplayList (dlsim.js) lists the offending triangles.
- 800 m+ rectangles: generation takes 100-470 s (1 km timed out at 600 s in the suite). Supertall places use 800 m.
  Burj Khalifa used to stand at 79 % there: lmplace.js gave a model 25500 units of vertical room. That is now
  `LM_ROOM` = 32500 units (exported): the level's lowest ground is y -1000, emitLandmark clamps vertices at 32000, so
  a top may reach ~31500. At 800 m (mpu 0.0267) that is 867 m, and the 828 m Burj is whole. Generic buildings stay
  capped at 30000 and the camera's far clip is 32000, so nothing else changes. landmarks_test's Eiffel check asserts
  against LM_ROOM.

## Suite cameras (`web/js/n64/lmcams.js`, Dec 2026)

level.js calls `planViews(l, pl, ctx)` for every placed landmark. It returns `views.{street, close, mid, overview}`,
each `{ mario, cam, focus, target, hide, cover }`, which is backwards compatible with the old fields. One planner
covers single buildings, long walls (Great Wall), precincts (Angkor, Potala, Sensoji), bridges (Golden Gate) and
groups and area models (Giza, the Kremlin):

- **What it aims at**: the model's far-tier triangles in world units. It drops impostor materials and triangles whose
  centroid lies outside the border, so a bridge only counts the part inside the rectangle. Then it takes their
  centroid and the 90 % mass radius. Sprawling models (radius > 60 m) are also split by k-means into parts, which
  give extra aim points.
- **Occluders** (`occluders`): ground (meshY), a grid of building boxes, tree crowns, and the forest canopy as a 2 m
  height grid from the 'forest' collision triangles. Angkor's mid camera stood inside the jungle canopy until the
  canopy was added.
- **Scoring** (`picture`): a 32 x 24 z-buffer raster of the triangles at the game's 45-degree vertical FOV. Each
  pixel is ray-tested against the occluders, and pixels beyond the fog distance are skipped. It returns the visible
  share of the frame (`cover`).
- **How a view is chosen** (`judge`): a 100-degree wide picture first finds the visible centroid, which becomes the
  aim. The game picture is then scored against a target fill.
  - Whole views (mid, overview) multiply the score by completeness squared: game-frame pixels / wide-frame pixels.
    Otherwise the Sagrada overview stood inside the model, and the Potala / Great Wall cameras showed one wall
    filling the frame.
  - Pictures cut at the frame edge and foreground clutter cost score. Clutter is a blocker in the first 15 m, or the
    model itself closer than 9 m. Without the second part, the Taj close camera faced the plinth wall at arm's
    length, Sensoji's street camera stood under the gate's eaves and St Basil's close view showed a dark band of
    gallery roof.
- **Where cameras may stand**:
  - High cameras (overview) only need to be inside the level and clear of blockers. The ground under them may be a
    roof or water. In Barcelona's dense blocks the free ground spots were all too close, and the 170 m Sagrada
    overview cut its towers off.
  - Mid may stand over water at the water's surface + 6 m. Without that, the Golden Gate's mid view was 57 % deck
    from the shore.
  - fit() frames a tower at 1.3 x its height, capped at 0.8 x FAR.
- **Candidates**: 16 directions x a few distances per view. Spots outside the border, inside a building or in a lake
  are rejected. Close avoids the street direction, and overview avoids mid's.
- **Focus**: placed 12 m in front of the camera along the aim. The base's page-cache prefetch centres on the camera
  focus (stream_update, PREFETCH 5000), so a focus at the model's centre 300 m away starved the pages round the
  camera. The Petronas mid shot showed only sky with `chunksMissing` > 0, which was not a PVS problem. For the same
  reason Mario is placed under the camera when that spot is free.
- **Checks**:
  - level.js logs each view's cover and warns below `LM_VIEW_MIN_COVER` (0.06).
  - landmarks_test.mjs "suite cameras" plans the views for nine shapes (Taj, Petronas, Great Wall, Angkor, Sensoji,
    Potala, Golden Gate, Kremlin, Giza) in a synthetic scene with a 60 m building block and a 40 m ridge. No camera
    may stand in a blocker, outside the level or under the ground. Every view must reach the minimum cover, and an
    independent re-measure must reach 0.8 x the minimum.
  - In game, the world suite's landmark_shots.py takes each view twice: as drawn, and with the landmark chunk kinds
    skipped. Its "model %" is the share of pixels that change, minus the same difference in the before ROM, so
    animation noise cancels. world.py marks a view `blind` below 6 %, and the sheet labels show "model X% (est Y%)".
- **Screenshot lag**: after writing `gE64DebugCam.skipKinds` the screenshot shows the old frame for a few frames. Three
  frames still showed the model; wait 10.
- **Streaming**: landmark_shots waits until `chunksMissing` is 0 (up to 90 frames) before each shot.

## Luminous stone (`lum`, Dec 2026)

light.js `shade` caps at 1, and a vertical wall in a high sun gets about 0.75 of it. White marble therefore read as
grey concrete: the Taj Mahal looked dull beside the generic white buildings. A material may now set `lum` (a light
gain, default 1), which multiplies the shade before the cap in lmplace.js and in the impostor bake (build.mjs writes
it into the materials).

- Values used:
  - Taj Mahal marble: 1.3. The shadowed sides keep a soft blue-grey from the sky term, and the lit ones go to white.
  - Wat Arun's porcelain and white stucco: 1.15.
  - Shwedagon's gold: 1.2, with a brighter base gold (#e3ae34): the old one read as ochre.
- Use `lum` for high-albedo stone, plaster or gilding only, not to fix a dark texture.
- Inlay and pattern on a white building:
  - Keep it sparse and pale. The Taj's black calligraphy frames are now mixed 60 % toward the marble, with small
    jasper and jade pietra-dura flowers.
  - Wat Arun's first porcelain texture packed saturated flowers at a 4-texel pitch, and in game it averaged into
    dark blue-grey. Fewer, smaller, pastel flowers mixed 60 % toward white read as porcelain on white.

## The model check (`tools/landmarks/check.mjs`, Dec 2026)

Every `build.mjs` run (also `--check`; not `--fast`) checks each model it builds after the asset's round trip and
**fails the build** (exit 1, `MODEL CHECK FAILED`) on any of these:

- **See-through faces** (transparent-looking faces): a software z-buffer with triangle ids renders the decoded
  near tier from 64 aerial views (elevations 8 / 25 / 50 / 82 degrees, 16 round, fov 50) and 24 eye-level views
  (1.7 m, at 1.02x and 0.7x the bounding radius, fov 70), with a ground plane at y 0 as an occluder. A pixel is
  see-through when the nearest surface is a **culled back face** and the nearest **drawn** surface lies more than
  max(3 cm, 0.4 % of the depth) behind it (two passes: all triangles, then drawn ones only; silhouettes and shared
  edges do not count). A bad pixel needs a bad neighbour; a triangle is an error from 4 px in its best view.
  Unculled (`cull: false`) cut-outs never count; xlu (layer 5) is ignored; views from inside a closed shape (culled
  back faces > 30 % of the model's pixels) are skipped. The mid tier (160 px) and far tier (120 px) get the aerial
  views too.
- **Cracks (pinholes)**: sky pixels between two drawn faces of equal depth (2 %) that meet (a vertex within 2 cm of
  the other's edges): error > 24 px, warning > 8.
- **Z-fighting**: coplanar same-facing triangle pairs (6 mm) whose overlap (Sutherland-Hodgman) is > 0.05 m2.
- **Normals against the winding** (dot < -0.5).
- **Texture coordinates out of s10.5** (as landmarks_test: clamped materials are not shifted by the emission; wrapped
  ones must fit after the whole-period shift): the generation would fail. Clamped coordinates off the texture (the
  edge texels smear over the face) are a warning (the Capitol's rusticated plinth below grade, the White House's piers).
- Warnings only: degenerate triangles (< 1e-5 m2), an alpha layer with no transparent texel / an xlu one fully
  opaque, floating parts (vertex-connected pieces, grown by box contact +-3 cm, that do not reach the ground).

`node tools/landmarks/check.mjs [ids] [--png dir] [--quiet] [--strict] [--write-baseline]` runs it alone;
`--png out/look/check` writes each failing view (magenta: this material's see-through pixels, orange: other
materials, red: pinholes) -- look at those first, then list the triangles (the material and the position in the
ERROR line). The ratchet: `tools/landmarks/check_baseline.json` holds the counts of the 133 models that were built
before the check (one line each: seeThrough, midSeeThrough, farSeeThrough, pinholes +6, zfight +0.05 m2,
normalsFlipped); they may not get worse, a model not in the file must pass clean. Fix a legacy model, then delete
its line (never raise one). `--strict` ignores the baseline.

The first full run (9 Dec 2026, 143 models): 9 pass clean (incl. the four DC models after their fixes), 17 have no
see-through face but other errors, 9 have 1-9 see-through triangles, 117 have 10 or more. Error lines: 390
see-through (near), 102 mid tier, 83 far tier, 90 z-fight, 3 pinholes; warnings: 37 floating parts, 18 zero-area,
5 pinholes, 1 alpha. Worst: chichen_itza, st_basils_cathedral (995), maracana (745), milan_cathedral (610),
st_pauls (596), sagrada_familia (532). Checked by eye: taj_mahal's 'recess' niches face inward, the Eiffel Tower's
first-floor deck has no underside (sky from below), Big Ben's belfry 'iron' is open from above.

What it found in the DC models, and the fixes (patterns to avoid):

- `tri()` with normals on every vertex **and** `flip: true`: the winding is made to oppose the normals (flip is
  applied after the normal-driven winding). The White House's bow walls and Lincoln's entablature faced inward.
  Never combine `flip` with `n`.
- Faces flipped "to be safe": the White House lawn slopes, retaining wall, pad and the Monument's kerb step were
  wrong because a `flip: true` was copied from a neighbour. An edge a -> b of a CCW ring faces out with the normal
  (-(bz - az), bx - ax) / L; `M.quad` is CCW seen from the front (right-hand cross of p1 - p0, p2 - p0).
- Pediments: the raking cornice, its roof and the fascia need `flip: s < 0` / `s > 0` per side; give the eave a
  soffit and the back a gable, or the roof is open from below and behind.
- Boxes on a band (entablatures, cornices): `skip` the bottom only where something covers it; open corners where
  offset faces meet: lengthen each offset face by the offset at both ends (Lincoln's coping), or mitre them.
- `polyFill` with holes makes long slivers that overlap after the 1/64 m quantisation (z-fight). Fill with
  rectangles cut on one conforming grid (every rectangle's edges + a fixed spacing: no vertex on a neighbour's
  edge) -- the Capitol terrace; the mesher splits opaque triangles with an edge > 20 m and >= 60 m2 at the longest
  edge, which makes T-junctions: cut big flat faces into <= 14 m cells yourself.
- Thin parapets: a band on a wall needs its inner face (and the top); the far tier's simplification must close
  shapes too (the Capitol's far cornice runs up to the balustrade's top and a roof closes it there).
- `box()` gives its top planar uv (x, z metres): with a clamped texture (`cms` / `cmt` 2) that is out of range far
  from the origin (the Capitol's portico cornice: t -1102 texels, landmarks_test fails, s10.5 overflows); pass
  `top: <untextured material>`.
- Duplicate soffits / decals in the same plane as their wall: z-fight; 2 cm decals pass the check only when nothing
  else lies in that plane.

## Gotchas

- A play test that passes every check and still exits with rc -11 (kyoto_kiyomizu, Dec 2026) crashed in the
  interpreter's teardown: the mupen core and GLideN64 are unloaded after the results are written. play_test.py now
  flushes its output and leaves with `os._exit(0)`. The crash did not come back in a rerun before the fix either,
  so it is intermittent. The rerun with the fix: rc 0, ground 16/16, roofs 8/8, walls 6/6, border 74/74.

- Node's `zlib.inflateSync` returns a pooled Buffer: `new Int16Array(buf.buffer, 0, n)` reads the pool from its start
  (garbage that looked like "E64M"); decode copies every array (`new Uint8Array(raw.subarray(...))`).
- Canvas.map must keep the alpha (it used to re-set every texel opaque: the Eiffel lattice was solid brown).
- Per-vertex AO / light on big faces: a 55 m roof quad whose four corners sit inside the minarets' bases was black;
  fixed by splitting big faces and sampling AO / shadows 1.5 m in from corners and out of buried geometry.
- Convex fans for floors: a concave podium (Sydney) gave downward-facing floor triangles; floors are triangulated.
- mupen64plus starts once per process: the before / after shots run the "before" ROM in a child process.
- The shared out/base ELF may belong to another branch's base: build the base for your checkout (byte-identical
  web/base) or the test camera's symbols are wrong (shots of the game camera instead of the views).
- Tall landmarks and the fog: the fog is complete at ~16350 units (164 m at 1:1); the Eiffel Tower's top fades from
  the street. Bigger rectangles (paris_eiffel is 400 m, 0.0134 m/unit) also keep the 330 m inside s16.
- Clamped textures (cms / cmt 2) are not shifted by the emission: their uv must stay inside texM. A decal quad
  written without `uv` gets metres (Notre-Dame's 17 x 20 m lancet panels on a texM [1, 1] 32 x 64 texture reached
  1312 texels: "texture coordinate out of s10.5 range", generation failed). Give decals explicit uv in 0..texM; the landmark test
  checks every asset.
- Wrapped textures: the emission shifts a triangle by whole 2 x size periods and halves only spans over 960 texels,
  so a span just under the builder's 900-texel split plus the shift can reach ~1080: keep long faces subdivided.
- Decals and z-fighting: a decal 5 cm in front of its wall fights it from 100 m (N64 and the preview); use
  >= 0.15-0.2 m (Notre-Dame's west front).
- Rings: `rect()` and `ngon()` are counter-clockwise from above (outside on the right when walking them), as are
  footprints; `extrude` / `band` / `parapet` need that winding to face out. A hand-written ring may be the other way
  round (Neuschwanstein's plinth rendered black): reverse it. build.mjs only fixes the footprint's and solids'
  winding.
- `rotateY(180)` to build the other half of an asymmetric part moves it to the wrong side (Cologne's north
  transept front went to x -15..1 instead of -1..15); mirror instead (`mirrorX` / `mirrorZ`).
- The whole near tier is drawn whenever the camera is within lodM.near of the model's box: for a 270 m palace that is
  almost always. Keep near light (subdivide only where AO needs it, details near only) and use a small lodM.near
  (Westminster 45 m); for area landmarks (the Kremlin, 700 m) near and mid are effectively always on, culled per
  block only: count them as always-drawn.
- The impostor (two crossed cards) cannot show a long or ring-shaped model (Westminster, the Colosseum): set
  lodM.far beyond the level's size so the far mesh stays.
- Area landmarks: a footprint covering the whole site removes every OSM building inside it. The Kremlin uses a band
  along its walls (one ring: round the outside, a slit, back round the inside) and lists the OSM ids of what it
  models; the rest stays generic. Its suite cameras fell outside the level (radius 400 m); lmcams.js now rejects spots outside the border.
- Bridges and ridge castles: `flatten: false` keeps the terrain (the river, the slopes); give the model its own
  plinth reaching well below 0 (Neuschwanstein's rock to -28 m, Tower Bridge's piers to -8 m).
- landmarks_test.mjs reads each model's SPEC: `budget` raises the triangle / collision limits, `area: true` (a band
  footprint: coarse fit) and `open: true` (nothing in OSM to replace, e.g. Stonehenge) relax the placement checks.
  the street. Bigger rectangles (paris_eiffel is 400 m, 0.0134 m/unit) also keep the 330 m inside s16. The
  Chrysler crown (200-319 m) and the Empire State mast are in the fog from every street camera of their places:
  the view distance (`detail.viewDistance` 20000 units, fog complete at 0.84 of it) is a level-wide budget, not a
  landmark setting -- a candidate for a per-level raise when a supertall landmark is placed (open).
- Int16 positions: the default 64 units/m holds +-512 m from the origin; a taller / longer model wraps silently
  (the CN Tower's antenna came back at -470 m and its impostor was a stub): `SPEC.unitsPerM`, and the builder throws.
- No mipmaps on the N64: a fine facade texture (0.1 m texels: window stripes) shimmers into moire from 100 m. Give
  mid / far tiers their own coarse texture (16x16 CI4 over 12-15 m, the stripes averaged) or a flat colour.
- Faces need vertices where their detail is: a statue's nose between two loft segments does not exist (loft
  `angles`); a polyFill whose fan centre sits inside a column gets black AO streaks across the whole lawn (cut the
  column's base out with `holes`).
- OSM rings come in either winding: extrude / stack need CCW-from-above (`ccwRing`), or the walls face inward.
- `M.quad` winding: give normals (`n`) when unsure -- with normals on all vertices the winding follows them (but
  never add `flip: true` to such a face: it then opposes them; the model check catches it).
- The validator's s10.5 failures in big rectangles (kerbs accumulating texture coordinates along a long straight
  street: `p_` chunks; the far ground `fof_`; water `w_`) were generator-wide, not landmark ones: level.js `addTri`
  now shifts such triangles by whole 512-texel periods (Nov 2026).
- Research anchors can be far off for long or spread structures (Golden Gate 332 m, the Giza group 85 m): the
  builder's WARN is expected there; the anchor is the model's origin (the mid-span, the group's centre).
- Statues on open ground (Christ the Redeemer) may have no OSM building in the scene to replace: the real-scene test
  accepts a placement by the anchor alone when nothing matched.
- Point monuments on open ground or a podium (Angel of Independence, Sydney Tower, Lalibela): their footprint
  (plinth, roundabout, pit) is a different shape from the small OSM ring of the column / shaft, so the fit drifts
  toward the wrong outline (Angel 16 m, Lalibela 8 m). When the research anchor sits within ~2 m of the OSM element
  (check: centroid of the element's ring in out/landmarks/ref/<id>.json, whose x / z are metres around the ref's
  own lat / lon, not the anchor), set `fit: { enabled: false }` and place by the anchor (Dec 2026).
- Undersides low over the ground bake black. The AO rays of a face looking down meet the builder's ground plane
  (y < 0) within `aoDist` (10 m), so a coping's 0.25 m overhang 4 m up (Lincoln's terrace, Dec 2026) became a hard
  black hairline on a bright wall in game. Turning its normal outward does not help: the rays still go down. Build
  low copings, sills and string courses flush (the top projects, nothing faces down), or keep the underside more
  than ~10 m up. The model check does not see this (it is light, not geometry): look at the in-game close shot.
- The suite's close camera can land inside a model's open pavilion (the Washington Monument's screening pavilion:
  a uniform dark frame, cover 0). Judge such a landmark by street / mid; `cover` 0 in landmark_shots.json flags it.
- The DC review pass (Dec 2026, every tier from all sides and at eye height with views.mjs / view.mjs) found faults
  the check passes, worth looking for in every model:
  - Overlaps 1-3 cm apart are not "coplanar" to the check (6 mm) but are 1-2 units at 64 units/m: they fight on the
    N64 (Lincoln's lawn under the landing, its cella floor 1 cm over the stylobate). Cut the lower surface out.
  - Walls running 2.5 m under the ground darken from their foot up: the buried vertices bake black AO and the
    vertex light smears it up the face. Split walls at grade (Jefferson, the Monument's shaft, White House `wallQ`).
  - One big quad for a flight of steps in mid / far shades with a diagonal and with the material's `lum` glares
    white against the near tier's stepped flight: strips plus a flat material at the near steps' mean tone (Capitol).
  - A facade texture reused on a retaining wall or a stair cheek shows windows in earth (White House).
  - A polygon approximated twice with different segment counts (a 9-sided bow under a 14-sided soffit) opens slits.
  - Balustrades and pedestals of a block poke through a portico's pediment roof: cut the run between the eaves.
- Preview caveat: views.mjs / view.mjs drop triangles crossing the camera plane, so a camera right next to a big
  face can show the building as see-through. Aim the same spot differently before calling it a fault.
- Buried vertices and AO (build.mjs, Dec 2026): a vertex under the grade (a retaining wall run down to -6 m) now
  samples its AO 1 m over the grade. Before, it baked the ground plane's full occlusion and the vertex light smeared
  it up the whole face (Lincoln's terrace wall darkened from its foot up; splitting the wall at grade instead made
  T-junctions with the coping that the check caught). Only models rebuilt since carry it.
- Far tiers seen from the whole level (a capitol from its mall): keep the rhythm, not the detail. A 4-texel-a-bay
  CI4 texture with soft, low-contrast windows reads as a facade without shimmering; a flat colour reads as a slab and
  a dark band (a loggia's depth) as a hole. Put the columns into such a band as light stripes.
- Texture rows must fill whole TMEM lines (8 bytes): a CI4 at least 16 texels wide, a CI8 8. A 4-texel CI4 built
  and passed the model check, then the level's display-list validator failed "chunk (lmf): tile reads TMEM that was
  never loaded" at the very end of a 40-minute core generation. check.mjs now fails the build on it (it also caught
  the Berlin TV tower's 8-wide mast texture). Narrow repeats: paint several periods into 16 texels, scale texM.
