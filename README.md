# Earth 64

**Any place on Earth as a Super Mario 64 level.** Draw a rectangle on a satellite map and Earth 64
builds that area (its buildings, streets, trees, water and terrain, textured with the satellite
photo) into a Super Mario 64 ROM that plays in any N64 emulator. Mario moves exactly like in the
original game (the movement code is untouched). There are cars to drive, a jet to fly, people in
the streets, weapons, and four characters to play: Mario, Dario, Trump or Elon.

Everything runs in your browser. Nothing is installed and nothing is uploaded.

[![Watch the trailer on YouTube](docs/img/trailer.jpg)](https://youtu.be/_BILyU660Hs)

▶ **[Watch the trailer on YouTube](https://youtu.be/_BILyU660Hs)** · **[Try it in your browser](https://supermochi64.github.io/earth64/)**

| | |
|---|---|
| ![Manhattan: the Empire State Building](docs/img/manhattan.jpg) | ![Mario at the Taj Mahal](docs/img/taj_mahal.jpg) |
| ![The Statue of Liberty](docs/img/liberty.jpg) | ![Barcelona: the Sagrada Família](docs/img/barcelona.jpg) |

## Use it in 3 steps

1. **Start it**: open the online version at <https://supermochi64.github.io/earth64/>, or run it on your
   computer:
   - Linux / macOS: double-click or run `./start.sh`
   - Windows: double-click `start.bat`

   The script serves the page on <http://localhost:8064> and opens your browser. It needs Python 3
   or Node.js, which most computers already have.
2. **Mark an area**: search for a place, click **Draw area** and drag a rectangle on the map. Drag
   the handles to move or resize it. 150–600 m works best. With the scale on **Auto**, areas up to
   about 300 m are at real scale (Mario is 1.6 m tall) and bigger ones are scaled down to fit. Pick
   **Real 1:1** to keep real scale for areas up to 1.6 km: they become a seamless world that streams
   in as you move (a big one takes a few minutes and about 2.5 GB of browser memory). Under
   **Character** you choose who the game starts with, under **Music** the level's song.
3. **Generate**: drop your *Super Mario 64 (USA)* ROM file onto the page (only the first time, it
   is remembered in your browser), press **Generate ROM**, then **Download .z64**. Open it in
   Project64, simple64, RMG, ares, mupen64plus or RetroArch.

   The ROM needs 8 MB of RAM (the Expansion Pak), which these emulators give by default. With only
   4 MB it shows a page that says so instead of a black screen. Project64 3.0.1 and 4.0 both work;
   ROMs made with the first release stopped in Project64 at the first red coin, so generate them
   again.

Use **3D preview** to look at the area before you generate it.

## Which emulator and settings

Every setup below draws the same picture: all buildings, people, HUD and effects. The game targets
30 fps. Measured on a world map and on Manhattan, the densest city we test:

| Emulator / video plugin | Speed | Picture |
|---|---|---|
| **GLideN64** (Project64 4.0, RMG, RetroArch with mupen64plus-next) | 30 fps everywhere | **Best**: full detail on the ground and roofs |
| **Glide64mk2** (mupen64plus, older Project64 setups) | 30 fps everywhere | Same, but the ground has no fine detail texture |
| **Rice** (old mupen64plus default) | 30 fps everywhere | Works; the sky and ground look flatter |
| **Accurate emulators** (ares, simple64, Parallel Launcher in its accurate mode) | 30 fps in most places, 28-30 in dense Manhattan streets | Same as GLideN64, closest to a real N64; needs a fast PC and a decent GPU |

**Recommended:** Project64 4.0, RMG or RetroArch (mupen64plus-next) with **GLideN64**. Pick ares or
simple64 if you want accuracy and have a strong PC.

Settings that matter:

- **Memory size: 8 MB** (the Expansion Pak). It is the default almost everywhere. In Project64 check
  *Options > Settings > ROM Settings > Memory Size*. With 4 MB the game shows a page saying it needs 8 MB.
- **Project64 stops with "Fatal Error" at the first red coin:** the ROM was made with the first
  release. Generate it again. In Project64 3.0.1 you can also untick *Advanced Block Linking* in the
  ROM settings.
- **A black window in Project64:** check that your sound output device works. If the audio output is
  missing, the emulator can wait for it forever, with the original game too.
- Leave the CPU and timing settings at their defaults (CountPerOp 1, as Parallel Launcher uses, also runs at 30).

## Controls

| Button | On foot | Car | Jet |
|---|---|---|---|
| **Stick** | Run | Steer | Pitch (push: nose down) and roll |
| **A** | Jump | Accelerate | Throttle up |
| **B** | Punch / attack with the weapon (by a car or a parked jet: get in) | Brake, then reverse | Throttle down (brakes on the ground) |
| **Z** | Crouch, ground pound | Get out | Get out when stopped; hold in the air to bail out |
| **R** | Camera mode; shotgun: aim over the shoulder | Drift | Flying assist on / off |
| **L** | Call the jet | | |
| **C-up** | Camera | Horn | Chase / cockpit view |
| **C-down** | Camera | Look back | Look back |
| **C-left / C-right** | Camera | Swing the camera | Rudder (on the ground: steer) |
| **D-pad up** | Call the jet | | |
| **D-pad left / right** | Switch weapon: fists, katana, shotgun | | |
| **START** | Pause screen: the map, and with Z the menu (camera, call a plane, character) | Pause screen | Pause screen |

**Weapons** (B on foot):

| Weapon | Moves |
|---|---|
| **Fists** | Mario's punches and kicks, with a heavier hit |
| **Katana** | B cuts (press again for a three-cut combo; running: a lunge), Z + B dashes through, B in the air spins |
| **Shotgun** | B fires (hold to keep firing), B in the air is a shotgun jump, R aims over the shoulder (C buttons aim); 8 shells, reloads by itself |

**Full-screen map** (START opens the pause screen with the map): the stick pans, C-up / C-down zoom, A places or removes a marker, B centres the view on Mario, R switches between north-up and turning with the camera, Z switches between the map and the pause menu, START returns to the game.

## Playing

- **Characters:** after the logo, pick Mario, Dario, Trump or Elon with left/right and A. Each has
  their own model and voice; your choice is saved. To switch later, pause and choose **CHARACTER**
  (on foot).
- **Cars:** walk up to a car and press B to drive. Z gets out.
- **The jet:** press L (or D-pad up) on foot, or choose **CALL A PLANE** in the pause menu, to call
  the jet; you start in the pilot's seat. Where there's no room on the ground (narrow streets), it
  flies in over the roofs instead. A and B set the throttle, the stick steers and pitches, C-up
  switches between the chase and cockpit views, R turns the flying assist on and off, and Z gets
  out (hold it in the air to bail out). B next to a parked jet's cockpit gets you back in. Fly it
  into a building or the ground too hard and it explodes: Mario loses a life and starts again at
  the level's start. Fly it into a tower and a camera shows the jet hitting the facade and the
  fireball bursting out of the wall. On the ground the jet runs people over (wings included) and
  shoves or throws cars, and its explosion kills the people around it.
- **Weapons:** D-pad right / left cycles fists, katana and shotgun; the weapon and the shells show
  top right, under the stars. Every character can use them, and they are put away by themselves in
  a car, the jet and the water.
  - **Fists:** Mario's own punches and kicks, with a heavier hit.
  - **Katana:** B cuts (press again for a three-cut combo; running, a lunge), Z + B dashes
    through, and B in the air spins. In the temple the blade gets bloodier with every hit.
  - **Shotgun:** B fires (hold it to keep firing) and B in the air is a shotgun jump. R aims over
    the shoulder (C buttons aim). The tube holds 8 shells and reloads by itself.
- **Street life:** towns and cities get pedestrians, traffic and birds. People look like the
  place: skin and hair mixes by region, and regional dress (for example kimono in Japan, lederhosen
  and dirndl in Bavaria and Austria, thobe and ghutra in the Gulf, sari and kurta in India,
  shalwar kameez in Pakistan, wax prints and gele headwraps in West Africa, kilts in Scotland).
  They react to Mario: hit them and they flinch, fall or run, and they scream. Fists, the katana,
  the shotgun, the car and the jet can all kill them, each with its own impact, gore, cry and fall.
  Around the government buildings in Washington, D.C. there are FBI and Secret Service agents, and
  they fight back with batons. Children, men in black hats or kippas in Jerusalem and New York,
  and women in abaya and niqab in the Gulf can never be hurt: they only startle and run.
- **HUD and maps:** a compact HUD (lives with the character's head, coins, stars, the red coins'
  row, the weapon), a radar in the bottom left that turns with the camera, and a full-screen map
  on START with the stars, red coins, cars and a marker you can place.
- **Coins and stars:** with **Coins & a star** on, a level has coins, red coins and a star to collect.
- **Music:** Earth 64's own theme by default, or any looping Super Mario 64 song.
- **The temple:** a map that contains the Little St. James temple landmark gets a secret behind
  the temple's door: five areas (a lodge, a party, a surveillance wing, a stair and a pit) ending
  in a boss fight.

## Bring your own ROM

Earth 64 does not contain any part of Nintendo's game, and it can't ship it. You supply your own
copy of *Super Mario 64 (USA)* (`.z64`, `.v64` or `.n64`; SHA-1
`9bef1128717f958171a4afac3ed78ee2bb4e86ce`). It never leaves your computer: the page checks it, keeps a
copy in the browser's own storage so you're asked only once, and adds the level to it locally.

Besides the finished `.z64`, the page also gives you a `.bps` patch of the hack (the format
romhacking.com and RHDC use), which anyone with the same USA ROM can apply.

## How it works

```
map rectangle ─► web/js/geo   satellite image + terrain heights + OpenStreetMap  ─► SCENE
SCENE         ─► web/js/n64   textures, display lists, collision, objects        ─► level data
your ROM      ─► + web/base/earth64-base.bps + level data                          ─► .z64 / .bps
```

- **Imagery:** Google satellite tiles (Esri World Imagery as fallback), stitched at zoom 17–20,
  reprojected to a north-up metric image of exactly the rectangle, lightly colour-corrected.
- **Terrain:** AWS Terrain Tiles; despeckled, building bumps removed, smoothed; flattened under every
  building, across roads and under water.
- **OpenStreetMap** (OpenFreeMap vector tiles, Overpass API for details): buildings with heights, levels,
  roof shapes and building parts; roads; water; trees and woods. Where OSM has few buildings, Overture
  Maps' machine-learned footprints fill in; ESA WorldCover says what the ground is (forest, grass, rock ...). Outlines are repaired, de-duplicated, simplified and clipped.
  Building colours come from the satellite photo unless OSM has them.
- **Famous landmarks** (`web/assets/landmarks`): over 140 hand-made models of world-famous buildings (Eiffel Tower, Taj Mahal,
  Empire State Building, Sagrada Família, Sydney Opera House, Hagia Sophia, the U.S. Capitol, the White House ...), built offline by
  `tools/landmarks/`, replace the generic OSM building at their exact place; only those inside the rectangle are
  downloaded.
- **Base game** (`base/`): the Super Mario 64 decompilation with a map-level loader, bigger level
  bounds, world streaming, the car, the jet, the weapons, street life, the characters, the HUD and
  the temple, distributed only as a BPS patch. Its sound effects and voices are its own
  (`base/sound/`).
- **Big worlds:** Real 1:1 areas over 300 m are built as a streamed world: the ROM holds pages of
  level data that the game loads around Mario. Each part of such a world only draws what can be seen
  from it, so even Midtown Manhattan at 1:1 runs at close to 30 fps in ares. From the command line a world can also be the core
  of a much bigger area (tens of km, drawn in coarser detail out to the horizon); see
  `docs/CONTINUOUS_WORLD.md` and `docs/WORLD_STREAMING.md`.

See `docs/ARCHITECTURE.md` and `docs/FORMAT_NOTES.md` for the data formats, `docs/CHARACTERS.md` for the
character models, and `docs/knowledge/engineering/` for notes on each part of the game.

## Command line

```sh
# area -> scene files (scene.json, ground.png, heights.bin); downloads are cached in out/cache
node tools/fetch_scene.mjs --bbox 48.2073,16.3700,48.2096,16.3743 --name Stephansplatz --out out/scenes/stephansplatz

# scene -> ROM
node tools/generate.mjs --scene out/scenes/stephansplatz --rom "Super Mario 64 (USA).z64" --out out/roms/stephansplatz.z64
```

`generate.mjs` also takes `--character dario|trump|elon`, `--music NAME` and `--world` (a streamed
world); the comment at the top of `tools/generate.mjs` lists every option.

## Hosting

`web/` is a static site with relative paths only; publish it as-is (e.g. GitHub Pages from the `web`
folder). Opening `web/index.html` straight from disk does not work, because browsers block JavaScript
modules on `file://`, so use the start scripts.

## Tests

```sh
node --test tests/geo/                      # geodata: projections, polygons, OSM parsing, scene invariants
node tests/geo/browser_check.mjs [--real]   # the page in headless Chrome (needs Playwright + Chrome)
node tests/n64/run_tests.mjs --rom <USA ROM> # level compiler: blob layout, collision, RAM budget
```

The emulator tests (`tests/base`, `tests/n64/emu`, `tests/world`) play the generated ROMs in mupen64plus
(driven in-process by `tests/harness/harness.py`) and ares. They need a mupen64plus 2.6 bundle (`M64_BUNDLE`),
the MIPS toolchain for symbols (`MIPS_NM`, `E64_MIPS`), Python with Pillow, and your ROM in `E64_ROM`; see
`docs/WORLD_QA.md` and `base/README.md`.

## Known limits

- Where OpenStreetMap has no buildings, the area is just the textured ground (and trees).
- Satellite photos are not true orthophotos: tall buildings lean, so their roofs in the photo can be
  offset from their footprints.
- Sea coastlines are not turned into water yet; lakes, rivers and harbour basins are.

## Credits and license

Earth 64's own code is released under the **MIT license**.

Map data © OpenStreetMap contributors (ODbL), served as vector tiles by OpenFreeMap (OpenMapTiles schema).
Building footprints: Overture Maps Foundation (ODbL). Land cover: ESA WorldCover 2021 (CC BY 4.0) via Overture
Maps. Imagery © Google and © Esri, Maxar, Earthstar Geographics. Terrain: AWS Terrain Tiles (Mapzen; SRTM, USGS 3DEP, GMTED, EU-DEM and others). Place
search: Nominatim. Downloaded map data is only used to build your level and is not redistributed.

Bundled libraries (`web/vendor/`): Leaflet (BSD-2-Clause), three.js (MIT), jpeg-js (BSD-3-Clause /
Apache-2.0), harfbuzzjs (MIT / HarfBuzz Old MIT), licenses next to each. Sign text uses Noto fonts (SIL Open
Font License 1.1, `web/assets/fonts/OFL.txt`). The in-game HUD uses Kanit, Fredoka and Arimo (SIL Open Font
License 1.1, `tools/hud_fonts/`). The drivable car, the katana, the shotgun, the HUD style and the power meter come
from the Shoggoth World hack by the same author. The coins' 3D turn (`base/tools/coins/`) is Kaze Emanuar's: the 16
coin frames from his Super Mario 64 hack Peach's Fury (github.com/KazeEmanuar/Peachfury), by way of the Shoggoth
World hack.

Super Mario 64 is a trademark of Nintendo. Earth 64 is an unofficial fan project, not affiliated with
or endorsed by Nintendo, and contains no Nintendo content.
