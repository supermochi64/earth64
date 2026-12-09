# The LSJ temple easter egg (design, Dec 2026)

Every ROM whose level places the `lsj_temple` landmark gets a secret: the temple's door opens, and behind it lies a
chain of separate areas -- the lodge, the party, the surveillance wing, the long stair and Moloch's pit -- ending in an
action boss fight and a star-like reward, THE SECRET VIDEO TAPES. A cartoon-action easter egg in SM64's look and feel.

Content limits (decided, not to be changed): no Israeli / Jewish-identified enemies; nothing that implies abuse victims or
children (no blood on beds, no restraints, no corpses); gore is N64 fantasy horror only (bone and skull piles, dark red
ritual pools, a bronze demon). Political figures are not depicted. The enemies are generic: suited "agents" and masked
cult guards.

## Research

**The real building (outside).** Little St. James, U.S. Virgin Islands, south-west point: a white cube painted with wide
vertical blue stripes (an ablaq-like pattern; sources compare Mamluk bath houses), a crenellated cornice, a gold dome
added 2013/14 (lost to Hurricane Maria 2017), gilded bird-like statues on the roof corners, on a terrace painted with
red geometric "mosaics" on white. The arched door on the path side was found to be painted on (a false door); a big
glass door faces south. Permit: a ~1,800 sq ft "music room / pavilion". Our door is the path-side arched door made
real: a pair of hinged, studded wooden leaves under a round arch (sources: Wikipedia "Little Saint James"; Film Daily,
"The Epstein temple: unmasking the strange architecture").

**A Masonic lodge room** (American Freemasons "What is a Masonic lodge"; UGLE / official-freemasonry.com; St George's
Masonic Centre, Warwick):
- An oblong room, long axis east-west; one enters in the west and walks east, toward the light.
- The Worshipful Master's chair in the east on a raised dais (traditionally three steps), under a canopy, the letter G
  in a blazing star above it; the Senior Warden in the west (two steps), the Junior Warden in the south (one step);
  their stations marked by the three small columns (Wisdom / Ionic, Strength / Doric, Beauty / Corinthian).
- The altar in the centre with the Volume of Sacred Law open on it, the square and compasses on the book; three
  "lesser lights" (tall candle stands) around it.
- The mosaic pavement: a black-and-white checkered floor in the centre, a tessellated (indented) border; carpet around
  it, often blue with a star border; a stepped perimeter with benches along the north and south walls.
- Two great pillars, Boaz and Jachin, by the west entrance, topped with globes (celestial and terrestrial).
- A deep blue ceiling with gold stars (the "canopy of heaven"), wood panelling, the secretary's and treasurer's desks,
  tracing boards, rough and perfect ashlars.

**The party** (out/refs/party.png): purple / magenta neon light, pink velvet curtains, a lattice of lit ceiling beams, a
mirror ball, a neon script sign on a dark brick wall, a DJ booth, bar stools and high tables, a stage with a drum kit, a
glowing ring on the dance floor.

**The surveillance wing** (out/refs/beds.png, for palette and mood only -- none of its contents): mint / sea-green
glazed wall tiles, white, stainless steel, harsh fluorescent light, a clinical, cold room. Ours: tidy made beds, CCTV
cameras on the walls and ceilings (they turn to follow Mario), monitor walls with static, VHS tape shelves, filing
cabinets -- a cartoon blackmail archive.

## Level flow

| # | area | entered by | leave by |
|---|------|-----------|----------|
| - | island (LEVEL_BOB, the map) | - | the temple door swings open, Mario walks into the dark doorway -> fade |
| 1 | THE LODGE | the west door (arrival standing) | push the altar east (SM64 push-block), drop into the hidden hole |
| 2 | THE PARTY | falls in from the ceiling | ground pound the cracked dance-floor panel: it shatters, Mario falls through |
| 3 | THE SURVEILLANCE WING | falls in through the ceiling | beat every agent and guard, punch the cracked bookcase wall open, walk in |
| 4 | THE STAIR | standing at the top | walk down a long dark staircase (fog swallows its end); a dark arch at the bottom |
| 5 | MOLOCH'S PIT | walks out of the stair arch | the boss: cinematic, fight, collapse, the tapes; star exit -> the island, outside the door |

