# United States Capitol

Tier 2 · government · Washington, D.C., US (North America) · local name: United States Capitol (en)

## Location and orientation

- Centre: 38.88972, -77.00917 (OSM outline centre is 32 m away)
- Main axis bearing: 180° (osm way/66418809 min-area rectangle)
- OSM outline, minimum-area rectangle: 227.8 m x 108.0 m, long side at 180.0°
- Main facade faces: 270°
- Wikidata: [Q54109](https://www.wikidata.org/wiki/Q54109) · Wikipedia: https://en.wikipedia.org/wiki/United_States_Capitol · Commons: https://commons.wikimedia.org/wiki/Category:United_States_Capitol
- OSM: [way 66418809](https://www.openstreetmap.org/way/66418809) (outline)

## Dimensions

- Height: 88 m · footprint: 107 x 229 m
- dome top statue: 88 m
- statue of freedom: 5.9 m
- main body: 30 m
- drum peristyle top: 55 m
- length: 229 m
- width: 107 m
- dome diameter: 29 m
- peristyle columns: 36 m
- Wikidata says: height [88.0], width [400.0], length [500.0] (m)

## Materials and colours

- cast-iron dome painted white
- sandstone (painted) and marble wings
- white: `#ece9e1`
- shadow: `#c4bfb3`
- statue bronze: `#4d4a40`
- lawn: `#5f8d3e`
- terrace stone: `#cfc7b5`

## Defining features (most recognisable first)

1. tall cast-iron dome on a high drum ringed by 36 Corinthian columns, ribbed dome with windows, lantern with columns
2. Statue of Freedom (bronze) on top
3. long symmetric body: central rotunda block with Senate wing (N) and House wing (S), each with a pedimented portico
4. East front with a central pedimented portico and broad steps
5. West front with terraces and stairs over the Mall

- From far away: A white dome on a long colonnaded body at the end of the Mall.
- At street level: Broad stair cascades, columns, white dome above.

## Surroundings

- National Mall to the W (Reflecting Pool, Grant Memorial)
- Capitol grounds lawns
- Supreme Court and Library of Congress to the E

## How OSM maps it

- way 66418809: building=government, tourism=attraction, height=87.6, building:levels=3, building:material=marble, layer=1
- building:part ways within 250 m of the Wikidata point: 31 (23 with height, max 87.6 m), colours #40484a
- Notes: Building outline plus parts (dome as building:part with height).

## Reference views

- From the Mall (W) looking E up the terraces.
- East plaza frontal.
- Photos: https://commons.wikimedia.org/wiki/Category:United_States_Capitol

## SM64 modelling notes

- Budget: near ~5000 tris, far ~400 tris
- Near LOD: dome 24 segments with peristyle columns 36 x 8-sided
- Far LOD: dome + box
- Geometry vs texture: Dome, drum and porticos geometry; colonnade bays texture.
- Textures:
  - `capitol_facade` 64x64: colonnade window bays
- Scale and gameplay: Fits 1:1 vertically; 229 m long fits a 300 m level.

## Sources

- https://en.wikipedia.org/wiki/United_States_Capitol
- https://www.wikidata.org/wiki/Q54109
- https://www.openstreetmap.org/way/66418809
- Fame: 565884 English Wikipedia page views in 2025, 77 Wikipedia language editions

## Model notes

- OSM outline extruded with a facade texture, hipped wing roofs, three porticoes, Walter dome from the OSM part radii (drum, 36-column peristyle, ribbed dome, lantern, Statue of Freedom). Columns are light prisms (60 of them).
- Sheets: out/look/landmarks/us_capitol_model.png; in game: out/look/landmarks/ingame_dc_us_capitol.jpg (world places dc_us_capitol).
- Rebuilt (Dec 2026, earth64-dc; `fit` off, anchor = the dome's axis + AX): the real outline with the five loggias, 4.6 m giant-order bays (ground floor rustication, principal and upper windows), entablature / cornice / balustrade with pedestals, the three pedimented East Front porticoes on rusticated podiums with their steps and sculpted tympana, the wings' hipped roofs and the old chambers' small domes; the dome after Walter (drum windows, 36-column peristyle, attic, brackets, the ribbed semi-elliptic shell with three rows of lucarnes, lantern with 12 columns, Statue of Freedom at 87.6 m); the West Front terrace (64.7 m out, its retaining wall to -12 m, balustrade, the central flight of 17.8 m and the landing). 227 x 108 m, 87.6 m (real 229 / 88). Triangles near 16334 / mid 7298 / far 2306, collision 1096, 276 KB. Passes the model check clean: the terrace platform is cut on one conforming grid (no slivers / T-junctions), the parapet bands are mitred at the corners with end caps at the stairs, mid / far reuse the near's cuts (3 bays a piece mid, one an edge far). The far tier is the one the whole Mall sees: lodM far 20000.
- Far tier (Dec 2026, review): the whole Mall sees it. Flat white walls with the loggias as dark bands read as a slab
  with a hole in the front from 800 m. Now: tiny low-contrast textures (4 texels a bay; soft grey windows, no dark
  glass, so no moire from 2 km) on the walls, the drum and the dome, and the loggias as light column stripes on
  their shadow, one period per column. Mid / far stair slopes are strips in a flat tone matching the near steps.
