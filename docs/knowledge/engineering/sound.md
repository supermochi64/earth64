# Sound: the car, the city's ambience, and the audio heap

This page covers what Earth 64 adds to the sound, how it is driven, what it costs, and the traps found along the way.

Code:
- `base/src/earth64/e64_sound.c` / `.h`: the game side.
- `base/tools/synth_sounds.py`: the samples.
- `base/sound/`: the generated bank, copied into the decomp tree by `base/build.sh`.
- Decomp patches: `sound__sequences.json`, `sound__sequences__00_sound_player.s`, `src__audio__{data.c,data.h,internal.h,seqplayer.c}`, `src__game__sound_init.c`.
- Callers: `e64_car.c`, `car/car_core.inc.c`.

Tests:
- `tests/n64/emu/sound_check.py`: pass/fail, run by `tests/base/test_sound.py` in `run_all.sh`.
- `tests/n64/emu/sound_demo.py`: records WAVs.
- `tests/n64/emu/ares_fps.py` with `E64_SOUND_STRESS=1`.

## Provenance (no Nintendo data added)

Every new sample is **synthesised** by `base/tools/synth_sounds.py` -- except the townspeople's cries (samples
27-50), which are TTS speech from voices designed by text description (voices.md "The townspeople": no recording, no
cloning); synth_sounds.py reads them from `base/tools/voices/people/ship/*.wav`. It uses numpy and scipy, with fixed random seeds so the output is the same on every run. No recordings, no third-party samples, nothing taken from the ROM. Running it again rewrites `base/sound/samples/sfx_e64/*.aiff` and `base/sound/sound_banks/26_e64.json`. `--preview DIR` also writes WAVs.

The vanilla SM64 effects are still the game's own: they come from the user's ROM at build time and are never shipped.

## Architecture

The sound player is seq 0, played on sequence player 2. Channels 0-9 are vanilla, one per SFX bank. Earth 64 adds six channels, which the game drives directly; they are not driven by `play_sound`.

| channel | use | script |
|---|---|---|
| 10 | engine, low voice (`engine_lo`: a 1200 rpm V8 cycle) | continuous (`.main_loop_146`) |
| 11 | engine, high voice (`engine_hi`: 4000 rpm, brighter) | continuous |
| 12 | tyre squeal | continuous |
| 13, 14 | two ambience "bed" slots (traffic, park, water, wind, road roll) | continuous |
| 15 | one-shots: doors, starter, crash, exhaust pop, horn, birds, pigeon, distant horn, siren | one-shot (`.main_loop_023589`) |

