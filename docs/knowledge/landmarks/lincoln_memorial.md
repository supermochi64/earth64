# Lincoln Memorial

Tier 2 · monument · Washington, D.C., US (North America) · local name: Lincoln Memorial (en)

## Location and orientation

- Centre: 38.88928, -77.05014 (OSM outline centre is 8 m away)
- Main axis bearing: 0° (osm way/398769543 min-area rectangle)
- OSM outline, minimum-area rectangle: 57.4 m x 37.2 m, long side at 0.0°
- Main facade faces: 90°
- Wikidata: [Q213559](https://www.wikidata.org/wiki/Q213559) · Wikipedia: https://en.wikipedia.org/wiki/Lincoln_Memorial · Commons: https://commons.wikimedia.org/wiki/Category:Lincoln_Memorial
- OSM: [way 398769543](https://www.openstreetmap.org/way/398769543) (outline), [way 1332068226](https://www.openstreetmap.org/way/1332068226) (area)

## Dimensions

- Height: 30 m · footprint: 36.1 x 57.8 m
- columns: 13.4 m
- attic: 30 m
- statue seated: 5.8 m
- columns: 36 m
- steps from pool: 58 m

## Materials and colours

- Colorado Yule marble
- Indiana limestone interior
- Georgia marble statue
- marble: `#eeece5`
- shadow: `#bdb8ad`
- attic: `#e4e0d6`
- interior: `#cfc7b6`
- pool: `#6d8c96`

## Defining features (most recognisable first)

1. Greek Doric temple form with 36 columns all round (one per state at the time)
2. flat attic (no pediment) with carved state names and garland swags
3. entrance on the long east side facing the Reflecting Pool
4. giant seated Lincoln statue visible through the central columns
5. broad stair ascending from a plaza

- From far away: A white flat-topped colonnaded box at the end of the long pool.
- At street level: Steps, columns, and the statue in the dim interior.

## Surroundings

- Lincoln Memorial Reflecting Pool to the E
- Potomac to the W
- Memorial Bridge

## How OSM maps it

- way 398769543: building=yes, building:part=no, historic=monument, tourism=attraction, memorial=person, layer=1
- way 1332068226: leisure=park
- building:part ways within 250 m of the Wikidata point: 54 (54 with height, max 30.0 m), colours brown, lightgray
- Notes: Building way; the generic generator gives a box.

## Reference views

- From the Reflecting Pool looking W.
- Inside: Lincoln statue.
- Photos: https://commons.wikimedia.org/wiki/Category:Lincoln_Memorial

## SM64 modelling notes

- Budget: near ~2500 tris, far ~150 tris
- Near LOD: 36 columns 8-sided with fluting texture, statue 400
- Far LOD: box
- Geometry vs texture: Columns geometry.
- Textures:
  - `doric_flute` 32x32: fluted column
- Scale and gameplay: Fits 1:1.

## Uncertain

- curated axis 90 deg differs by 90 deg from the OSM outline's 0.0 deg; the OSM value is used

## Sources

- https://en.wikipedia.org/wiki/Lincoln_Memorial
- https://www.wikidata.org/wiki/Q213559
- https://www.openstreetmap.org/way/398769543
- https://www.openstreetmap.org/way/1332068226
- Fame: 219690 English Wikipedia page views in 2025, 53 Wikipedia language editions

## Model notes

- 36 Doric columns from the OSM column parts (4.9 m bays), cella with the open east front and a seated Lincoln, frieze and attic textures, east steps. Fit IoU 0.50 against the scene (rough merged footprints); vs the OSM element itself within the test tolerance.
- Sheets: out/look/landmarks/lincoln_memorial_model.png; in game: out/look/landmarks/ingame_dc_lincoln_memorial.jpg (world places dc_lincoln_memorial).
- Rebuilt (Dec 2026, earth64-dc) from OSM's parts: terrace wall, the Lincoln Steps (23 + 18 + the stylobate), 36 fluted Doric columns + 2 in antis, the frieze and attic texts, the seated Lincoln in the chamber. Triangles near 7008 / mid 1865 / far 444, 99 KB. Passes the model check clean: the entablature faces pointed inward (normal formula), the offset bands left open corners (now lengthened by the offset), the coping is an open mitred chain round the terrace with its lip and end caps. Open: building t122687990_19321 (OSM, part of the memorial's grounds) still overlaps 360 m2 (lint), the circle's stepped landings are not modelled.