All five are areas of one level slot (LEVEL_WF's, course 2), warped by warp nodes (SM64's area change with its
fade); the island is reloaded from the blob on the way back. A death inside sends Mario back to the area he died
in (the pit: the fight starts over). EXIT COURSE in the pause menu: back to the island outside the door.

## Rooms (1 m = 100 units; Mario is ~160 units tall)

### The door (outside, LEVEL_BOB)
Arched doorway in the temple's north face, 2.6 m wide, 4.6 m to the springing, round head. Frame: white stone
jambs with a gold bead, ablaq voussoirs (alternating blue / white), a gold keystone. Two leaves of dark wood: three
raised panels each, gold studs in rows, a gold ring handle and a lock plate on each, gold hinge straps. Behind: a
black vestibule (the dark interior shows when open). Opening: Mario within 3 m in front -> both leaves swing inward
on their hinges (90 deg in 24 frames, eased, a creak + thud), Mario walks through the threshold -> fade warp.

### 1. The lodge (24 x 16 m, 9 m high)
- West wall: the entrance (double door, closed behind Mario), the Senior Warden's chair on two steps, Boaz and Jachin
  (bronze, 7 m, lily capitals, a celestial and a terrestrial globe) flanking the west end of the pavement.
- Centre: mosaic pavement 12 x 8 m (64 cm squares, black / ivory) with a red-gold indented border; blue carpet around
  it with a gold star border.
- Altar: 1.2 x 1.2 m, 1 m high, dark oak with gold trim, the open book, a gold square and compasses; three candle
  stands (gold, 1.8 m) at its east, west and south. The altar is PUSHABLE (east only, 3 m); under it a square hole.
- East: a three-step dais with the Master's throne (red velvet, gold) under a canopy (blue cloth, gold fringe), the
  blazing star with G above; two smaller chairs; the secretary's and treasurer's desks.
- South: the Junior Warden's chair on one step. North and south: a raised bench step with long red benches.
- Walls: oak panelling to 2.4 m, deep blue cloth above with gold pilasters; the tracing boards; brass sconces.
- Ceiling: deep blue with gold stars (texture), a gold cornice, a central sun disc.
- Light: warm candle / sconce pools baked into the vertex colours, blue ambient from above.

### 2. The party (26 x 20 m, 8 m high)
- North: dark brick wall with the neon PARTY sign (pink tubes, cyan outline, flickers), the DJ booth (decks, laptop
  glow) in front of it.
- West: stage (0.6 m) with a drum kit, speaker stacks; east: the bar (mirror back, bottles, stools).
- Walls: pink velvet curtains (folded, vertex-lit magenta). Ceiling: a diagonal lattice of beams with lit (glowing)
  undersides, the mirror ball (turning, sparkles) over the dance floor.
- Dance floor: round, 8 m, dark glass panels with a glowing ring (colours cycle), one CRACKED panel (visible cracks).
  Ground pound on it -> shards, a hole, Mario falls.
- High tables with stools around the floor. Moving light beams (translucent cones sweeping).
- Light: magenta / purple ambient, cyan rim, pink pools from the curtains, all animated with prim colours.

### 3. The surveillance wing (36 x 5 m corridor + 4 rooms of 7 x 7 m, 4 m high)
- Mint-green glazed tiles (a tile texture), white grout, a darker green dado, grey linoleum floor, fluorescent tubes
  (some flicker), steel doors standing open.
- Each room: a tidy made bed (white, steel frame), a CCTV camera in a ceiling corner and one on a wall (they turn to
  Mario), a monitor wall (green / blue static), VHS shelves, filing cabinets, a desk with a recorder.
- Enemies: 3 agents (dark suits, white shirts, ties, sunglasses, earpieces) and 2 cult guards (dark red robes, hoods,
  horned gold masks). Each takes 2 hits (punch, kick, dive, ground pound; weapons via e64_temple_hit_*).
- The end of the corridor: a cracked wall with a bookcase; once every enemy is down, 3 punches break it -> the stair.

### 4. The stair (long section, 5 m wide)
- A stone stair 60 m long dropping 25 m, a landing and turns; torches every 6 m (flicker), black fog so the end is lost;
  water drips, a far rumble, Koopa's road music. A dark arch at the bottom.

