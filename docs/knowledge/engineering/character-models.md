# Character models (Dario, Trump, Elon on Mario's skeleton)

Code: `tools/chars/models/{dario,trump,elon}.mjs` (the models; `build()` returns the contract of
`docs/CHARACTERS.md`, `character()` the modelkit object for previews), `tools/chars/modelkit/` (the modelling
kit: `kit.mjs` primitives + bind pose, `body.mjs` limbs / hands / shoes / eye patches / hair shells / decals, `face.mjs`
eye textures, `paint.mjs` tiny AA painter, `png.mjs`, `rig.mjs` Mario's 20 animated parts), previews in
`tools/chars/modelkit/preview/` (`sheet.mjs`: contact sheets, the lineup with Mario and the joint-gap check). The
converter to display lists, the swap, the select screen belong to the character system (`tools/chars/build.mjs`, `base/src/earth64/`).

```sh
node tools/chars/modelkit/preview/sheet.mjs dario trump elon --qa --lineup   # out/chars/models/*_sheet.png, *_gaps.png, lineup.png
node tools/chars/build.mjs trump                                             # the converter's check: triangles, KB, warnings
node tools/chars/build.mjs                                                   # all -> base/src/earth64/e64_chardata_*.c
python3 tests/chars/sheet.py out/base/earth64-base.z64 trump                 # in the game: out/chars/sheet_trump.png
```
`tests/chars/sheet.py` picks the character on the select screen and pins the test camera (`gE64DebugCam`) around
him: front, 3/4, side, back, face, then walk, run, jump, punch, kick, long jump, backflip, ground pound. Run one
character per process (a second harness run in the same process failed once).
The previews read Mario's animations and his reference mesh from a local decomp tree (`$E64_DECOMP`, extracted from
the user's ROM) at run time; nothing of Mario is written into the repository.

## How a model is built

- **Statue in a bind pose.** Every shape is modelled in "statue space" (decomp units = 4 x game units, y up, facing
  +z, the character's left = +x) in a clean symmetric A-pose that is close to Mario's `A_POSE` animation but defined by
  our own frames (`L_FRAMES` in `kit.mjs`: per part the bone direction X and a second axis; the right side mirrors the
  left; origins follow from the joint offsets). `Character.put(key, part, shape)` moves a shape into its part's local
  frame with the inverse bind matrix; `export()` writes `space: 'local'` meshes, so the converter's own A-pose does not
  matter. The bind frames only have to be close to Mario's: a part's mesh is then oriented like Mario's in every
  animation (checked: head within 3 degrees, hands within ~8 degrees of twist).
- **Mario's conventions** (decomp, measured with the preview): butt / torso / head: local X up, Y forward, Z = his
  left. Thighs and shins: X down (along the bone), Y back, Z left. Feet: X forward-down. Arms: X along the bone, the hand's
  Z is the back of the hand. Right parts are the left ones with local z negated (mirror x in statue space + flip the
  winding).
- **Joints close like SM64**: limbs are capsules (`tube` with a round end at the exposed joint: elbow, knee) whose
  other end hides inside the neighbour (shoulder in the torso, wrist in the hand, ankle in a "plug" that rises from the
  shoe into the trouser leg). The joint-gap check renders ~25 hard animations every few frames from three sides with
  back faces in magenta; a hole or a flipped triangle shows as magenta pixels.
- **Faces**: the eyes are a 32 x 32 RGBA16 texture on an "eye patch": the head triangles around each eye are cut out
  and the hole refilled by a fan on the head surface with UVs in 0..1 (the right eye mirrors the left's UVs). The patch
  is skin-coloured and the texture a decal (transparent around the eye, see "Eyes in the game" below), so the skin
  around the eye is exactly the lit head. One shared head
  mesh for all eye states + a ~30-triangle patch per state (front, half_closed, closed, dead; the rest fall back).
  Mouths, the shirt V and the tie are surface decals (`faceStrip`, lifted ~1.4 units; `depth` adds side walls so a tie
  is a slab). Glasses: two in-plane ribbon rims (torus with 2 sides), a bridge, temples.
- **Hair**: `hairShell` = a shell over the skull whose radius rolls *into* the skull along a hairline curve (per
  azimuth, `hairline()`), so there is no rim to look into from below; the skull is cut only well under the hair. Curls
  (Dario), the swoop (Trump) and the quiff (Elon) are extra blobs on top.
- Colours are flat materials (one Lights1 each in the game): triangles get one colour (`Shape.paint` splits shared
  vertices), smooth normals across colour borders.

## Budgets and numbers

- Contract: <= 1100 triangles for the default set (one head + eyes, fists), <= 56 KB per character. Mario's own high
  poly set is 752 triangles in the decomp count (935 with the converter's count of his keys).
- Now: Dario 1099, Trump 1099, Elon 946 triangles; 34-37 KB each (four eye textures of 2 KB).
- Where triangles go: a 6-sided limb capsule with one round end = 30-36; a fist 52; a shoe 54; a head shell 90; hair
  60-200. Mario spends 20 on a shin; seg 5-6 limbs look right at game distance.

## Lessons (bugs met on the way)

- A blob built in a left-handed frame (hand: x = thumb side, y = bone, z = back of the hand) comes out inside-out: the
  kit now flips the winding when `det(frame) < 0`. Symptom: whole hands magenta in the gap check.
- Tube end fans were wound the wrong way (start and tail swapped); a `windingOut` "fix" hid it because the sides
  outvoted the caps. Test every primitive with a per-triangle outward check (centroid), not a sum.
- Quads split along one diagonal are not mirror-symmetric: a hole selected by centroid on the left is not the mirror
  of the right one. Build each eye patch from its own hole loop.
- Projecting a 2D face decal radially from the blob centre squeezes it towards the centre (a tie came out half as wide
  and too short). Project along +z onto the surface (bisection on the implicit blob), radial only off the silhouette.
- Painting a short-sleeve border on a 2-ring tube gives a zigzag: put a ring exactly at the border (a 2% step ring).
- A ribbon torus with its two points along the face normal is edge-on from the front: put them in the plane.
- A decal strip lifted over the *analytic* surface floats over the *faceted* mesh by the facet sag (r(1 - cos(180/seg))
  = ~6 units on a 9-segment torso), so from the side you look under it. Give strips that are seen from the side
  (shirt V, tie) walls deeper than the sag (`faceStrip(..., lift, depth)` with depth = lift + 8). Trump's gap pixels
  went from 4913 to 352 with this.
- A tie lifted along the surface normal folds under the belly where the normal turns down; lift it along a
  forward-leaning normal and end it above the bottom of the torso.
- The gap check is hole-accurate since pass 4: front faces are drawn first, then a back face paints magenta only where
  the game (which culls it) would show the background or something more than 25 units behind. Before that, coincident
  double-sided ribbons (the glasses) and folds in front of the skin counted as holes (Dario 19819 px -> 997).
- A hair shell wider than the skull at the temples shows its tucked inside past the silhouette (a notch in the hair
  outline seen from the front): keep the shell's side radius within ~2 units of the skull's (Elon: 112 vs 110).
- **Units**: the contract's meshes are in GAME units (Mario ~154 tall); the converter multiplies by 4 to the decomp's
  units. The kit models in decomp units (the joint offsets of Mario's geo), so `Character.export()` divides by 4.
  The first in-game build had every part 4x too big (a giant head over a jagged body) while every software preview
  looked right: the previews render the kit's shapes, not the contract output. Check the contract output too
  (`tools/chars/preview.mjs` renders it).
- **Eyes in the game**: a white patch under an opaque modulated texture gives a darker square around the eyes in
  strong light: the RDP clamps the shade at 1, so the white patch's shade (0.5 + N.L) stops at 1 while the skin's
  (skin x (0.5 + N.L)) goes on up to the clamp per channel. Now the eye texture is a decal (alpha 0 skin around the eye
  and for the lids; colour stays skin so filtering is clean), the patch is skin and lit like the head, and the
  converter draws `texture.combine: 'decal'` with `(TEXEL0 - SHADE) * TEXEL0_ALPHA + SHADE` (alpha from
  ENVIRONMENT, like the FADEA combiners). The whites are unlit texels then (always the same white).
- **Hems**: painting the trousers / sweater border on a 4-ring hip blob by triangle centroid gives a zigzag skirt from
  behind. `hips()` builds two blobs that meet on a ring at the hem height.
- Pale colours wash out under SM64's light (ambient half + diffuse, clamped): Trump's hair 0xf0c862 lit to almost
  white on top; 0xe6b84e keeps its gold.

## Quality pass (2026-12-07, after a contact-sheet review)

- **Mario's eye shading = our decal.** Mario's eyes use `G_CC_BLENDRGBFADEA` = (TEXEL0 - SHADE) * TEXEL0_ALPHA + SHADE
  with his beige lights; our decal combiner is the same formula. Eye whites already shade like Mario's.
- **Hair that follows the hairline** (`hairShell2`): the shell's grid runs from a crown pole down to the hairline
  (rings in elevation per column), then one tuck ring into the skull. Cutting a sphere grid at the hairline
  (`hairShell`) leaves a sawtooth edge and spikes at the back.
- **Azimuth wrap bug**: `hairline(az)` takes -pi..pi and mirrors with `abs`. A grid that walks 0..2pi hands it
  az > pi on the right side, where the line function returns its last value (the nape height): the hair on his right
  hung down to the cheek (a dark wedge next to the right eye). Normalise with `atan2(sin, cos)` first. An
  asymmetric artefact on a symmetric model is almost always an angle range or a quad diagonal.
- **Mirror the quad diagonals.** A grid that always splits a quad the same way is not left-right symmetric; with steep
  edges (a receding hairline, the skull cut under the hair) one side shows a sliver. `blob()` and `hairShell2()` now
  flip the diagonal on the -x half (not with `twist` or `phase`).
- **Hair texture with geometry**: `hairTufts()` lays long flat blobs on the hair ellipsoid, swept along a direction
  (back and a little up), painted lighter on top and darker underneath. Sunk a few units into the shell they read as
  strands / waves; lifted they read as spikes. Elon's helmet became a swept top this way (8 tufts, ~160 tris);
  Trump's flat top a golden wave (5 strands behind the roll).
- **Tuck depth vs the skull**: the tuck ring sits at `tuck` x the hair radii. Where the hair centre is behind the
  skull's (Trump: hair z -8, skull z 10), the tuck at 0.86 stayed 19 units outside the skull at the nape and you saw
  into the shell from below in flips. 0.78 (drop 0.14) halved Trump's gap pixels.
- **Open eyes**: `lidLine` is where the lid line crosses the eye (fraction of ry above the centre). 0.45 read sleepy
  on Trump; 0.72 with ry 24 and the iris centred reads friendly and awake.
- **LODs and memory**: lod 0 and 1 share the high head (the medium set only has a cheaper body), lod 1 and 2 share the
  medium body, every LOD shares the hips; the low head reuses the high head's eye textures through `floatPatch` on the
  same UV rect. Mesh objects identical across LODs are emitted once by the converter (kit caches: put / mesh / tex).
- Gap check totals after this pass (preview, all of Mario's animations, 6 views): Dario 485 -> 83 px, Trump 2148 ->
  196, Elon 658 -> 28; the worst single view is 6 px.

## Likeness pass

- **A forward lip reads as a cap's brim.** Trump's earlier hair (a roll along the front edge, at forehead height)
  read as a golden helmet with a brim. The swoop is volume ABOVE the forehead: `hairShell2`'s `offset(d)` moves the
  upper part UP (non-radial; radial `extra` pushes the front forward and makes the brim), the front hairline goes
  high (elevation 0.74) so the forehead shows, and the wave is a tall thin elliptical tube (`tube` radii
  [vertical, depth]) sunk into the shell's top front, slanting up from his right temple to his left.
- **A low camera sees under an overhang.** Any forward offset near the hairline hides the forehead from the game's
  camera (it sits at chest height); keep the forward push at the crest only.
- **A receding hairline is a silhouette.** Elon read generic while the hair covered the full width of the head; an
  M-shaped hairline (temples at elevation 0.76, the centre 0.62, the sides 0.4) with a quiff rising at the front
  centre (offset, ~50 units) and short tight sides is what reads as him, with a wide lopsided grin and a square chin.
- **Tufts on an edge poke out.** `hairTufts` blobs placed at or below the hairline, or on a high-curvature crest,
  show their tips in the silhouette as spikes or horns: keep them inside the hair area and sunk 5-7 units.
  `hairTufts` takes the same `offset` as the shell and orients each tuft on the offset surface's normal (finite
  differences).
- **Likeness check**: the concept's face crop next to the in-game face shot at the same size, plus the shot scaled to
  64 px and 30 px (`out/chars/compare3/likeness.png`). At 30 px only the silhouette and two or three colour masses
  survive: the hair shape is the likeness.

## Hands (release fix, 2026-12-08)

- The first mitts read as broken fingers. The open hand was a flat octagon paddle with a
  long thin thumb tube (radius 13 vs a 44 palm) that read as a stick poking out of the bottom of the hand in the
  select-screen wave; the peace fingers were thin parallel sticks; tube ends at the wrist were flat cut caps.
- Now every thumb / finger is a capsule (round both ends, base inside the hand, radius 14-17 x size) in `mitts()`:
  the fist a boxier block (e 0.72) with a fat thumb across the curled fingers; the open hand a palm block with three
  chunky fingers side by side (tips in an arc) and a short fat thumb close to the palm; the peace sign two chunky
  fingers in a V. The waving hand reads as a hand at the select screen's distance.
- The right open hand and the cap-holding hand share one mirrored mesh (`openR`): the converter emits a mesh object
  once, and two `mirrorX()` calls were two copies (the fingers cost ~2 KB that way).
- A coarse hip blob (seg 8, 2 rings below the hem) sags ~10 units between rings; a tie tip laid on the smooth
  surface stood off it like a flag from the side. Finer hips (seg 10, 4 rings) and a smaller lift fixed it.
- In-game hand close-ups: `HANDS=1 [HANDS_TAG=x] tests/chars/sheet.py ROM id` -> out/chars/hands_<id>_<x>.png.
  A camera inside the head's bounds (the old "hands above" shot) shows the glasses from inside: not a model bug.
