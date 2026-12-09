# Earth 64: the look (art direction and texture formats)

Goal: every level should look like the real place, with fitting textures, not a generic grid of windows.

What v1 does wrong (seen in-game): every wall has the same grey window grid; the ground is the raw
satellite photo - blurry at Mario's eye level, with cars, people and building shadows/lean baked in; all
roofs flat; flat sky gradient; trees are flat cross-quads.

## Target

A polished, modern N64 hack (think the best RHDC / Kaze-style levels): crisp, tileable, hand-made-looking
textures at N64 resolution, clear colour design, warm baked sunlight with soft ambient occlusion and baked
shadows, atmospheric fog into a real skybox. And it must be recognisably THAT place: layout, colours,
materials, building styles and heights come from the real data and the photo.

Principles:
1. **Semantic, not photographic, up close.** Up close, everything uses clean material textures (asphalt,
   pavers, cobblestone, grass, facade styles, roof tiles); the satellite photo drives *which* material goes
   where and *what colour* (tints), and stays visible where nothing better is known (e.g. unknown ground,
   flat roofs of low buildings seen from above).
2. **Fitting styles.** Facade/roof style per building from region (lat/lon → city/country heuristics), height,
   footprint, roof colour in the photo, OSM colour/material tags when present. Paris → Haussmann limestone +
   zinc mansard; Vienna → baroque/Gründerzeit stucco in pastels; Rome → ochre/terracotta plaster with
   shutters; Hamburg → red brick; Manhattan → brownstone, brick, art-deco stone, glass towers; alpine
   villages → chalets with wood balconies and pitched roofs; generic modern → glass/concrete offices etc.
   Variety inside a style (several variants + tint + per-building seed) so no two neighbours look identical.
3. **Real architecture, cheaply.** Storeys aligned to the wall height, bays aligned to the wall length, a
   distinct ground floor (shops, doors, arcades), cornices/roof edges as geometry, pitched/hipped/mansard roofs
   (from tags, else inferred: small European buildings get pitched roofs in a roof colour from the photo).
4. **Light.** Sun direction + warm key / cool ambient, baked as vertex colours; building shadows baked onto the
   ground and onto lower buildings; AO at wall bases and corners; slightly darker street canyons.
5. **Stay inside the budgets.** 30 fps in ares on all fixtures (tests/n64/view_cost.mjs, tests/n64/emu/ares_fps.py),
   the RAM rule (blob + 48·surfaces + 8·cellNodes ≤ 4.85 MB, see FORMAT_NOTES A*), F3DEX2 32-vertex loads,
   TMEM 4 KB. A shared texture library costs little (each texture once); spend RAM on look, not on waste.
   Collision stays exactly as solid and correct as now (tests must keep passing).

## Texture library format

`web/assets/textures/` holds source PNGs (tileable, orthographic, evenly lit, neutral enough to tint) and
`web/assets/textures/manifest.json`:

```json
{
  "version": 1,
  "textures": {
    "<name>": { "file": "facade/haussmann_upper_a.png", "n64": { "format": "ci4|ci8|rgba16|i4|i8|ia8|ia16",
                "w": 32, "h": 64 }, "wrap": "repeat|clamp|mirror", "meters": [3.0, 3.2], "tint": true, "alpha": false }
  },
  "facades": {
    "<style>": { "upper": ["<tex>", ...], "ground": ["<tex>", ...], "storey": 3.2, "groundStorey": 4.2,
                 "bay": 3.0, "cornice": "<tex>|null", "roof": ["<roofstyle>", ...], "colors": [[r,g,b], ...],
                 "region": ["paris", ...], "kinds": ["residential", ...], "minH": 0, "maxH": 40 }
  },
  "roofs":   { "<roofstyle>": { "tex": "<tex>", "pitched": true, "color": [r,g,b] } },
  "ground":  { "<material>": { "tex": "<tex>", "detail": "<tex>|null" } },
  "sprites": { "<tree kind>": { "tex": "<tex>", "heightM": 10 } },
  "sky":     { "<name>": { "file": "sky/<name>.png", "fog": [r,g,b], "sun": [x,y,z] } }
}
```

`n64` is the size/format the compiler should use in the ROM (the PNG may be larger; the compiler downsamples
with the agreed filter). `meters` = real-world size one repeat covers. Names are stable once published; add,
don't rename. Facade styles needed at least: haussmann, vienna_stucco, mediterranean, brick_warehouse,
brownstone, artdeco_stone, glass_tower, modern_office, concrete_residential, plaster_generic (tintable),
alpine_chalet, church_stone, industrial, suburban_house. Ground materials at least: asphalt, asphalt_lane
(markings handled by compiler), sidewalk, cobblestone, plaza_stone, grass, park_lawn, dirt, gravel, sand,
water, rail. Roofs: terracotta, slate, zinc, copper, gravel_flat, tar_flat, wood_shingle, glass.

Missing library entries fall back to placeholders with the same names.

## v3 (2026-11-28): beauty first, no memory constraints

The target is emulators, not console memory limits: look as good as possible while running smoothly.

- The ONLY hard constraints now: it runs smoothly (30 fps) in common emulators - measure in mupen64plus
  (HLE RSP, GLideN64 and Glide64; the class of Project64/simple64/RetroArch users) on all fixtures, and keep
  ares (cycle-accurate RSP) playable (report it; ≥ 25 fps in typical views is acceptable) - and gameplay/collision
  stay perfect (tests must pass). ROM size may go up to 64 MB. Console accuracy does not matter.
- Memory: the RAM budget is lifted by **texture streaming**: textures live in ROM pages per chunk and
  are DMA'd into an LRU cache in RAM when their chunk is drawn; shared library textures stay resident. Look code
  registers textures as now and stop rationing them; the packer decides where they live.
- Spend it on: much higher texel density (ground ~5–8 cm/texel near streets, roof crops, facade variants), patterns
  that show in every plugin (bake them into the texture, don't rely on 2-cycle detail only), landmarks, geometry
  detail (balconies, dormers, chimneys, awnings, kerbs, quay walls, fountains), more and better vegetation.

## Beauty pass (2026-12-07): the photo decides regions, never texels

- Ground the map does not name is still classified from the photo, but **as regions**: a class island smaller than a
  real lot, bed or lawn joins what surrounds it (town: asphalt < 45 m2, dirt / soil < 30, lawn < 8; natural ground
  < 5), and sidewalks paint over photo classes. The photo's shadows, tree crowns, building lean, cars and parasols
  must never show up as ground material -- no camouflage blotches on pavements or beaches
  (docs/knowledge/engineering/ground.md).
- Natural ground takes the photo's colour at ~1 m only where it agrees with the colour at ~6 m; small things lying on
  it fade out.
- A repeating pattern must not read as a lattice from above: natural patterns fade with texel size (paving keeps its
  joints by contrast).
- Mid-distance trees: the opaque core stays inside the leaf cards (no dark diamonds), 8 cards.