### 5. Moloch's pit (a cavern 50 m across, 25 m high)
- A round arena floor (rough rock, a glowing ritual circle with runes), dark red pools (burning floor, like lava),
  bone / skull piles, chains from the dark ceiling, fire braziers (flames), red light and red fog.
- Moloch: a seated bronze colossus, 12 m seated / 18 m standing, bull head with long horns, glowing eyes, an open
  furnace in the belly (a grate, fire glow), outstretched arms with open palms.

## The boss: Moloch
Intro: Mario enters the arena circle -> letterbox, the camera on the statue; dust, cracks, rumble (shake), the eyes
light, it stands (3 s), roars; the life bar fills (HUD kit, top centre, "MOLOCH"), boss music starts.

HP 12. Damage only while staggered (the furnace door glows white-hot and is at reach): punch / kick 2, dive / ground
pound / jump-kick 3, katana 2, shotgun 1 per hit. Phases by HP: I 12-9, II 8-5, III 4-1.

| move | telegraph | what Mario does | phase |
|------|-----------|-----------------|-------|
| arm slam | an arm rises, glows red (40 f) | the fist hits where Mario stood; a shockwave ring rolls out: jump it | I-III |
| kneel (stagger) | after 2-3 slams, the arm stuck: he drops to a knee, the furnace opens at Mario's height | punch the furnace (~4 s) | I-III |
| fire breath sweep | head lowers, the mouth glows (30 f) | a low wall of flames sweeps 140 deg: jump it | II-III |
| fire rain | arms up, a roar | shadows mark spots; fireballs fall there (dodge) | II-III |
| charge | drops to all fours, scrapes (40 f) | runs at Mario; side-step; he hits the cavern wall and is stunned (stagger) | III |

Every hit: a hit-stop, a flash, a roar, the bar drops; at each phase change a roar, the camera shakes and he speeds up
(timers x0.8 / x0.65). Mario losing: normal SM64 damage (contact 2, fire 1-3, shockwave 2); death restarts the pit.
Defeat: he staggers, kneels, the furnace bursts (explosions, light), he topples back and breaks; the tape stack rises
from the furnace with the star jingle; Mario collects it like a star (star dance, the tapes held up), a text box:
"THE SECRET VIDEO TAPES", then the star exit back to the island outside the door.

## SFX (SM64's own bank)
door creak (SOUND_GENERAL_OPEN_WOOD_DOOR, CLOSE_WOOD_DOOR), altar push (SOUND_ENV_METAL_BOX_PUSH / grind), floor smash
(SOUND_GENERAL_BREAK_BOX, WALL_EXPLOSION), enemies (punch hits, SOUND_OBJ_DEFAULT_DEATH), wall break
(SOUND_GENERAL_WALL_EXPLOSION), stair (drips SOUND_ENV_DRONING?, rumble SOUND_ENV_ELEVATOR / SOUND_GENERAL_QUIET_POUND),
boss: roar (SOUND_OBJ_BOWSER_ROAR / BOWSER_INTRO_LAUGH), slam (SOUND_OBJ_THWOMP, POUNDING_LOUD), shockwave
(SOUND_OBJ_BOWSER_WALK?), fire (SOUND_AIR_BOWSER_SPIT_FIRE, FLAME_BLOWN), explosions (SOUND_GENERAL2_BOBOMB_EXPLOSION),
the tapes (the star appear jingle, SEQ_EVENT star fanfare).

## Music
lodge: Inside the castle walls; party: the slide; wing: Big Boo's haunt; stair: Koopa's road; pit: none (rumble) until
the fight, then the Bowser battle; phase III the final Bowser battle.

## Memory and performance budget
- Everything (code, geometry, textures, collision) lives in one overlay segment, `e64temple`, linked at a fixed
  address in the top of the main pool and loaded only by the temple level (FIXED_LOAD): the map level's RAM budget is
  untouched. Resident in the base: the door object (model + behaviour, a few KB) and the level entry script.
- Budget: overlay <= 1.4 MB; each room <= ~5000 triangles total; 30 fps target (measured in the emulator).
- Collision: <= 3000 triangles per area.

## Implementation notes
See docs/knowledge/engineering/temple.md (code, build, tests, lessons).