**Control.** Each channel has `soundScriptIO`.
- To start a sound: write `IO[4]` = the dyntable index (`enum E64Snd` = the bank's instrument order), then `IO[0] = 1`.
- To stop: `IO[0] = 0`.
- Every frame the game writes `volume`, `freqScale` and `pan` (all f32). The US engine recomputes the notes from these each tick, so writes from the game thread are safe.

**Sustained notes.** A loop is held by a layer in `layer_somethingon` (continuous notes) that keeps re-issuing `layer_note1 39, 0x7fff, 127`. Note 39 plays at pitch 1.0. Instrument envelope "flat": `[[1,32700],[32700,32700],"hang"]`; the release values are set per instrument.

**Bank.** The bank is `26_e64`, appended to `00_sound_player`'s list in `sound/sequences.json`, so it is bank index 11. Every script does `chan_setbank 11; chan_setinstr i`. The one-shot layers' lengths are in sequence ticks; the player runs at about 96 ticks per second.

**The game tick.** `e64_sound_tick()` runs at the start of `audio_game_loop_tick` (in `sound_init.c`), once per frame. It is live only when all of these hold:
- the level is LEVEL_BOB;
- the play mode is normal;
- Mario exists;
- there is an Earth 64 header;
- the map is not paused.

When it is not live, every channel is silenced and stopped. So menus, the pause screen and the star dance are quiet.

## The car

`e64_sound_car(fwdSpeed, slip, flags)` is called every driven frame from `car_effects`. The flags are throttle, brake, drift, ground and horn.

**Gearbox.**
- Ratios: `sGearK {214,126,83,52}`.
- Up-shifts at speeds 24/41/62; down-shifts at 17/33/52.
- Reverse: 150 per unit.
- Idle is 850 rpm. The red line is 6700, with a limiter stutter there.

**Rev behaviour.**
- On launch the clutch slips, letting the revs rise up to 3600; wheelspin adds 700.
- In the air the engine free-revs.
- An up-shift dips the revs and the volume for 5 frames, with a 40% chance of an exhaust pop above 5200 rpm.
- Lifting off above 4200 rpm pops too.

**Engine mix.**
- Volume: `0.5 · fade · (0.62 + 0.38·throttle) · (0.72 + 0.28·min(1, rpm/6000))`. This is lower under load-off and lower at low revs.
- The two voices crossfade at equal power over 2300-4000 rpm.
- Low voice pitch: rpm/1200, clamped to [0.5, 2.9]. High voice pitch: rpm/4000, clamped to [0.5, 1.85].

**Tyres.**
- The squeal follows slip, drift, hard braking and launch.
- Volume: `0.38·v²(2−v)`. Pitch: `0.88 + 0.22v`.
- The road roll bed follows speed/85; its pitch is `0.65 + 0.75·road`.

**Horn (C-up while driving).**
- It is a two-tone loop: 400/500 Hz with detuned partners.
- It plays on channel 15 at priority 2 while held and stops on release.
- It replaces the old CAMERA_BUZZ. The horn is on C-up because that button was free while driving.

**Events (`e64_sound_car_event`).**

| event | sound |
|---|---|
| open | door opens |
| in | door shuts; the starter plays after 7 frames; the engine fades in about 26 frames later |
| out | door opens; it shuts after 14 frames |
| crash | crash thump, with volume and pitch set by the impact strength; vanilla BIG_POUND layered on only above 45 |
| land | the door-close sample pitched down to 0.62 (a suspension thud) |

## The plane (Dec 2026)

`e64_plane.c` calls `e64_sound_plane(throttle, airspeed, flags)` every frame it is flown and
`e64_sound_plane_event(START / STOP)`. While the plane reports, `plane_tick` takes the car's channels instead of
`car_tick` (the two never run in the same frame, so neither stops the other's loops):
- ch 10: `prop` (synth: a flat-four's 80 Hz exhaust pulses + the two blades' swish, a 0.5 s exact loop), pitch 0.55 +
  0.5 x throttle + a little of the airspeed, volume with the throttle; it fades out over ~10 frames after landing;
- ch 11: `wind` by the airspeed squared (the rooftop wind loop pitched up);
- ch 12: the tyres' `squeal` as a short chirp at the touch-down;
- ch 15: `stall`, a 1100 Hz horn pulsing 5 / s, held at priority 2 like the horn (the one-shot channel's busy
  countdown no longer frees the slot while it plays); the starter (pitched 1.3) on boarding.
Flying counts as driving for the ambience (the beds duck, no ambient shots).

**The crash (2026-12-08).** `E64_PLANE_EV_BOOM` (e64_plane_boom.c, when the flown jet blows up): the jet's loops cut
at once, `boom` on ch 15 at priority 3 (nothing interrupts it) vol 0.78, and the wreck's `fire` loop on ch 10
(`boom_tick`, before the plane's and the car's ticks: in over ~0.2 s, a flicker in its pitch, out over ~5 s; ch 11 /
12 silent meanwhile). SM64's own bomb blasts layered on top clipped the mix (the recording measured 85-742 clipped
samples), so the blast is ours alone: it peaks at ~0.81 of full scale in the dumpaudio recording
(`sound_demo.py ROM OUT jetcrash --solo`; the loudest thing after it is the death warp's Bowser laugh, 0.99).

## Ambience by surroundings

All of this runs in `surroundings()` in `e64_sound.c`.

**Floor probes.** A ring of 8 floor probes, one per frame, alternating between 450 and 1300 units around Mario.
- Each probe also checks `find_water_level`, and so does Mario's own position.
- height = Mario.y − the lowest probe. A high value means a rooftop.

**The map.** The radar map's level-0 tiles (CI8, in RAM) are sampled on a 9×9 grid with points 350 units apart, one row per frame. Each palette colour is classed as town, green, water, sand or void.

**Bed weights** (the city fades with height, wind rises with it):

| bed | weight |
|---|---|
| traffic | `(1.25·town − 0.1)(1 − 0.65·high)` |
| park | `1.7·green (1 − 0.5·high)` |
| water | `max(2.2·water + sand, 1.4·wet probes)(1 − 0.6·high)` |
| wind | `high + 0.15·water` |

A level without a map falls back to traffic 0.6, plus the probes.

**Slots.** The two strongest beds get the two slots, with crossfades when a slot is reassigned. Bed volumes are `{traffic 0.15, park 0.2, water 0.22, wind 0.22, road 0.3}`.

**One-shots on top.**
- Birds (three species): in parks, with a chance of park/55 per frame, random pitch and pan.
- Pigeon cooing and distant car horns: in town.
- A rare far siren.

**Footsteps.** Near street level, the map class overrides the footstep terrain (grass, sand or stone), so vanilla footsteps change with the ground.

The game's RNG is never used; the sound has its own LCG.

## Audio heap: the trap (read before adding audio data)

**Persistent pools.** Seq 0 and all its banks **must** fit the audio heap's *persistent* pools. If they do not, they load into a temporary pool. The next music load then overwrites them, and **every sound effect goes silent**. Shoggoth World hit the same bug, and this work hit it again once seq 0 grew to 13776 bytes.

Fix, in `src/audio/data.c` for the US presets:
- `persistentSeqMem` 0x3A00 → 0x3C00, and `persistentBankMem` 0x6D00 → 0x8D00 (presets 5/6/7 adjusted to match).
- `AUDIO_HEAP_SIZE += 0x2200`: 8.5 KB of extra BSS.
- Preset 0 keeps 20 voices. Notes and buffers use 119648 of 120400 bytes.

`sound_check.py` checks all of this.

**The characters' voices** (voices.md, 2026-12-08) added ~1 KB of sound-player script. That pushed seq 0 (14352 bytes)
into the temporary pool again. Fix: persistentSeqMem +0x400 in all 8 Earth 64 presets, AUDIO_HEAP_SIZE +0x400. The
voice banks themselves live outside the heap.

**The punch and the townspeople** (Dec 2026) grew 26_e64 from 4368 to 8784 bytes (27 more instruments and their
sound structs): bank 0 no longer fitted persistentBankMem and fell into the temporary pool (test_punch G saw the
persistent banks without 0). Fix: persistentBankMem +0x800 in all 8 presets (0x8D00 -> 0x9500, 0x8E00 -> 0x9600,
0x8280 -> 0x8A80), AUDIO_HEAP_SIZE +0x800 (2 KB BSS). The sample data itself streams from ROM.

**Channel and layer limits.** `SEQUENCE_CHANNELS` went from 32 to 40 and `SEQUENCE_LAYERS` from 52 to 64, for the six new channels.

**Init bug fixed.** `seqplayer.c` sizes the layer free-list init by `ARRAY_COUNT(gSequenceLayers)`; vanilla had an `@bug` loop here. It is now `LAYERS_MAX`.

## Costs

| what | cost |
|---|---|
| ROM, samples | ~210 KB ADPCM. After the build `__romPos` = 0x7DD72C, so about 138 KB of the 8 MB ROM is still free (2026-12-07). |
| RAM | +8.5 KB audio heap, plus a few KB of channel and layer structs |
| CPU per frame | Hallstatt in mupen: mean ~12500, max ~15500 osGetCount ticks (267 / 331 µs), under 1 % of a frame; lighter scenes ~7460 (159 µs). This includes the one find_floor probe and the map row. sound_check.py limit: mean < 14000. |
| ares fps, mid3 | old base 30.0 / 29.8 (mean / min). New base 30.1 / 29.8. With `E64_SOUND_STRESS=1` (every voice at once): 30.0 / 29.8. |

## The punch (Dec 2026)

Mario's blows on the townspeople (life.md "The punch") sound like a film punch, and the one hit cries out.

**The punch sample** (synth_sounds.py `punch()`, 22050 Hz, seeds 1301-1303). Not a boom and not a slap: the weight
sits in the 150-600 Hz "meat". Its parts:
- noise bands with staggered decays (2.2-5 kHz 4 ms ... 90-200 Hz 40 ms): the brightness falls from ~4 kHz to ~150 Hz
  in a few tens of ms, which is what reads as the "thwack";
- five short damped modes (165-610 Hz, detuned per blow): flesh and bone. Longer ones ring like a drum;
- a short body thump, a sine falling ~140 -> 70 Hz;
- the knuckles' crack (1.7-5.5 kHz, 2.2 ms, a second tiny smack 4.5 ms later) and sparse crunch crackles;
- driven hard into tanh (dense, crest ~18 dB), three dull early reflections (a street, not a void), hp 45 Hz.

| # | name | len | -20 dB at | spectral centroid |
|---|---|---|---|---|
| 24 | punch_jab | 0.26 s | 60 ms | 404 Hz |
| 25 | punch_hook | 0.30 s | 78 ms | 323 Hz |
| 26 | punch_kick | 0.38 s | 102 ms | 323 Hz (more thump, more crunch; also the dive / slide kick) |

**The route.**
- The punch: channel 15 (`.channel_e64_fx`, the one-shots), `fx_play` at priority 3 (no ambience one-shot cuts it),
  vol 0.76 / 0.83 / 0.9, pitch 0.94-1.06 at random, centre pan. `e64_sound_punch(blow)` from hits_this_frame, only when
  a blow met a body (a miss is silent: Mario's own "hya" is the miss).
- The cries: **channels 10 and 11**, the car engine's two loop channels, borrowed on foot. `people_tick` runs before
  the boom / plane / car ticks and owns them only while nothing of the car or plane sounds (`sVoicesOk`: live, no
  fresh car / plane, no fire, engine and squeal faded out); while a voice plays the car's tick is skipped; the moment
  the car is driven the voices are cut and the car takes the channels back.
- Each cry is a one-shot instrument of 26_e64 (27 + voice x 6 + cry), played by `.layer_e64_voice` (160 ticks; the
  game stops it after the sample's length in frames, `e64_people.h`, generated by synth_sounds.py).
- **Positional**: the game sets the volume and pan every frame from the person's position: volume
  `1 / (1 + max(0, d - 450) / 1100)` from Mario (silent past 6000; a cry under 0.05 is refused), pan
  `0.5 + 0.38 x side` from the camera's right vector. Per cry type: ow / ugh 0.76, agh 0.8, down 0.85, scream 0.58,
  help 0.64 (screams carry and repeat, so they sit lower). A kick, its knock-down cry, a scream and Mario's "hoo"
  together clipped at punch 1.0 / down 0.92: hence these.
- **Rate limits** (`e64_sound_cry`): two voices at most; priorities scream 1 < pain cry 2 < knock-down / death cry 3;
  a higher one takes the channel of a lower one; one voice per person (a new cry from the same person replaces the
  last); **one scream at a time**, then 36-76 frames from its start before the next. Most scream attempts are refused (the test saw
  14-21 refusals for 1-2 screams over 6 s of panic).

**Levels** (`tests/base/punch_demo.py`, out/look/punch/punch_solo.wav, effects only, NYC): a blow with its cry
peaks at 0.65-0.8 FS, -12 to -16 dBFS RMS over 250 ms; the screams and dazed groans between blows sit at -16 to
-25. The combo's busiest moment (hook and kick on top of a scream, a knock-down cry and Mario's "wah" / "hoo")
still touches full scale for ~9 samples on two transients, after the volumes were lowered from 1.0 / 0.92 (inaudible,
the N64 mixer clamps). With the level's music (punch_mix.wav) the blows stand 8-12 dB over the bed.

**Recording**: `punch_demo.py ROM OUTDIR [--solo]` (dumpaudio, never E64_FAST; `PUNCH_DEBUG=1` prints the
counters every third frame). ROM: a city ROM (generate.mjs) with the fresh base written over its first BLOB_ROM
bytes (padded with 0xFF) and the CRC fixed (`tests/base/n64rom.py` fix_crc): no regeneration of the city. The scene
brings six of the spot's people round Mario as bystanders and turns him side-on to the camera (a victim straight in
front of him is hidden behind his back).

## The jet's hit (Dec 2026)

A person struck by Mario's jet or killed by its crash's blast (life.md "The plane"). The townspeople's voices borrow
channels 10 and 11, which are the jet's (and then the fire's), so on their own every plane kill was silent. Now
`e64_sound_impact(strength, voice, cry, delay)` handles them:
- **E64_SND_SPLAT** (bank entry 69, after the sword fight's: synth_sounds.py `splat()`, JET_HIT_SOUNDS) = punch("plane"): a deeper, longer
  thump (104 -> 44 Hz, 0.11 s), more meat and crunch, under an airframe knock (damped modes 290-1450 Hz) and a wet
  splat (400-2600 Hz noise, ~50 ms), driven; 0.6 s, 7 KB ADPCM; seq 0 `.sound_e64_splat` with `.layer_e64_splat`
  (note length 62).
- It plays on the one-shots' channel 15 at priority 3, cutting whatever was there. While the boom holds 15, it plays
  on channel 11, at 0.8 x the volume, and the boom ducks.
- The cry goes on channel 12, the tyres' channel, held through `sLayerLeft`; plane_tick, boom_tick and car_tick leave
  12 and 11 alone meanwhile. Under the fire it plays at 0.75 x the volume.
- The jet's loops duck 45-60 % (`sDuck`) and recover over ~0.5 s.
- A blast staggers its first four kills: 16, 28, 40 and 52 frames after the boom (at 10, 19 the boom's first burst masked them), on channel 11 at 0.92 x, the boom ducked 60 %.

Measured (`tests/base/test_planekill.py --record`; numbers in the release notes of the branch): every ground hit
rises well above the jet's roar (RMS at the hit against the 0.5 s before it), and the blast's kills are measured
against the control (`--no-blast-people`: the same crash, nobody near it). The first recording clipped (peak 1.0:
boom + splat + cry at full) -> the volumes under the boom above.

## Pedestrian hits on the map (Dec 9 2026)

The open world's kills -- fists (jab, kill, the dive / slide-kick slam, the finishing blow on someone down), katana (cut, combo, lunge, dash, spin), shotgun
(close, far, one blast into several), the car (a bump, a run through a group) -- each get an impact, a cry and a fall,
over the city's music. The audit (`tests/n64/emu/ped_sfx.py` on Manhattan midtown, below) found on master 1ae5c4f:
- **one channel for everything**: on the map `e64_sound_duel` and the punch played on channel 15 only (`fx_play`), each
  start cutting the last; the duel samples had no length in `sFxFrames`, so the channel was "busy" for 1 frame and the
  spatter (GORE, prio 2) was refused in the very frame of its FLESH (prio 3), and any pigeon could cut an impact;
- **a crowd was one sound**: three people cut in one frame got one FLESH (the others refused or cut);
- **the shotgun had no flesh at all** (only SM64's SOUND_ACTION_HIT_2 under the cannon), **the car's run-over** only the
  crash sample at priority 1, and **no cry while driving** (the voices' channels 10/11 are the engine's: every cry
  refused); **no body fall anywhere** (the fall sample existed only in the temple's pool; `e64_sound_duel_after` played
  at once on the map);
- the car's hits sat 0.5-4 dB over the music under them (bump min -1.9 dB: buried).

**Now** (e64_sound.c "the hits on the map"):
- `e64_sound_ped(kind, outcome, pos, speed)` from `hit_person` (e64_life.c) for every person hit: outcome 0 hurt,
  1 down, 2 killed. Katana / shotgun: FLESH (or KILL on the felling blow) at the body, GORE 3+n frames on, FALL when the
  body lands (9 frames; the car's thrown bodies 13-23 by the speed). Car: the crash sample low (0.78 pitch, the bonnet's
  thud) once a frame, the body's FLESH / KILL crunch, the fall. Fists: the blow's own punch (`hits_this_frame`; the
  blow that kills: the heaviest punch at full, `e64_sound_punch_kill`), a second body in the blow a thump of its own.
  One impact per person per frame (five pellets in one body: one; the kill's over the first hit's).
- **Four hit voices** (`map_hit_play`): channel 15 and, *lent* for the sample's length, 14 (the second bed), 12 (the
  squeal, when the tyres and the jet's cry layer are quiet) and 13 (the first bed). `ch_loop` skips a lent channel; when
  it comes back the loop starts again and the bed fades in. Free voice first, else the oldest of the least important
  no more important than the new one -- never one started in the last 4 frames (a crowd's impacts are not stolen by
  their own spatter). The busy time is the sample's real length (`snd_frames`).
- **Cries**: on foot the voices' channels 10/11 as before (now logged: `E64_SEV_CRY`); driving, or both voices busy, a
  pain / death cry goes to a hit voice (`hit_cry`, placed at its start). Never while flying or the fire burns (the jet's
  own `e64_sound_impact` cries on its layer).
- The fight's delayed sounds (`e64_sound_duel_after`, `e64_sound_cry_after`, the `sLater` queue, 24 entries) run on the
  map too.
- **The music ducks** under the hits on the map as in the temple, deeper (x0.8 of the temple's: a kill to 0.4, -8 dB)
  and held 6 frames, back over ~0.4 s. Hits Mario dealt never drop under 0.7 of their volume by distance (the shotgun
  at 900 units). All map hit volumes x0.72, and the starts summed (decaying 0.72 a frame) are trimmed over 1.2
  (`MAP_LOAD`): at full they clipped.
- The log (`gE64Sound.log`) also records the map's cries (ev 16), punches (17) and the car's thuds (18);
  `pedCount[]` (0x200) counts them, `pedHits` (0x208) the persons sounded.

**Measured** (box, dumpaudio, Manhattan midtown with its music; each scene its own moment; "over music" = the effect's
loudest 30 ms in the 30-400 ms after the hit frame, from the music-muted run, against the music under it, mix minus
solo, capped at +40 when the ducked music is nil; per scene median / min; the peak-vs-0.5 s columns are the mix's
loudest 30 ms against the 0.5 s before the frame, which holds Mario's own swing, voice or the gun):

| kill kind | hits/kills | before: over music (med / min) | after | after: impact, cry, fall (log) | the effect alone, peak dBFS before / after |
|---|---|---|---|---|---|
| fist hit (jab) | 1/0 | +8.3 | +6.4 | 1, 1, - | -11.7 / -11.6 |
| fist kill | 1/1 | +7.6 | +17.7 | 1, 1, 1 | -11.5 / -10.1 |
| slam (dive into two) | 2 down | +14.9 (one sound) | +21.4 | 2, 2, 2 | -10.8 / -10.4 |
| jab finishing someone down | 1/1 | +7.3 | +15.0 | 1, 1, 1 | -11.5 / -10.9 |
| katana cut | 1/0 | +9.5 | +40 | 1, 1, - | -8.8 / -10.1 |
| katana combo (3 people) | 6/3 | +8.6 / +7.9 | +25.3 / +10.6 | 6, 4, 6 | -9.3 / -8.8 |
| katana lunge | 1/1 | +40 | +14.5 | 1, 1, 1 | -9.0 / -9.2 |
| katana dash (3) | 3/3 | +11.2 (one impact) | +20.7 | 3, 3, 3 | -9.8 / -9.9 |
| katana spin (3) | 3/3 | +40 (one impact) | +40 | 3, 2, 3 | -7.7 / -7.8 |
| katana finishing someone down | 1/1 | +40 | +13.5 | 1, 1, 1 | -8.4 / -9.2 |
| shotgun hit close | 5 pellets/0 | +7.8 (SM64's hit only) | +39.3 | 1, 5, - | -7.4 / -6.7 |
| shotgun kill close | 1/1 | +13.6 | +18.9 | 1, 1, 1 | -7.2 / -7.5 |
| shotgun blast into 3 | 2/2 | +10.5 | +18.4 | 2, 2, 2 | -7.0 / -6.9 |
| shotgun hit far (900) | 5/0 | +17.1 | +40 | 1, 5, - | -7.3 / -7.5 |
| shotgun kill far | 1/1 | +7.1 | +40 | 1, 1, 1 | -7.3 / -6.7 |
| shotgun finishing someone down | 1/1 | +7.1 | +14.0 | 1, 1, 1 | -7.4 / -6.5 |
| car bump (4 hits) | 4/1 | +3.1 / -1.2 | +12.6 / +8.8 | 8, 4, 13 | -15.7 / -11.8 |
| car run through 3 | 2/2 | +4.8 | +9.5 | 2, 1, 2 | -13.4 / -12.3 |

The over-music figure of one hit moves a few dB between runs (the music under it is another bar after any change in
timing): the plain jab's hit measured +4.9 .. +8.3 before and +5.4 .. +7.6 after. It is the weakest of all (its
sample is the lightest; at 0.8 it sat ~5 dB under the hook and the kick): all three blows now play at 0.95, the
felling blow (a jab finishing someone down included) is the kick's sample at full, a kill's impact ducks the music to
0.4. The katana's and shotgun's finishing blows are the KILL impact.

(Before, the log held only the katana's FLESH: the punches and cries played but were not logged; the car's cries were
refused, nothing fell; a crowd got one impact.) Clipping: the old game already touched full scale for a few ms at the busiest hits (the
shotgun's own blast, the combo's third cut under Mario's "hoo-hah"): 254 clipped samples in the hits' windows before,
246 after.

**Pedsfx2 (Dec 9 2026 evening): a stable reference, the jab layered.** Judged on the music in the one instant under a
hit, the test flipped between unrelated builds (fist_hit +5.9 on one, +7.1 on another; slam +15.4 vs +40): a new map
blob shifts the frames, so each hit lands on another bar of the song, and the music under a 30 ms instant swings 20 dB
(a drum, a rest). The reference is now **the music bed**: the 75th percentile of the music's 30 ms power (mix minus
solo) over the 3 s either side of the hit, undocked -- stable, and conservative (it ignores our duck). The instant
figure is still printed in brackets. On that bed the plain jab sat at +7.1, so every landed blow now plays a **second
punch sample under it** (the kick's thump, 0.85, pitch ~0.84; under a kick or a felling blow the hook's crack) on
another hit voice, every punch ducks the music to 0.4, MAP_LOAD 1.2 -> 1.8 (the two layers fit), the car's thud 1.0
(bump 0.75). Over the bed now: jab +9.1, felling punch +10.2, jab on someone down +8.8, slam +17.9; katana +7.3 .. +11.5;
shotgun +9.6 .. +13.2; car bump +9.4 (min +7.8), run-over +8.1. The test also asks the jab, the felling punch and the
jab finishing someone down for >= +8 each.

**The test**: `tests/base/test_ped_sfx.py` (full tier of the base tests): makes
out/roms/manhattan_ped.z64 (gencache), runs ped_sfx.py twice side by side (with the music, `--solo` muted: the runs are
deterministic, the same hits in the same frames) and fails when any kind's median is under +6 dB over the music under it
or one hit under +3, a hit frame has no logged impact or is under -26 dBFS alone, a crowd frame has under two impacts,
a kill / knock-down has no cry or fall, or the clipping grows past the old level. `--analyse` measures a folder again.
`ped_sfx.py ROM OUT [--solo] [--scenes a,b] [--wavs]` writes OUT/wav/<scene>.wav per scene.
Harness traps: Mario falls asleep standing idle through a long run (ACT_START_SLEEPING: he neither fires nor dives) --
the scene wakes him; people parked past 6500 units are dropped and others spawn (the stage's people churned) -- park
them at 5000.

## Samples (synth_sounds.py)

| # | name | rate | what |
|---|---|---|---|
| 0 | engine_lo | 11200 | V8 at 1200 rpm, 8 exact cycles. Cross-plane bank offsets, pulse kicks, exhaust resonance, intake noise. |
| 1 | engine_hi | 16000 | the same model at 4000 rpm, 24 cycles, brighter muffler |
| 2 | squeal | 16000 | 1 s, crossfaded loop |
| 3 | road | 11200 | tyre roar, 1.5 s |
| 4 | traffic | 8000 | 7 s city bed |
| 5 | park | 12800 | 3 s leaves and air |
| 6 | water | 11200 | 4 s laps |
| 7 | wind | 8000 | 5 s gusts |
| 8, 9 | door_open, door_close | 16000 | latch, hinge, thump |
| 10 | starter | 16000 | cranking, then a catch and a 0.45 s fade |
| 11 | crash | 16000 | 1.25 s thump, crunch, debris |
| 12 | pop | - | exhaust backfire |
| 13 | horn | 16000 | 400/410/500/510 Hz; attack plus a periodic loop |
| 14-16 | sparrow, warbler, tit | 16000 | bird calls |
| 17 | pigeon | - | coo |
| 18 | far_horn | 8000 | distant car horn |
| 19 | siren | 8000 | 2.4 s distant siren |
| 20 | jet | 16000 | the jet's turbine at cruise: whine, fan buzz, roar; a 1 s exact loop |
| 21 | stall | 16000 | the stall horn, one 0.2 s pulse (loop) |
| 22 | boom | 11200 | the jet's crash, 3.4 s one-shot: a bright crack, a sub thump falling 150 → 32 Hz, a low rumble swelling twice, the fireball's roar, 140 crackle pops, metal panel modes, 46 debris clanks over 2 s; tanh grit (seed 1201, ~21 KB) |
| 23 | fire | 8000 | the burning wreck: a flame roar hump (150-400 Hz) flickering, crackle pops wrapped round the loop; a 1 s exact loop (seed 1202) |
| 24-26 | punch_jab, punch_hook, punch_kick | 22050 | the punch (above) |
| 27-50 | people_<voice>_<cry> | 16000 | the townspeople's cries: man_a, man_b, woman_a, woman_b x ow, ugh, agh, down, scream, help (TTS, voices.md) |

How the samples are built:
- Loops are cut on whole cycles or crossfaded (`loop_xfade`), so they have no clicks.
- Loop points go into the AIFF INST/MARK chunks.
- The decomp's `aiff_extract_codebook` (or `tabledesign`) and `vadpcm_enc` encode them.

## Workflow notes

**Copying.** `base/build.sh` rsyncs `base/sound/samples/sfx_e64/` and `base/sound/sound_banks/26_e64.json` into the tree. New untracked files in the tree are not carried by patches.

**Patches.** Changed decomp files need their patch written, or `build.sh` resets them to pristine. Write the patch per file:

```
git diff --no-color <base> -- file > base/patches/<path with / as __>.patch
```

This avoids a full `mkpatches.sh`, which can clobber other people's patches.

**Recording audio.** Use mupen64plus with the dumpaudio plugin (`sound_demo.py`). The plugin writes the emulated audio sample-exact. **Never use `E64_FAST`**: it skips the audio lists. `--solo` sets `E64Sound.testSolo` bit 0, which mutes the level's music. Scenes: `walk`, `drive`, `tour` (`E64_TOUR="name:x:z,..."`, in world units), `jetcrash` (the jet called in the air, dived into the ground: the blast, the fire, the death warp).

**Levels (the drive scene, 2026-12-07, mixed with music).**
- Engine and car: about −18 to −22 dBFS RMS.
- Ambience alone: about −35 dBFS, under the music at about −24.
- The starter was turned down to vol 0.55 with a 0.45 s fade; before that it was 14 dB louder than idle.

Demo WAVs are in `out/look/sound/` (`*_solo.wav` without music, `*_mix.wav` with it). Sample previews are in `out/look/sound/samples/`.

**Map classes.** The mid5 test map has little green or water at level 0 (306 units per texel). Small ponds come through the water probes rather than the map.

## The level's music (Dec 2026)

- **Choice:** the level header's byte 0x3C holds a SEQ id. The page's Music menu, `generate.mjs --music NAME|SEQ` and the tests all read one list, `web/js/n64/music.js`: Earth 64's theme plus the 20 SM64 songs that loop. 0, or an id that isn't a sequence, means the theme (`e64_level.c`).
- **The theme:** seq 0x23 (`SEQ_E64_THEME`), `tools/music/theme.mjs` → `base/sound/sequences/23_e64_theme.m64`, 5.2 KB, played by SM64's credits bank 0x25.
  - It is an N64 arrangement of a reference song (C minor, 89 bpm, Eb–Cm–G–F loop and its hook), found by `tools/music/analyze.py` + `topline.py` (librosa).
  - Form: a 4-bar intro that plays once, then A/B/bridge (24 bars, 65 s) loops.
  - `tools/music/encode.mjs` is Studio 64's encoder plus an intro/loop split.
  - New ids need: `include/seq_ids.h` before SEQ_COUNT, `sound/sequences.json` (its bank), and a `sBackgroundMusicDefaultVolume` entry in external.c (a STATIC_ASSERT checks the count). `build.sh` copies `base/sound/sequences/*.m64`.
- **Traps found by `tests/n64/emu/music_check.py`** (it patches the music byte into a copy of the ROM and boots it):
  - The castle's song is refused while `gNeverEnteredCastle` is set (sound_init.c `set_background_music`). Earth 64's save never enters the castle, so the patch allows it in LEVEL_BOB.
  - Star select (160 bytes), Toad's and Bowser's messages and the race fanfare are jingles that finish within a second. The player's flags show 0x40 (finished), not 0x80.
  - Intro, Peach's message, victory and ending play once and stop.
  - None of these are in the list.
  - All the listed songs keep seq 0 in the persistent pool, so the effects keep sounding, credits bank included.
- **Recording:** `music_check.py ROM OUT SEQ --record` writes `music_<seq>.wav`. It keeps Mario awake: asleep, SM64 turns the music down, which looks like a level drop after ~45 s. It needs the dumpaudio plugin (`$M64_DUMPAUDIO`).

## The temple's music (Dec 2026)

Six original sequences for the LSJ temple easter egg. Each is its own deterministic script in `tools/music/`; `node tools/music/<name>.mjs` writes `base/sound/sequences/<id>_e64_<name>.m64`. The scripts sit on `tools/music/lib.mjs` (a `Song` with tracks, `put`, `mel`, `write`) and `tools/music/encode.mjs`.

| id | seq | script | where | banks | size | loop |
|---|---|---|---|---|---|---|
| 0x24 | SEQ_E64_LODGE | lodge.mjs | the lodge: organ/choir processional, D minor, 69 bpm | 1D_bowser_organ, 10 | 1728 B | 83.5 s |
| 0x25 | SEQ_E64_PARTY | party.mjs | the party: 90s house with a sinister turn, F minor, 124 bpm | 11, 18 | 3822 B | 61.9 s |
| 0x26 | SEQ_E64_WING | wing.mjs | the surveillance wing: saw ostinato with a b5, rimshot clock, camera pings, spy melody, E minor, 138 bpm | 18, 12 | 2326 B | 55.7 s |
| 0x27 | SEQ_E64_STAIR | stair.mjs | the stair and the pit until the idol wakes: drone, drips, heartbeat, gongs a tritone apart, C Phrygian, 60 bpm, heavier each 4 bars | 12, 10 | 1270 B | 64 s |
| 0x28 | SEQ_E64_MOLOCH | moloch.mjs | Moloch's fight (v2, a black mass): organ pedal/ostinato/chords/lead/detuned stabs, monk chant + breathing monks, flat boys' choir, gamelan + gong, taiko; C Phrygian/Locrian, 138 bpm accelerating to 168 in D | 1D_bowser_organ, 10 | 3070 B | 47.4 s |
| 0x29 | SEQ_E64_MOLOCH_FINAL | moloch.mjs | phase III: the same material in Db, 160 -> 188 bpm, ostinato and taiko in 16ths, boys doubling the chant, tritones in quarters/eighths, a 2-bar swell | 1D_bowser_organ, 10 | 3904 B | 38.2 s |
| 0x2A | SEQ_E64_PARTY_FIGHT | party_fight.mjs | the party's masquerade sword fight: silent room, then a tutti hit on step 0 and the party theme as a battle, F minor, 152 bpm | 11, 18 | 4404 B | 50.4 s |

The victory stays SM64's `SEQ_EVENT_CUTSCENE_VICTORY`.

**The party fight (0x2A, `party_fight.mjs`, "Neon Ritual -- Masquerade").** The party room is silent until Mario pulls the sword
from the dance floor. Then this seq starts, and its first event (step 0) is a tutti at velocity 127: orchestra hit in
octaves, splash, kick, clap, snare, low tom, the bass's F, and a brass + organ F minor stab. That is 15 voices, the
seq's polyphony maximum. Form at 152 bpm:
- hit 2 bars (once): the hit, two answers on Db and Eb, then a C bar that rolls in.
- A 8: the party hook on the square, with the brass an octave under it; 16th hats, a 16th slap bass, brass stabs on every off-beat.
- B 8: the Neapolitan Fm Gb Eb C7 with the perc synth's line; the saw creeps up a half step a bar; orchestra hits on the C7s.
- C 8, heroic: half time over Db Eb Cm Fm | Db Eb C C (IV V iii vi of Ab), a broad melody in octaves, the organ held, steel-drum 8ths.
- D 4: the hook a whole step up in G minor.
- build 4 on C: snare 4ths, then 8ths, then 16ths; the saw climbs in quarters to the leading tone; hits on every beat.
- Then the loop goes back to A, so the opening hit plays only once.

Same banks and programs as party.mjs. The velocities are the same in every section on purpose: an Fm bar of organ/bass/stabs
is then byte-identical wherever it occurs, and the encoder reuses it (5.2 KB -> 4.4 KB).

The orchestra hit's and the cymbal's channels are 1.5 dB louder, and all their later notes are 1.5 dB softer (velocity
x 0.92; amplitude goes with velocity squared), so the opening wins.

Measured with `music_check.py` on the test-blob ROM. The base ROM alone has no level blob, so its music byte patch
misses and the theme plays: use `tests/base/make_test_blob.py`'s `out/roms/e64_test.z64`.
- Music only (two passes from the onset): RMS -19.5 dBFS, peak -1.8 (the hit), no clipping.
- The hit is the strongest 10 ms transient: -10.9 dB vs -12.2 for the next one. Its peak is 2.7 dB over anything later.
- The first sample after the silence comes 30 ms before the hit's peak.
- Sections: A -19.2, B -20.2, C -19.0, D -19.1, build -20.2 dBFS RMS.
- Chroma: F minor; C centres on Ab/C; D on G/F#/A/D.
- The real loop is 50.41 s, not the nominal 50.53 (tempo rounding). listen.py self-similarity is 0.987 at that lag,
  vs 0.97 at an unrelated lag.
- Seq volume 59; the default volume in external.c is 75.

**Where it plays.**
- `e64t_rooms.c` gives each area its seq. The pit uses SEQ_E64_STAIR too: the same seq on the next area goes on without a restart, so the descent continues into the pit.
- `e64t_boss.c` plays SEQ_E64_MOLOCH at intro frame 140, the idol's roar. `next_phase()` plays SEQ_E64_MOLOCH_FINAL when phase III starts.
- Test hook: `gE64Temple.test` bit 1 (+0x60, value 2) jumps a running fight to phase III.

**Bank rules (US heap).**
- A sequence may use at most **2 banks**, and both must fit the temporary bank pool (0x2A00 per side). Ctl sizes: 10 = 3088, 11 = 5312, 12 = 2368, 18 = 4416, 19 = 5040, 1A = 2272, 1D = 816, 25 = 5712.
- `set_background_music` calls `sound_reset` on every music change. That clears the pools and preloads the jingles into persistent memory, leaving ~3.8 KB of persistent bank space. The level music always loads temporary.
- In the sequence, `c6 N` (setbank) is an index into the seq's list in `sound/sequences.json`, not a bank id.

**The AUDIO_INIT_POOL trap.** The init pool holds the AI buffers (3 × 0xA00), the seq/ctl/tbl headers and the bank sets. The seq header grows by 8 bytes per sequence. At 41 sequences the 0x2500 pool overflowed: **every ROM hung at frame 0**, with no error. Fix in `data.h`: `AUDIO_INIT_POOL_SIZE` 0x2500 + 0x100 and `AUDIO_HEAP_SIZE` + 0x100, which is room for ~32 more sequences. The pool budget did not move.

**Sample tunings.** These were measured by FFT. Key 39 is middle C (MIDI = key + 21); `shift` in `lib.mjs` corrects them.
- Sounds an octave low (shift +12): Bowser organ, gospel organ, monk choir, lahna, convolution, les paul, trombone, orchestra hit, bank 1D.
- True (shift 0): slap bass, sine bass, saw, square, perc synth, strings, brass, horns, boys' choir, alto flute, harpsichord, rhodes, timpani, vibraphone, music box, piano.
- An octave high (shift −12): trumpet, pan flute, steel drum, gong, sitar 2.
- Avoid the gamelan, which is inharmonic.

**Raw-key instruments** (`kind: 'raw'`, the key picks the sample):
- **Drum kit (0x7f, the same in every bank):** kick 0-15, rimshot 16, snare 17-19, toms 20-32 (panned low → high), tambourine 33-40, a tom-like 41-50, conga 51-62, clave 63.
- **Bank 11/18 hihat:** key < 24 closed, otherwise open.
- **Cymbal:** key 28 the splash, otherwise the bell.
- **Snare:** < 18 snare 1, otherwise snare 2.
- **Bank 12 prog 8:** kick 2 at 15, metal rimshot otherwise.
- **Triangle/cabasa:** < 60 closed triangle, 60 open, > 60 cabasa.

**Encoder.**
- Each track's notes are `note1` layers, cut into bar chunks.
  - Identical consecutive chunks become `f8 n … f7` loops.
  - Chunks reused anywhere become subroutines (`fc` calls).
  - One-shot drum notes are gap-filled to the next note or the bar line.
  - Together this took party.mjs from 10.5 KB to 3.8 KB.
- Per-track ADSR (`env`), release and vibrato (`vib`). The envelopes are emitted 2-byte aligned at the end.
- `verifySong` plays the bytes back and compares every note, so a compression bug fails the build of the .m64.

**Listening by analysis.**
- **`tools/music/listen.py WAV --loop SECONDS`:** peak, clipped samples, RMS per second, quiet seconds, key (Krumhansl), and loop self-similarity.
- **`tests/n64/emu/temple_music.py ROM OUT [--areas …] [--secs 70] [--record]`:** enters the temple, warps through the areas, and records each one. It checks:
  - the seq and loudness;
  - a steady loop after 60 s;
  - jump and punch SFX on top;
  - seq 0 still persistent;
  - the boss seq starting at the roar and the final seq at phase III.
- **Gotcha:** the idol stands at z −1600 and wakes when Mario is within 1500 in z. A test that puts Mario at the pit's centre (z 0) never wakes it.
- **Level targets:** RMS about −19 to −20 dBFS, peak below −1 dB. The SFX checks at a recording's end may clip; that is the effects, not the song.
- **Clipping can be the effects, not the song.** The stair's recordings clipped at 7, 21, 35 … s: every 420 frames (14 s), the stair's prop plays a rumble (QUIET_POUND2) and a far Bowser roar (`e64t_props.c`). Find such clips by their period and band (a 58 Hz pound plus the roar) before turning the song down.
  - The music alone, with those windows cut out, peaks at −0.7 dB with RMS −18.8 (seq volume 80, the drone at 58).
  - The fight's clip ~3 s into phase I is the boss's slam SFX.

## Revision 2 (Dec 2026): the stair's splash, Moloch as a black mass

**The review of v1.** Lodge, party and wing stayed as they are. The stair sounded good apart from a strange splash
repeating all the time. Moloch had to be more biblical, like church organ music, mysterious and nearly satanic,
with action elements: really disturbing. (The v1 recordings are kept as
`out/music/temple/*_v1.mp3`.)

**The splash was not the music.** The stair's falling drip objects (`bhv_e64t_drip_loop`, `e64t_props.c`, spawned every
37 / 53 frames) played `SOUND_OBJ_DIVING_IN_WATER` when they landed: a splash every ~1.5 s, louder than the song's own
quiet rimshot drips. They now land silently. Check: transients in 3-10 kHz over 88 s of the stair's recording went
from 82 (v1) to 5. Lesson: before rewriting a voice that sounds wrong, list the area's game SFX
(`grep play_sound` in its props/behaviours) -- a sound "in the music" may be the level's.

**The stair's rumble + roar** (every 420 frames) now play from `sFarBelow` = {0, -3000, 0} in camera space instead of
`gGlobalSoundSource` (at the camera), so SM64's distance falloff turns them down: the v1 recording clipped there (516
samples); v2 has none, peak -2.2 dBFS. The song's orchestra hits / gongs in bars 13-16 lost ~2 dB of velocity.

**Moloch v2 (moloch.mjs).** Banks 1D (organ, boys' choir) + 10 (monk choir, gamelan, gong, the kit) -- the lodge's
pair; bank 19 (timpani, strings, brass) is gone: two banks only, and the monks + the organ were the point. The organ
leads on five channels of bank 1D (all its programs are the same organ: the "registrations" are voicings): a pedal
(C1 + C2 held), a low ostinato C C Db C Gb F Db C in eighths (sixteenths in phase III), sustained chords that are
sacred-but-wrong over the pedal (C(b9), C dim, Db/C, B dim/C), a lead in full registration (the line, an octave and
a twelfth under it), stabs on a second organ detuned -19 cents (`bend: -2`). Monks chant a black-mass motif in
parallel fifths (tritones at the leaps) and syllables "Mo-loch" in D; a second monk channel breathes (an envelope that
swells and dies every 2 beats) on a minor-second cluster; the boys' choir, 9 cents flat, sings slow chromatic falls
high above; the gamelan (inharmonic) is the wrong bell. Taiko = the kit's kick pitched lowest (key 0) + low toms +
conga "ka". Form: intro 2 (tutti cut off by silence, roll, Db/C, Gb/C) | A black mass 8 | B descent 8 (parallel
tritones falling chromatically, then minor-second clusters) | C 4 (tutti, silence, whisper, bell, then a swell
re-struck in 8ths then 16ths, velocity 46 -> 108) | D battle 8 (ostinato on C, Gb, Db, G; 146 -> 168 bpm; a G7(b9)
that resolves wrong, to Gb, then silence). Phase III: same material in Db, 160 -> 188 bpm, everything denser
(16th ostinato and taiko, the boys doubling the chant, the falling tritones in quarters and eighths), form A C B D.

**Encoder additions.** `song.tempos = [[step, bpm], ...]` (accelerandos: the sequence script waits and sets the tempo
in step with the channels, then jumps back to the loop's tempo) and a track's `bend` (chan_pitchbend, US:
2^(bend/127), 1 = +9.4 cents). Polyphony kept <= 15 (20 voices with the fight's SFX): `E64_SONG_JSON` + a per-bar
count found the dense spots (chords trimmed to 3 notes, stabs to 2).

**Measuring a stem** (`tools/music/stem_rom.py`). To see whether the organ really leads: copy the ROM, find the seq's bytes in it, zero the `df`
(chan_setvol) byte of the channels to mute, and record with `music_check.py COPY OUT 0x28 --record` (BOB level: no
temple SFX). v2: organ channels -21.0 dBFS RMS, the rest -23.0 (organ 62 % of the energy, after raising the organ
volumes and lowering the taiko: at first it was 51 %). Music alone (music_check, BOB): 0x28 RMS -19.3, peak -2.4 dBFS; 0x29 RMS -19.1,
peak -3.1. The loudest moments were the tuttis (intro, C, the D's Gb hit: -0.5 at first) and the A's downbeat right
after the loop with the Gb tutti's gong still ringing: tutti velocities trimmed, the gong channel at 66. (In a
music_check recording the jump at the end is the effects check, ~SECS + 13 s: don't read that peak as the song's.)
In the temple: the stair -21.4 RMS / -1.7 peak (the distanced roar), the fight -18.9 / its only clip is the boss's
slam 3 s in (SFX), phase III -18.9 / -3.3. Loops: listen.py self-similarity 0.985 / 0.984. Key analysis (chroma): C, G, Db, B, Ab, F# lead (C Phrygian /
Locrian with the tritone; listen.py's Krumhansl says "C major" from the pedal's overtones, there is no E in the score).
Seq volume 68 for both.

## Moloch's pit audio QA (2026-12-09)

**Why.** The entry and the sword strikes were silent. Every sound of the temple's last part (the stair, the
pit, the awakening, the three phases, the death, the tapes, the island after) was audited the way the engine plays
it: `tests/n64/emu/temple_sfx.py` (suite `moloch_sfx`, full tier, headless) reads SM64's sound request ring
(`sSoundRequests` / `sSoundRequestCount`) every frame, which sound holds each bank's ONE channel (`sCurrentSound`,
`sSoundBanks` entries 0x1C bytes: soundBits +0x14, status +0x18, 2 = playing) and the notes' real gains (`gNotes`
+0x3C/+0x3E targetVol: envelope, velocity, channel and distance volume all in; a note's channel tells music (players
0, 1) from SFX (player 2, channel = bank)). A request is heard when its id takes its bank within 4 frames, holds it
(not cut short by another), and its gain is >= 0.55 of the music's loudest note. This works with `E64_FAST` (the RSP
audio lists are skipped, the CPU's notes are not). `--record` adds the WAV (dumpaudio), `--mute music|sfx` writes
`fadeVolume` 0 every frame to players 0+1 or 2 -- the same play frame for frame, so three runs give stems;
`temple_sfx_stems.py MIX SFX MUS` then gives each request's SNR (effects vs music, 300 ms after it).
`tests/n64/emu/sfx_probe.py` measures any sound alone (inject into the ring with `bits | 1`: SOUND_ARG_LOAD ORs in
SOUND_STATUS_WAITING, the sounds.h comment values leave it out).

**What was wrong (master cf1018b), and why.**
- *Distance.* The idol fights 1900-2900 units from the camera; SM64 scales a sound linearly to 1 - 0.8 d / (13000/3)
  for banks 3+ (WF's reach): gain ~9000-10000 against 23040 at the camera (-7.5 dB), under the music (fight RMS -16 to
  -19 dBFS). Slam tell KING_BOBOMB SNR -1.5..+3.8 dB, its steps -4..+2, the charge's roar +-2.
- *One channel per bank, same-source rule.* A request from the SAME position pointer as a sound still in its bank is
  dropped at once if its priority byte is lower (process_sound_request). Moloch's hurt roar (OBJ2_BOWSER_ROAR, prio 0)
  came 9 frames after KING_BOBOMB_DAMAGE (prio 0x40, 16 frames): dropped on every hit. The final blow's roar lost the
  same bank by arbitration. TAIL_PICKUP at the stagger lost to the slam's THWOMP (0xA0): never heard.
- *Continuous sounds asked for once.* AIR_BOWSER_SPIT_FIRE and GENERAL_EXPLOSION6 have no SOUND_DISCRETE: they stop 2
  frames after the last play_sound. The breath asked every 9 frames, the columns once: 2-frame blips (SNR -5..-10 dB).
  The dying bursts the same.
- *The breath's tell* (OBJ_BOWSER_INHALING) is a quiet sample (-29 dBFS RMS at the camera): SNR -9.9 dB.
- *OBJ_BOWSER_INTRO_LAUGH* starts ~69 frames (2.3 s) after its request and has SOUND_LOWER_BACKGROUND_MUSIC: it ducked
  the boss theme to 20/127 for 3 s right after the roar that starts it.
- *Silent sword strikes.* The katana's swing (GENERAL_SWISH_AIR at Mario, prio 0) was dropped whenever the slam's
  BOWSER_BOMB_EXPLOSION (52 frames) or the charge's WALL_EXPLOSION (40) still held GENERAL -- i.e. exactly when the
  stagger window opens and Mario cuts. The clang (ACTION_METAL_BONK, -23 dBFS) lost ACTION to the blade's own
  BOUNCE_OFF_OBJECT. In e64_weapons.c kt_on_hit plays ACTION_HIT_3 then ACTION_BOUNCE_OFF_OBJECT from Mario in the
  same frame: the bounce (0xB0) always replaces the hit (0xA0) -- the katana's own hit sound never plays (shared file,
  not changed here). The column marks asked FLAME_BLOWN every 8 frames per column (OBJ flooded).
- *Fire marks.* A rain mark lit on the frame of a charge's crash lost OBJ to the THWOMP: its eruption came unannounced.

**The fixes (e64t_boss.c, sound lines only, no timing).** The idol's sounds come from `sNear`: its camera-space
position (`cameraToObject`) pulled in to SND_NEAR = 1200 units, updated every frame of its loop -- the pan kept, gain
0.78 instead of ~0.45. (First try: SOUND_NO_VOLUME_LOSS on all of them, full gain: the fight's clipped samples went
609 -> 5468; with sNear 882.) `FIRST(s)` = s | SOUND_NO_PRIORITY_LOSS: priority = 0x4c * (255 - prio) only, so a far
idol is not last in its banks. Custom bits instead of new samples: SND_ROAR (OBJ2 0x04, prio 0x60) for every roar and
SND_DAMAGE (OBJ2 0x42, prio 0x60): equal priorities replace each other, so the hurt roar replaces the damage grunt 9
frames in; the last blow asks the roar instead of the grunt. SND_INHALE (OBJ 0x08 + LOWER_BACKGROUND_MUSIC): the music
ducks ~10 dB (-19 -> -29 dBFS) while it inhales -- the quiet sample's onset plus the pit going quiet is the tell.
SND_BOOM (GENERAL2_BOBOMB_EXPLOSION) for the slam's impact and the wall crash: GENERAL is left to Mario's blade and the
clang; SND_EXPLODE (GENERAL2 0x60 at prio 0x80) so the final blow's blast wins over a boom still ringing. SND_MARK (OBJ
0x55 at prio 0xB0): once per fire, first in OBJ (a THWOMP in that frame yields; its boom in GENERAL2 still sounds).
SPIT_FIRE asked every frame of the breath and for 24 frames of each eruption; EXPLOSION6 for 6 frames per burst. The
clang is GENERAL_METAL_POUND (-11.8 dBFS at the camera). The intro's laugh is OBJ_BOWSER_LAUGH (immediate, no duck).
TAIL_PICKUP moved to the stagger's frame 14. No sample added: 0 ROM bytes.

**Measured** (stems, median SNR of the effects over the music in the 300 ms after the request, master -> after; the
WAVs `out/tests/tqa_moloch/moloch_fight_{before,after}.wav`): slam tell KING_BOBOMB +0.9 -> +5.2 dB; fire marks
+1.6 -> +4.6; breath fire -0.7 -> +1.1 (and continuous: 22 blips -> held); katana swing SWISH_AIR +5.2 -> +7.6 and no
longer dropped; Mario hurt +6.2 -> +8.1; the hurt roar dropped on all 8 hits -> heard on all 8; clang none -> +6.3.
Fight RMS -14.6 -> -13.8 dBFS (music -18.3 -> -18.7, effects -17.0 -> -15.5); clipped samples intro..tapes 609 -> 882.
The suite check `moloch_sfx` (tests/base/test_moloch_sfx.py -> tests/n64/emu/temple_sfx.py + temple_sfx_check.py)
fails master's recording (the breath's fire not heard, the hurt roars dropped, TAIL_PICKUP / roars dropped) and passes
after; it reads RAM only, so it runs headless (E64_FAST) in the full tier.

