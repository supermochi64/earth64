# Washington Monument

Tier 2 · monument · Washington, D.C., US (North America) · local name: Washington Monument (en)

## Location and orientation

- Centre: 38.88948, -77.03524 (OSM outline centre is 3 m away)
- Main axis bearing: 0° (curated)
- OSM outline, minimum-area rectangle: 17.1 m x 17.0 m, long side at 89.9°
- Main facade faces: n/a
- Wikidata: [Q178114](https://www.wikidata.org/wiki/Q178114) · Wikipedia: https://en.wikipedia.org/wiki/Washington_Monument · Commons: https://commons.wikimedia.org/wiki/Category:Washington_Monument
- OSM: [way 766761337](https://www.openstreetmap.org/way/766761337) (outline)

## Dimensions

- Height: 169.05 m · footprint: 16.8 x 16.8 m
- pyramidion base: 152.4 m
- colour change: 46 m
- observation level: 152 m
- base side: 16.8 m
- top side: 10.5 m
- pyramidion height: 16.8 m
- flag ring count: 50 m
- Wikidata says: height [169.05] (m)

## Materials and colours

- marble, granite and bluestone gneiss
- aluminium capstone
- marble lower: `#ece6da`
- marble upper: `#e0d8c8`
- shadow: `#b6ae9f`
- lawn: `#5f8d3e`

## Defining features (most recognisable first)

1. slender tapering white marble obelisk with a pyramidion top
2. visible change in marble shade at ~46 m (construction pause)
3. small observation windows near the top (2 per face)
4. ring of 50 American flags around the base
5. on a grassy mound in the middle of the National Mall

- From far away: A white needle in the middle of the Mall.
- At street level: Flag ring, plain marble walls.

## Surroundings

- National Mall (Capitol 2.3 km E, Lincoln Memorial 1.3 km W)
- Reflecting Pool
- White House to the N

## How OSM maps it

- way 766761337: building=civic, man_made=obelisk, historic=monument, tourism=attraction, height=169.294, roof:shape=pyramidal, roof:height=16.76, roof:colour=white, building:material=stone
- building:part ways within 250 m of the Wikidata point: 0 (0 with height)
- Notes: One square way with height tag. The generic generator produces a box with a flat top: needs the taper and pyramidion.

## Reference views

- From the Lincoln Memorial steps looking E across the Reflecting Pool.
- Photos: https://commons.wikimedia.org/wiki/Category:Washington_Monument

## SM64 modelling notes

- Budget: near ~200 tris, far ~20 tris
- Near LOD: tapered prism + pyramidion + windows
- Far LOD: same
- Geometry vs texture: Pure geometry, the colour change via vertex colours.
- Textures:
  - `wm_marble` 32x32: marble courses
- Scale and gameplay: Fits 1:1 (169 m).

## Sources

- https://en.wikipedia.org/wiki/Washington_Monument
- https://www.wikidata.org/wiki/Q178114
- https://www.openstreetmap.org/way/766761337
- Fame: 486292 English Wikipedia page views in 2025, 70 Wikipedia language editions

## Model notes

- tower.mjs obelisk with the two marbles split at 46 m, observation windows, ring of 50 flags (near), plaza with a hole round the base.
- Sheets: out/look/landmarks/washington_monument_model.png; in game: out/look/landmarks/ingame_dc_washington_monument.jpg (world places dc_washington_monument).
- Rebuilt (Dec 2026, earth64-dc): the two marbles at 45.7 m, observation windows and warning lights, the 2005 plaza (ring walk, 50 flags from OSM), the screening pavilion. Triangles near 2290 / mid 894 / far 108, 40 KB. Passes the model check clean: the paving is square-to-circle quads (no holed polyFill slivers), the kerb's inner step faced down.
