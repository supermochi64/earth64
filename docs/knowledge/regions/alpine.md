# The Alps: villages, mountain roads and ski areas

For AT, CH, LI and the Alpine edges of DE (Bavaria), FR (Savoie), IT (South Tyrol, Aosta, Lombardy), SI.
Road signs, plates and EU basics are in `europe_vienna_signs.md`; country pages hold the national differences
(sign colours, languages). Some details are general field knowledge that no fetched source spells out.

## The village, as a level artist builds it

- **Layout**: a church with a tall spire (onion dome in Catholic Austria, Bavaria and parts of eastern Switzerland;
  plain pointed spire in Protestant Swiss villages) on a small square, a fountain in front, a Gasthof or Hotel
  facing it, the municipal office (Gemeindeamt AT / Gemeindehaus CH), a fire station with a tall hose-drying tower,
  then houses strung along one main road and up the slopes.
- **Houses (chalet type)**: masonry ground floor rendered white or cream, one or two upper floors of dark
  sun-browned larch or spruce (#5a3b24 to #7a5232), wide low-pitched gable roof (20-30 degrees) with eaves projecting
  1-1.5 m, a full-width wooden balcony with cut-out balusters on each upper floor, small windows with green or
  red-white shutters (AT).
  - Tyrol and Bavaria: painted facades (Lüftlmalerei: saints, window frames, sundials) on the plaster.
  - Engadin (Graubünden): thick white stone houses with deep funnel windows and grey-white sgraffito borders, a big arched barn door.
  - Valais and Ticino: grey gneiss stone-slab roofs (piode), dark timber granaries on mushroom-shaped stone feet
    (Valais "raccard"/"Stadel").
- **Firewood** stacked neatly under the eaves and along the south wall, 1-2 m high.
- **Barns and hay sheds** scattered on the meadows, dark timber, often without windows.

## Props (ids from `_prop_ids.md`)

| id | Alpine version | size (m) |
|---|---|---|
| `fountain` | village fountain: a long wooden or stone trough (2-4 x 0.8 x 0.7 m) fed by a spout from a wooden or stone column (1.5-2 m), water running all the time, often a flower tub on the column; drinking water in CH | 3 x 0.8 x 1.8 |
| `shrine` | Marterl / Bildstock: a wooden crucifix 2.5-3 m under a small gabled roof, or a painted pillar shrine with a niche, at field edges, crossroads and passes (Catholic AT, Bavaria, South Tyrol, Valais, Ticino, Catholic central Switzerland). Also small roadside chapels (Kapelle) 3 x 3 x 5 m | 0.8 x 0.4 x 2.8 |
| `flag_pole` | national and canton/state flags on white poles; in CH many houses hang the canton or Swiss flag from a window or balcony | 0.1 x 0.1 x 8 |
| `planter` | wooden tubs of geraniums at the door and fountain | 0.8 x 0.5 x 0.5 |
| `bench` | a plain wooden plank bench at viewpoints, often donated by a local club, with a small plaque | 1.8 x 0.5 x 0.8 |
| `bus_stop_pole` | the Postbus/PostAuto stop; see the country pages | |
| `memorial` | war memorial by the church (AT, Bavaria) | |

New ids for this page (not yet in `_prop_ids.md`):

| id | what it is | size (m) |
|---|---|---|
| `hiking_signpost` | a metal pole with stacked pointed direction blades for walkers (CH yellow, AT yellow with red-white-red tips); below it a white location plate with the place name and altitude | blades 0.6 x 0.15, pole 2.5 |
| `trail_marker` | paint stripes on rocks, trees and posts: CH yellow rhombus (Wanderweg), white-red-white (Bergwanderweg), white-blue-white (Alpinwanderweg); AT red-white-red with a trail number | 0.15 x 0.1 |
| `ski_lift` | chairlift or T-bar: steel lattice or tube towers 8-15 m, cable, a bottom station with a shed; orange or blue chairs | towers 1 x 1 x 12 |
| `snow_pole` | tall thin poles at road edges that show the road under snow, orange-red or red and white | 0.05 x 0.05 x 2.5 |
| `avalanche_fence` | rows of steel snow-bridges on steep slopes above villages | 4 x 0.2 x 3 |

## Hiking signs (very recognisable, put one at every path junction)

- **Switzerland** (Schweizer Wanderwege, about 65,000 km, uniform since 2008):
  - Wanderweg: **yellow** direction blades (#f9d300 about), black text, a yellow rhombus as the trail mark between posts.
  - Bergwanderweg: yellow blade with a **white-red-white tip**; white-red-white paint stripes.
  - Alpinwanderweg: **blue** blade with a white-blue-white tip, white text; white-blue-white stripes.
  - Each blade lists destinations nearest first, with the walking time (no breaks); a white location plate on top gives
    the place name and its altitude above sea level. Green fields carry route numbers. Write times as "1 h 30 min".
- **Austria**: trails marked with **red-white-red** paint stripes, often with the trail number in the white band;
  signposts are yellow with black text, a red-white-red stripe, and times in hours ("Std.").
- Italy (CAI) also uses red-white-red; Germany varies by club. The Swiss yellow is the strongest single signal.

## Mountain roads and transport

- **Yellow postbus** (CH PostAuto): yellow coaches with a three-tone horn on mountain routes since 1923; on signed
  mountain postal roads (yellow post horn on a blue square) the postbus has priority. Liechtenstein uses the Swiss system.
  In Austria the Postbus is part of ÖBB today.
- Hairpin roads with low stone or concrete walls and steel crash barriers, avalanche galleries (concrete roofs over the road),
  cattle grids, cow bells; cows and sheep on the road in summer.
- Cable cars (Seilbahn) and rack railways at resorts.

## Ski areas (winter levels)

- Piste markers: poles beside the piste, coloured by difficulty: blue (easy), red (intermediate), black (difficult);
  in CH and AT these are the standard colours.
- Valley station with a ticket hall, ski racks (wooden or steel bars), ski-school flags, après-ski huts with music,
  big snow cannons on stands, parked snowcats.
- Wooden mountain huts (Hütte) with sun terraces, deck chairs and parasols.

## Liveliness

- `flower_boxes`: red and pink geraniums in window boxes on every balcony from May to October, very dense in Tyrol,
  Bernese Oberland and Appenzell.
- Laundry on balcony racks, a dog on a doorstep, a tractor or a small transporter (Aebi, Rapid type) in the yard.
- Maypole (Maibaum) on the village square in Austria and Bavaria: a stripped spruce 20-30 m, often blue-white
  (Bavaria) or with a green wreath and craft emblems (AT).
- Hay drying on wooden racks in late summer.

## Palette

White render #f2efe8, larch brown #6b4428, dark timber #3e2a1c, stone grey #8a8a84, slate #4f5258,
meadow green #5d8c3a, geranium red #d1203a, shutter green #2f5a3a, Swiss hiking yellow #f9d300.

## Sources

- https://www.schweizer-wanderwege.ch/de/wissen/signalisation/der-wegweiser-erklaert
- https://de.wikipedia.org/wiki/Schweizer_Wanderwege
- https://en.wikipedia.org/wiki/Swiss_hiking_network
- https://goatbound.com/en/practice/trail-signs
- https://en.wikipedia.org/wiki/PostBus_Switzerland
- https://en.wikipedia.org/wiki/Alpine_route
