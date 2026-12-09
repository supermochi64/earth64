# White House

Tier 1 · government · Washington, D.C., US (North America) · local name: White House (en)

## Location and orientation

- Centre: 38.89768, -77.03653 (OSM outline centre is 4 m away)
- Main axis bearing: 90.1° (osm relation/19761182 min-area rectangle)
- OSM outline, minimum-area rectangle: 52.3 m x 33.7 m, long side at 90.1°
- Main facade faces: 0°
- Wikidata: [Q35525](https://www.wikidata.org/wiki/Q35525) · Wikipedia: https://en.wikipedia.org/wiki/White_House · Commons: https://commons.wikimedia.org/wiki/Category:White_House
- OSM: [relation 19761182](https://www.openstreetmap.org/relation/19761182) (outline)

## Dimensions

- Height: 21.3 m · footprint: 26 x 51.2 m
- south facade: 21.3 m
- north facade: 18 m
- balustrade: 18 m
- residence: [51.2, 26]
- north portico columns: 8 m
- south portico columns: 6 m
- wings length: 40 m
- Wikidata says: height [21.33], width [46.3], length [51.2] (m)

## Materials and colours

- Aquia Creek sandstone painted white
- slate/copper low roof hidden behind a balustrade
- white paint: `#f4f3ee`
- shadow: `#c9c8c0`
- roof: `#7f8486`
- lawn: `#5f8d3e`
- windows: `#2e3438`
- fence: `#1f1f1f`

## Defining features (most recognisable first)

1. white neoclassical Palladian mansion, symmetrical
2. North facade (Pennsylvania Ave): pedimented portico with Ionic columns (porte-cochère) over the entrance, 2 storeys visible
3. South facade: semicircular portico with 6 Ionic columns and the Truman balcony, 3 storeys visible (ground floor exposed)
4. balustrade around the flat roofline, alternating triangular and segmental window pediments
5. low West Wing (Oval Office) and East Wing colonnades on either side
6. large lawns, fountains, black iron fence

- From far away: A low white house with a rounded portico behind lawns and a fountain.
- At street level: Black fence, lawn, white portico with columns, flag on the roof.

## Surroundings

- North Lawn and Pennsylvania Ave/Lafayette Square
- South Lawn and the Ellipse
- Treasury building E, Eisenhower Executive Office Building W

## How OSM maps it

- relation 19761182: building=government, building:levels=5, building:colour=white, type=multipolygon
- building:part ways within 250 m of the Wikidata point: 53 (44 with height, max 23.0 m), colours white
- Notes: Wikidata OSM relation 3461864 (outline with inner courtyards?); wings separate ways. Generic generator makes white boxes without porticos.

## Reference views

- From the Ellipse looking N at the south portico with fountain.
- From Pennsylvania Ave looking S at the north portico.
- Photos: https://commons.wikimedia.org/wiki/Category:White_House

## SM64 modelling notes

- Budget: near ~3000 tris, far ~200 tris
- Near LOD: body + porticos with 14 columns (8-sided), balustrade
- Far LOD: white box + half-cylinder
- Geometry vs texture: Porticos/columns geometry, window pediments texture.
- Textures:
  - `wh_windows` 64x64: sash windows with pediments on white
  - `balustrade` 32x32: balusters alpha
- Scale and gameplay: Fits 1:1 (small: 51 m). Fence as collision; lawn open.

## Sources

- https://en.wikipedia.org/wiki/White_House
- https://www.wikidata.org/wiki/Q35525
- https://www.openstreetmap.org/relation/19761182
- Fame: 1620212 English Wikipedia page views in 2025, 143 Wikipedia language editions

## Model notes

- Block = facade texture (pedimented windows) on the 52 x 26 m box, low hip roof + 8 chimneys; north portico (porte-cochere, pediment, steps) and the south bow portico (6 columns, Truman balcony). Footprint = OSM relation + the north portico.
- Sheets: out/look/landmarks/white_house_model.png; in game: out/look/landmarks/ingame_dc_white_house.jpg (world places dc_white_house).
- Rebuilt (Dec 2026, earth64-dc): the real section (South grade y 0, North Lawn +2.9 m with the areaway), 11 x 5 bays with alternating pediments, the 1927 third storey and chimneys, the north porte-cochere (OSM column ways) with fanlight and lantern, the south bow portico (six two-storey Ionic columns on r 7.74 m, Truman Balcony, curved double stairs). Triangles near 5430 / mid 2863 / far 703, 102 KB. Passes the model check clean (0 see-through / 0 z-fight / 0 flipped): the bow walls had `flip` with normals (inward), the lawn slopes, retaining wall and pad faced down, the pediment's raking roof was open from below, the plinth top was a holed polyFill (slivers).
