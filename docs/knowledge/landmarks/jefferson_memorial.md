# Thomas Jefferson Memorial

Washington, D.C., US · memorial · on the Tidal Basin's south shore, due south of the White House (1.81 km).
Added Dec 2026 for the DC showcase map (earth64-dc); record in landmarks.json.

## Location and orientation

- Anchor (the rotunda's axis): 38.88138, -77.036555. Taken from the drum's ring among the DC core's vector-tile
  building parts (frame of the dc_core scene: x -763.9, z 956.9); the parts' first guess (-763.5, 953.5) is the
  bounding box of the whole complex, 3.4 m north of the axis.
- The entrance faces north across the Tidal Basin to the White House; the steps rise from the water side.
- Model: `bearing: 0`, `fit: { enabled: false }` (the parts are ML outlines: a ring for the drum, an annulus for the
  terrace, rectangles for the portico and the stair plaza).

## Dimensions (sources below)

- Road to the top of the dome 39.42 m (129 ft 4 in); floor to the dome's outside top 29.16 m (95 ft 8 in), so the
  floor stands 10.26 m over the plaza; floor to the inside of the dome 27.94 m (91 ft 8 in); the dome 1.22 m thick.
- Diameter of the building 50 m (165 ft), circumference ~158 m (519 ft); portico 31 m (102 ft) wide.
- 26 Ionic columns in the circular colonnade (the 26 states at the end of Jefferson's presidency), 12 in the portico
  (eight in front, seven bays; two bays deep at the sides), 4 in each of the chamber's openings; ~13 m (43 ft) tall,
  1.6 m (5 ft 3 in) thick; bays 2.1 m clear in the portico.
- Statue (Rudulph Evans, bronze, 1947) 5.79 m (19 ft) on a 1.83 m (6 ft) pedestal of black Minnesota granite.
- OSM / vector-tile parts (heights over their ground): terrace 3.7 m (an annulus r ~28-45 m), the stair plaza in
  front 3.8 m (63 x 20 m), a portico part 24.3 m, the pediment part 24.3-28.3 m, a ring 16.3-24.3 m (r ~23.5: the
  entablature and attic), the dome 16.3-39.3 m (34 m across), the drum ring r 17-19 m to 29.3 m. The parts put the
  floor at ~3.3 m; the NPS figures (10.26 m) are used.

## Materials and colours

- Exterior: white Imperial Danby marble (Vermont) `#f1eee6`; shadow `#d2cdc1`.
- Interior walls: Georgia white marble; floor: Tennessee pink marble `#c9b9ab`; ceiling: Indiana limestone `#ddd5c4`.
- Terrace, buttresses and lower steps: granite `#bdb5a8`.
- Statue bronze `#4b4336`; pedestal black granite `#2e2c29`.

## Defining features (most recognisable first)

1. The shallow dome over a ring of Ionic columns: a Pantheon-like rotunda (Pope's model: the Pantheon and
   Jefferson's Rotunda at the University of Virginia).
2. The north portico: eight columns under a pediment with Adolph Weinman's sculpture of the Committee of Five
   (Jefferson standing before Franklin, Adams, Sherman and Livingston).
3. The broad flight of steps from the Tidal Basin, flanked by granite buttresses.
4. Inside: the standing bronze Jefferson, the four inscription panels (the Declaration, the Virginia Statute for
   Religious Freedom, Notes on the State of Virginia, a letter of 1816) and the frieze round the dome's spring.
5. The stepped rings round the dome's base and the attic over the colonnade.

- From far away: a white low dome on a colonnade across the water, the portico facing the Mall.
- At street level: the steps, the portico's columns, the dark chamber with the statue.

## Model (tools/landmarks/models/jefferson_memorial.mjs, Dec 2026)

- Every round part (terrace, podium, circular steps, floor, chamber wall, the outer shell, the inner dome) uses one
  shared list of angles (64 near / 40 mid / 24 far plus every corner angle), and outlines that are unions of a
  circle and the portico's rectangle measured along the same rays (`outR`): all rings share vertices, no cracks or
  T-junctions; the four circular steps run into the portico's podium front as stacked risers in one plane.
- The outer shell (the colonnade's ceiling, the entablature, cornice, attic, three stepped rings, the dome) is one
  surface of revolution; the portico block (entablature, cornice, pediment, roof back into the rings) is closed and
  interpenetrates it, its soffit 0.1 m lower than the colonnade's (no shared plane).
- `face()` turns every hand-made quad to face a given direction: no `flip` by hand.
- Far: no chamber (the openings are dark panels proud of the wall, closed at the ends and top), no circular steps,
  4-sided columns.
- Triangles near 12904 / mid 7056 / far 1684, collision 1708; passes the model check (0 see-through, 0 z-fight,
  0 flipped; 2 pinhole pixels, a warning).
- The chamber's openings hold four columns each (two pairs through the wall's depth, slimmer, plain Ionic; mid
  6-sided shafts; far: the dark panels).
- Not modelled: the interior frieze text, the
  lower terrace's lawns and the outer ring walk (OSM footway r ~59 m), the statue's face.

## Sources

- https://en.wikipedia.org/wiki/Jefferson_Memorial (architects, dates, colonnade count, portico bays, materials,
  statue, orientation)
- NPS fact list as quoted on https://www.flickr.com/photos/bootbearwdc/32971256/ and
  https://answers.yahoo.com/question/index?qid=20060911093331AArYlrL (heights 129 ft 4 in, 95 ft 8 in, 91 ft 8 in;
  165 ft; 102 ft portico; statue and pedestal)
- https://cherryblossomwatch.com/exploredc/jefferson-memorial/ (54 columns: 26 + 12 + 4 x 4; 43 ft)