**Lessons.** (1) Judge SFX by the engine's state, not by the code: a sound "played" may never get a channel. (2) A
boss far from the camera needs NO_VOLUME_LOSS; (3) never chain two sounds of one bank from one source unless the
second has the higher priority byte; (4) a continuous sound must be asked for every frame it should sound; (5) put a
boss's long booms in a bank the player's own action sounds don't use.

- **A merge can drop a sound again** (2026-12-09, tqa-moloch): with the difficulty branch's timings merged in, the
  fury's GENERAL_BOWSER_BOMB_EXPLOSION (from gGlobalSoundSource) met a katana swing / the clang on GENERAL's one
  channel and was dropped twice in a fight. All the idol's booms are in GENERAL2 now (SND_BOOM). The blow's coin
  (the difficulty branch's heal) spurts under the blow's own sounds: its COIN_SPURT is not one of the fight's key
  sounds. Run `moloch_sfx` after every merge that touches the fight's timing.

## The party duel (Dec 2026)

The masquerade's sword fight was silent: the strikes made no sound. Every
strike now has its own sound: Mario's cuts, the guests' sabres, blade on blade, flesh, gore, cries, falls, the pull
from the floor and the floor cracking.

**Why it was silent.** Nothing was missing in the code paths, but everything the duel played was SM64's generic
small stuff: `SOUND_GENERAL_SWISH_AIR` for every swing (Mario's and the guests'), `SOUND_ACTION_HIT_3` +
`BOUNCE_OFF_OBJECT` for a landed cut (from `kt_on_hit`, the same for a parry, a clash or flesh), `CLAM_SHELL1` for a
parry. Under the fight's music (RMS -17 to -19 dBFS, a dense 152 bpm battle arrangement) they did not rise above the
bed at all: the reference recording (`temple_party.wav`, 100 ms RMS over the last 4.5 s, where the
test's katana cut lands) varies only between -15 and -21 dBFS with no event visible. And Earth 64's own sound
channels (10-15) were dead in the temple: `e64_sound_tick` is live only in LEVEL_BOB, and the temple is LEVEL_WF.

**The route.** In the temple there is no car, no ambience and no townspeople, so `e64_sound_tick` has a third mode
(`gE64Sound.mode`: 0 off, 1 the map, 2 the temple: LEVEL_WF with `e64_temple_active()`, playing): channels 10-15
become a **pool of six one-shot voices** (`pool_play`): a free voice, else the one of the lowest priority (the nearest
its end among equals) if it is no more important. Priorities: 1 screams, the sabres drawn; 2 swings, gore, falls,
pain cries; 3 impacts (flesh, clash, parry, Mario hit), death cries, the held scrape; 4 the felling blow, the ring,
the crack. Each voice follows its source (`pos`, the guest's `oPosX..Z`): volume `1 / (1 + max(0, d - 450) / 1100)`
from Mario, pan from the camera (`place()`, shared with the townspeople's voices). The channels' note priority is
14, so when the 20 voices are full, music notes are stolen, never a strike. On the map the same calls go to the
one-shot channel 15 only (the katana on the townspeople: flesh + spatter instead of SM64's HIT_3).

**The API** (`e64_sound.h`): `e64_sound_duel(E64_DUEL_*, pos, strength)` -> voice or -1 (the caller then falls back
on SM64's sound); `e64_sound_duel_hold(ev, vol, pitch)` for the held scrape (stops 3 frames after the last call);
`e64_sound_cry_pitch(voice, cry, pos, pitch)` (in the temple the cries go to the pool: one voice a person, one scream
at a time). Each event (`sDuel[]`) has two samples that alternate (75 % the other one than last time), a random pitch
spread of 4-9 %, a little volume jitter, and `strength` moving volume and pitch (harder: louder, lower). The combo's
third cut and the lunge use the heavy whoosh; the guests' sabres the heavy whoosh pitched 0.86 (the host 0.72);
the dash the spin pitched 1.32. `gE64SoundHitFrame` keeps `kt_on_hit`'s generic sound out of a frame where the duel
already sounded its impact.

| event | where | samples |
|---|---|---|
| cut / lunge / spin / dash | `act_kt_slash` windup, `act_kt_air_spin` t 0, `act_kt_dash` t 6 | cut_light(_b), cut_heavy(_b), spin |
| sabre | a guest's strike (G_WINDUP -> G_STRIKE), the grieving partner rising, the host's levelled blade | cut_heavy(_b) low |
| draw | the guests drawing (G_DRAW t 8) | ring, quiet, high |
| clash | `clash()` | clash, clash_b |
| parry | `guest_hit` parry; the host's sabre falling to the floor (finale t 44) | parry |
| flesh + gore + pain cry | `guest_hit` a cut landing (wetter with `gE64KtBlood`) | flesh(_b), gore(_b), ow/ugh/agh |
| kill + gore + death cry | `guest_fall` | flesh_heavy(_b), gore(_b), down (the host: agh, his "down" at finale t 122) |
| fall | G_DOWN, when the body lands (OBJ_MOVE_LANDED or t 18); the host at finale t 122 | fall |
| hurt | `hurt_mario` (beside SM64's own MARIO_ATTACKED) | flesh_b high |
| scrape -> ring | the pull: held t 6-31, swelling with each tug; the ring at the heave (t 32) | scrape (loop), ring |
| crack | the floor's three blows (finale t 182 / 197 / 212: 0.35 / 0.65 / 1) and the panel's burst (e64t_props.c) | crack |
| scream | the partner kneeling by the fallen one | the townspeople's scream |

The guests' voices are the townspeople's TTS cries (voices.md): the lady a woman's, the men man_a / man_b, each guest
pitched its own way (`sVoicePitch` 0.92-1.12), the host man_b at 0.68 (his roar under the rage's laugh too).

**The samples** (`base/tools/synth_duel.py`, appended to synth_sounds.py's bank after the townspeople: E64_SND_DUEL
= 51 on; `e64_duel.h` their lengths in frames, generated). All synthesised, fixed seeds:

| # | name | rate | len | what |
|---|---|---|---|---|
| 51 | duel_cut_light | 16000 | 0.23 s | a noise band sweeping 600 Hz -> 4.6 kHz (peak 40 ms) -> 1.5 kHz, a 2.65 kHz blade whistle with a Doppler drop, an air-tear crack |
| 52 | duel_cut_heavy | 16000 | 0.30 s | a "whoomp" band 220 Hz -> 1.1 kHz under an edge band, a 1.9 kHz whistle, a 130 Hz push at 70 ms |
| 53 | duel_spin | 11025 | 0.42 s | two whooshes 150 ms apart (the second louder), a 22 Hz swirl |
| 54 | duel_clash | 16000 | 0.50 s | a sub-ms click, a 30 ms grind, a hilt knock; 11 inharmonic steel partials 0.93-5.1 kHz as detuned pairs (beating 8-25 Hz, high ones dying faster); 6-7.5 kHz sparks |
| 55 | duel_parry | 16000 | 0.30 s | click, a 60 ms blade-on-blade slide (2.6 -> 4.4 kHz, stick-slip), a short high ring (2.4-6.7 kHz) |
| 56 | duel_flesh | 16000 | 0.28 s | a wet slice (6.2 -> 2 kHz in 40 ms) over the punch's meat and flesh modes, a squelch (formant 450 -> 1200 -> 650 Hz, bubbles) |
| 57 | duel_flesh_heavy | 16000 | 0.40 s | a deeper slice, a 170 -> 75 Hz thump, a body knock, 26 bone-crunch crackles, a long two-sweep squelch |
| 58 | duel_gore | 11025 | 0.40 s | a spray, ~90 droplets (2-8 ms grains through 300-2500 Hz formants, bubbles), then drops landing |
| 59 | duel_fall | 11025 | 0.45 s | a 140 -> 76 Hz thud, slap and cloth, a bounce at 120 ms, the sabre's clatter at 180 / 225 ms |
| 60 | duel_scrape | 11025 | 0.30 s loop | built periodic: noise through six metal resonances, a 33 Hz stick-slip judder |
| 61 | duel_ring | 16000 | 0.50 s | a rising scrape (40 ms) into a "shiiing": 7 partials 2.1-6 kHz beating slowly |
| 62-67 | cut_light_b, cut_heavy_b, clash_b, flesh_b, flesh_heavy_b, gore_b | | | the variants: own seeds, other partials / formants / timings |
| 68 | duel_crack | 16000 | 0.60 s | a snap, ~250 tiny clicks spreading over 150 ms with glassy tile pings, a hollow 140 -> 80 Hz boom with cavity modes, debris ticks |

18 samples, ~54 KB of ADPCM (the ROM had room since master moved BLOB_ROM to 0xA80000). Previews:
`synth_duel.py` writes `out/look/partysfx/samples/*.wav`, `_combo.wav` (a fight with random pitch), `_variants.wav`.

**The heap.** 26_e64 grew by 18 instruments: persistentBankMem +0xC00 in all 8 presets (0x9500 -> 0xA100,
0x9600 -> 0xA200, 0x8A80 -> 0x9680), AUDIO_HEAP_SIZE +0xC00.

**The 1 MB main segment.** The extra code put the main segment 0x820 bytes over 1 MB (base/build.sh refuses: IPL3
copies only that much). `e64_sound.o` moved to the engine segment beside the weapons (`sm64.ld.patch`: excluded from
the main segment's lists, added to the engine's). The engine segment is loaded at boot before the game loop, so the
audio tick may call it from the first frame; the main segment now ends at 0xFB7B0 (~18 KB free).

**Over the music.** Three things keep the strikes on top of a dense battle track:
- *Ducking.* `gE64MusicDuck` (e64_sound.c) multiplies the sound player's (seq player 0's) channel volume in the
  decomp's `sequence_channel_process_sound` (`src__audio__effects.c.patch`, US path, after the mute scale). An impact
  heard from Mario (`place()` > 0.5) pulls it down to `sDuckTo[ev]` % (clash 0.5, kill 0.35, flesh 0.35, crack 0.4, parry 0.5,
  hurt 0.6, the big swings 0.75, the cuts and sabres not at all -- they are constant and the music would pump), holds
  4 frames, and lets go at +0.04 a frame (~0.4 s). Reset with the pool (mode change, area change).
- *Never over 1.* A channel's volume over 1.0 does NOT get louder in US SM64: `note_set_vel_pan_reverb` (US: in
  synthesis.c, not playback.c -- the clamp at 32767 in playback.c is the EU/SH path) keeps
  `(u16)(s32)(velocity * panVolume) & ~0x80FF` with no clamp, and a full note (velocity 127, channel volume 1) is
  ~31.6k before the pan volume (0.707 centred, up to ~1 at a side). So a channel volume over ~1.05 wraps past bit 15
  and the note comes out at a fraction or nothing: tuning the clash to 1.5 made one clash in the duel silent and the
  others random. pool_level caps at 1.0, the event table stays at or under 100. Loudness over the music comes from the
  ducking and the samples, not from gain. (`gE64Sound.logLevel[]`: each start's note target volume 3 frames on,
  (L + R) / 256: ~170 for a centred full-volume note; party_sfx.py fails on a start that reads under 3.)
- *No stacking.* A landed cut was flesh + gore + a pain cry in the same frame, and a kill two of those plus a fall:
  summed they clipped (178 clipped samples in a 160 s duel). Now the gore follows 2 frames after the impact, the cry
  3-4, a partner's scream 10 (`e64_sound_duel_after` / `e64_sound_cry_after`, a 12-entry queue ticked in temple
  mode), and the same event twice in one frame (two guests cut at once) plays the second at half volume. A kill
  silences the flesh its own cut started in the same frame (the kill sample has its slice).
- *The limiter (Dec 2026, partysfx2).* The N64 mixer saturates, and SM64's sounds are mastered hot: one full-volume
  note of a full-scale sample peaks at ~0.9 of full scale alone (calibrated on the recorded duel: output peak ~ volume
  x sample peak x 0.88 centred). Each pool sound's peak per game frame is generated with the samples
  (`synth_sounds.py frame_peaks` -> `e64_duel.h` `sEnv` / `sEnvAt`: the duel's 18 and the jet's splat, then the 24
  townspeople's cries from `E64_ENV_PEOPLE`, generated, so a sound appended after the duel's does not shift them).
  `gE64Sound.limited` sits at 0x20C (after the jet's impact and the map's pedestrian counters).
  A start (`pool_play` -> `lim_room`) adds up, per side and for every frame it will play, what the other voices will
  peak at then (their envelope at their own age x pitch, their volume after the distance, the pan volume), the music
  (`LIM_MUSIC` x the duck) and SM64's own sounds of the moment (`e64_sound_reserve(amp, frames)`, called beside the
  party's play_sound calls: Mario hurt, the laugh, the pull's grunts, the finale's pounds and bursts), and gets at
  most the room left under `LIM_TOP`. When that is short of what it wants, the voices of lower priority give way
  first (to half), then it takes what is left (`gE64Sound.limited` counts those). A sum of peaks overstates (peaks
  rarely meet): the first try with the music at its 90th percentile peak (0.62), a reserve for Mario's voice on every
  cut and a top of 0.93 crushed nearly every sound to nothing (271 of 278 starts limited, median volumes ~0). Tuned
  on the recording instead: `LIM_TOP` 1.30, `LIM_MUSIC` 0.5, reserves 0.15-0.6 (0.9 before the host's felling blow:
  the finale's BIG_POUND lands on it), none for Mario's voice on a cut. On the merged fight (master e6b35b0, the
  easier duel with partyhard's parry-block at 0.4, 117.8 s) 123 of 237 starts come out trimmed, the impacts a
  median +14 dB over the music under them (test_temple_sfx's compare; +9.4 over the whole bed), 0 clipped
  samples in the mix, the solo and the intro run (was ~400-500), the mix's peak 0.92. With `LIM_MUSIC` 0.35 the
  new fight still clipped 3 samples at a dash's pile-up (cry, fall, cut and parry on the music's hit): the music
  term was too optimistic once the parry-blocks came in; with `LIM_TOP` 1.45 one sample got through at a kill's tail
  + a cry + the music (one run of three), with 1.38 four on tqa-ward's fight (master 0c0a341, 107.5 s: a lunge + a
  flesh on the music's big hit, ~0.7 raw there, over the 0.45 the term assumed).
  **Final (partysfx2 on master 912cfe9, the 107.5 s fight):** 122 of 198 starts trimmed, 0 clipped samples in the mix
  (peak 0.91), the solo (0.86) and the intro (0.79); the impacts +9.2 dB over the whole bed, a median +12.8 over the
  music under them. The run-to-run spread is ~0.05 of full scale at the hot spots: keep the mix's peak near 0.9, not
  0.97, or the next fight change clips.
- *The music's term looks ahead.* `lim_sum` charges the music d frames on at the duck as it will be then (+0.04 a
  frame after its hold, up to the rest level), not the duck of the moment: a sound started in a kill's duck outlives
  it. The music duck is `sMusDuck` (1 = full music); master's jet code has its own `sDuck` (1 = the engine loops
  fully ducked) in the same file. The merge first left both as one `static f32 sDuck` (a tentative definition plus
  one with an initializer is one variable in C, no error), so a pool reset ducked the jet's engine: check a merge of
  e64_sound.c for that.
- *The party's music a little lower.* In the party area the duck rests at `LIM_MUSIC_TOP` 0.55 (-5.2 dB) instead of 1:
  the fight's music peaks to full scale on its own hits, and with the victory fanfare and SM64's pounds on it the
  mix clipped where none of our sounds played (0.7 still left 6 samples at a crack in the finale, 111 s). The kill
  and the flesh duck it to 0.35 (were 0.5 / 0.55), the parry to 0.5 (was 0.6).
- *SM64's own sounds trimmed in the temple.* `gE64SfxTrim` (the effects.c patch: the SFX player's channels whose bank
  is not our 11) is 0.68 in the party area (temple mode, area 2), 1 elsewhere (the pit's Moloch mix untouched). With nothing of ours playing, SM64's sounds alone reached full
  scale in the duel (the pull's grunt on the music's hit, the floor's WALL_EXPLOSION + BREAK_BOX + the ground pound); at 0.78 Mario's
  knockback landing after a sabre's hit (tqa-ward's damage as written) still reached full scale alone in the solo run.
- *The host's slam* is ours now (FALL at full strength + a light CRACK through the pool), not SM64's THWOMP +
  BIG_POUND, which on top of the laugh and the music clipped.
- *The watchdog.* `pool_watch` looks 3 frames after each one-shot's start: its channel's layer 0 must be enabled and
  hold a note whose parentLayer is that layer; if not, the voice starts again once. `gE64Sound.retries` / `retryWhy`
  (1 no layer, 2 layer off, 4 no note, 8 the note another's, 16 the go unread) say how often and why; party_sfx.py
  fails over 1 % restarts. (It was written for the silent clash, which turned out to be the wrap above: retries 0 in
  every run so far -- the starts themselves are reliable.)
- *The solo run's mute* goes through `gE64MusicDuck = 0`, not `fadeVolume = 0`: since the club's music plays from
  the area's start and stops on the host's line, a fade is in progress on the level player and the audio thread
  rewrites its fadeVolume every tick (the "solo" recording had the music in it).

**The draw and the clipping in the test (partysfx2).** The duel's two runs skip the party's intro (gE64Temple.test bit
14: the blade waits), because playing it shifts the fight's randomness and the autopilot's duel against the host
then stalled. A third run (`party_sfx.py --intro`, OUT/intro/intro_audio.wav) plays the intro alone: seven sabres
drawn, seven DRAW sounds, each heard (over -40 dBFS, the ripple's first +6 dB out of the silence). Every run fails on
any clipping: either side at >= 0.995 of full scale from the party's entry to the end (the clip bursts are printed
with the sounds that started just before them).

**Latency.** The game logs a sound in the frame it starts it; the onset in the dumpaudio recording comes a median
108 ms after that frame's end (the audio thread's buffering plus the dump's). Measure an event in the window
30-300 ms after its frame, never around the frame itself -- the first loudness check looked at the 150 ms around the
frame and saw mostly the music before the strike.

**The test** (`tests/base/test_temple_sfx.py`, in the full tier): `tests/n64/emu/party_sfx.py` plays the duel on the LSJ map ROM with real
audio (E64_FAST popped -- the headless suite otherwise never mixes sound), twice side by side: with the music, and
with `gE64Sound.testSolo` bit 0 muting it. Mario pulls the blade, fights with every cut (combo, running lunge, air
spin, Z+B dash) at the nearest guest until all seven are down, walks to the panel and ground pounds it. Checks: every
counted fight event (gTParty's blocks / clashes / strikes / kills / hits on Mario) got its sound in
`gE64Sound.evCount`, each event played its own samples and the variants alternate, a transient in the solo recording
at each logged sound, the impacts' loudest 30 ms over the music bed, and (the compare) each strike's effect (solo)
against the music under it (mix power minus solo power at the same offset from the event). The two runs are
deterministic: the same events in the same frames. `heal()` in the script must write only Mario's health -- writing
actionState / actionTimer each frame (as an earlier version did) froze every katana cut at its windup: no kill in
2500 steps. Outputs: OUT/duel_audio.wav (pull to the fall), events.txt (time, event, sample, volume, peak dB).

## Logging what the game asks to play (2026-12-09, temple QA)

- **The request ring.** Every `play_sound` lands in `sSoundRequests` (256 x `struct Sound { s32 soundBits; f32
  *pos; }`, 8 bytes) with the write index `sSoundRequestCount` (u8). Reading the ring each frame from the harness
  gives every sound requested, with its frame, without mixing audio: `tests/base/tqa_play.py` names them from
  `sounds.h` (terrain sounds come as the id + the floor's terrain type: match on the id).
- **The ring resets on an area / level change** (`sound_reset`): the index jumps, and a naive reader logs ~120 stale
  entries (they looked like TERRAIN_JUMP). Resync when the gap is > 96.
- **The suite never mixes audio** (`E64_FAST` skips the audio lists). The ring still fills, so "was it requested"
  is testable headless; "is it audible" needs a recorded run (`tqa_play.py --record`, `temple_music.py --record`)
  through the dumpaudio plugin.
- **Cues added in the lodge / ward:** the foes' windup (agent ACTION_THROW, guard ACTION_SPIN -- not GENERAL_SHORT_STAR, whose LOWER_BACKGROUND_MUSIC flag ducks the music each time; the tell is
  heard, not only seen, for foes behind him), the shaft fall's MARIO_WAAAOOOW, the altar's wrong-way QUIET_POUND1,
  the lid dropping (QUIET_POUND1). All vanilla bank sounds: 0 bytes of ROM.
- **Music check from the seq player:** seq player 0's seq id (+5) every 10 frames plus a loudness from the gNotes'
  ADSR; "dead silence" = > 90 in-play frames (no death, no fade) with no voice sounding.
