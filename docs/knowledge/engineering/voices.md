# Voices: Dario's, Trump's and Elon's own voice lines

Mario keeps his own voice: the ROM's samples. The three other characters (docs/CHARACTERS.md) each have their own
voice bank. Every one of Mario's voice slots has a short line in the character's voice: a grunt on the jumps,
"Tremendous!" on the triple jump, "Yeah... okay!" as Elon's here-we-go. The bank loads on demand when the character
is picked.

Code:
- `base/src/earth64/e64_voice.c` / `.h`: the loader (audio thread), the remap (game thread), and the test hook.
- `base/src/earth64/e64_voicemap.h` (generated): vanilla voice id -> slot, and character -> bank.
- `base/src/earth64/e64_chars.c` `e64_char_filter_sound`: Mario-only lines are dropped, the rest are remapped.
- Decomp patches:
  - `src__audio__seqplayer.c`: `chan_setbank 100`, get_instrument, and the tick;
  - `src__audio__external.c`: the filter in play_sound / stop_sound, and `sNumSoundsPerBank[2]` = 0x70;
  - `src__audio__data.c/.h`: the heap;
  - `sound__sequences__00_sound_player.s`: `#include "e64_voices.inc"`.
- Generated assets:
  - `base/sound/sound_banks/2[789]_e64_voice_*.json`
  - `base/sound/samples/sfx_e64_voices/*.aiff`
  - `base/sound/sequences/e64_voices.inc`
- Tools: `base/tools/voices/`.
  - `lines.json`: the voices and the lines.
  - the takes were made offline (the TTS and scoring scripts are not in the repository; see "Making them again").
  - `picks.json` + `takes/`: the chosen takes.
  - `make_voices.py`: DSP, AIFFs, banks, the inc and the map.

Tests:
- `tests/base/test_voices.py` (run_all): every slot plays the character's own sample, none silent, the heap
  persistent, effects after music changes.
- `tests/base/voice_demo.py`: records WAVs of every character in the game into `out/look/voices/`.

## The rule: impressions by design, never clones

**No real person's recording enters any tool.** Not as training data, not as a cloning reference, not as material to
process. The voices are caricatures made by design:

1. **A voice designed from text.** Qwen3-TTS-12Hz-1.7B-VoiceDesign (Apache-2.0) gets a
   description of vocal traits *without a name*: age, accent, pitch, timbre, pace, attitude (`lines.json`
   voices[c].design). It speaks an anchor paragraph; 8 seeds each, and the best take by ear-proxies (UTMOS,
   pitch, consistency) is the character's anchor (`anchorPick`).
2. **The anchor moved into the character's register** with Praat PSOLA (pitch median, range,
   formants). This is our own synthetic audio, processed.
3. **Every line spoken in that designed voice.** Chatterbox / Chatterbox-Turbo (MIT) conditioned on the reference
   from step 2. That is a synthetic voice, never a recording. Qwen's VoiceDesign alone draws a new voice on every
   call; one designed reference keeps the voice the same from line to line. Turbo adds paralinguistic tags
   ([laugh], [groan], [cough], [sigh]) for the non-word lines.
4. **The caricature in DSP** (`make_voices.py`): pitch normalised to the character's speaking pitch, with a lift per
   slot (shouts higher, sad lines lower). Range, formants, the rasp (a sub-harmonic at f0/2 plus crackly throat
   noise), breath noise, the nasal EQ (a 1.25 kHz ring and a 600 Hz notch), presence/warmth, level, trim, fade.
5. **The snores** are synthesised outright (noise through a fluttering soft palate and formant filters), one set
   shared by all three.

Seeds are fixed everywhere:
- the voice design: `voices[c].seed + 100 * slot + k`, anchors `+ 7000 + k`;
- Chatterbox: `+ 50` for Turbo;
- DSP noise: `1000 * (char + 1) + slot`.

The takes picked are kept (FLAC) in `base/tools/voices/takes/`, so `make_voices.py` rebuilds the shipped AIFFs without
the GPU. Regenerating the takes on the same GPU gives the same audio for the same model versions and seeds. CUDA
kernels are not bit-exact across GPUs, so the takes, not the TTS run, are the source of truth.

## Research: what makes each voice recognisable

Research means reading descriptions and analyses (vocal coaches, impressionists' interviews, linguistics papers). It
never means feeding their audio into anything.

**Trump**
- Pitch: an average male pitch. It falls hard at phrase ends and swoops up on the stressed word.
- Timbre: pinched and nasal, spoken "through pursed lips", with a throaty rasp. SNL's James Austin Johnson describes
  his impression as "boosting distortion in my throat" and closing off nasal passages.
- Accent: Queens / New York City, with stretched vowels.
- Pacing: short tone units, then pauses; heavy emphatic stress.
- Signature: superlatives ("tremendous", "huge", "beautiful"), "Wrong!", "Sad!", repetition, "folks", "believe me".
- In DSP: speaking pitch ~130 Hz with a wide range, rasp, strong nasal, slightly lower formants (an older, bigger
  frame).
- Lines: Hah! / Huge! / Whoo! jumps, "Bigly!", "Tremendous!" on the triple jump, "So much winning!",
  "Tremendous, folks!" for here-we-go, "Wrong!", "Sad! Very sad." dying, "Game over. Sad!", "Low energy." tired.

**Elon**
- Pitch: mid, flat and deadpan.
- Timbre: soft, slightly breathy and nasal.
- Pacing: fast but halting, with stammers and "uh" pauses; the awkward giggle ("heh heh").
- Accent: a faint South African one over North American speech.
- Signature: understatement, then sudden excitement ("epic", "awesome"), "Let's go", Mars.
- In DSP: speaking pitch ~130 Hz with a narrow range (deadpan), breath, light nasal, a little rasp.
- Lines: "Hup." / "Yep!" jumps, "Let's go!", "To Mars!" on the triple jump, "Yeah... okay!" here-we-go,
  "Heh heh heh." laugh, "Not ideal." doh, "Game over. Reboot.", "Need... sleep." tired.

**Dario** (an original character, Earth 64's chubby, friendly researcher caricature of the Dario 3D project)
- The voice comes from the character: a warm, bright tenor; nerdy, quick and earnest, a little breathless with
  enthusiasm, kind.
- In DSP: speaking pitch ~160 Hz, a lively range, slightly raised formants (a younger, rounder voice), presence.
- Lines: "Hup!" / "Hop!" jumps, "Exponential!" on the triple jump, "Scaling!", "Fascinating!", "Let's do this!"
  here-we-go, "Oh dear.", "Oops!", "So sleepy...".

## The engine side

**Slots and ids.** Mario's voice lines are sound bank 2 (SOUND_BANK_VOICE) ids 0x00..0x37. The sound player's
`.channel2_table` dispatches on the id, and the loop reads it as an s8, so ids must stay < 0x80. Our 36 slots are
ids 0x40..0x63 (E64_VOICE_FIRST_SOUND + slot). Several vanilla ids share a slot: the three yahoo variants,
pant / pant-cold, the four coughs.
- `e64_char_filter_sound` (game thread, in play_sound / stop_sound) remaps a vanilla id to the character's slot.
- process_sound_request rejects ids >= `sNumSoundsPerBank[bank]`, so bank 2's count went from 0x40 to 0x70.
- The Mario-only lines are dropped: "It's-a me" (the coin plays plain), okey-dokey, hello, press start.

**One table, three banks.** Each slot's script is `chan_setbank 100; chan_setinstr <slot>; layer_note1 39, len,
120`.
- 100 is a marker (E64_VOICE_BANK_MARK): the patched chan_setbank puts in the bank id of whoever plays (0x27 Dario,
  0x28 Trump, 0x29 Elon).
- The three banks have the same instrument layout, one instrument per slot, all from one sample bank directory
  (`sfx_e64_voices`). Note 39 plays at pitch 1. Each instrument's tuning = rate / 32000.
- The punches also play Mario's whoosh from bank 0 on layer 1, as his own punches do.

**Loaded on demand, outside the audio heap.** The banks are not in seq 0's bank list. Nothing preloads them, and they
never touch the audio heap's pools (and so never the persistent-pool trap of sound.md).
- `e64_voice_audio_tick` (audio thread, first thing in process_sequences) DMAs the wanted bank into
  `sE64VoiceBuf` (8 KB BSS, the instruments and their sound structs; the samples stay in ROM and stream like every
  sample) when the character changes.
- It runs patch_audio_bank and fills gCtlEntries[bank].
- It keeps re-asserting `gBankLoadStatus[bank] = COMPLETE`, because an audio reset (every music change) clears
  every status, and synthesis skips notes whose bank is not complete.
- The US get_instrument refuses instruments outside the bank pools; the patch also accepts those in our buffer
  (`e64_voice_owns`).

**RAM:** 8 KB buffer plus +0x400 persistent seq pool (see below). **ROM:** the samples (see Costs).

## Traps found on the way

- **The persistent seq pool was nearly full.** Seq 0 had only 192 bytes of headroom in persistentSeqMem. The 36 new
  scripts (+~1 KB) pushed seq 0 (14352 bytes) into the TEMPORARY pool: silent effects after the next music change.
  Fixed with persistentSeqMem +0x400 in all 8 Earth 64 presets, and AUDIO_HEAP_SIZE +0x400. Every new line of
  sound-player script must be checked against this (test_sound / test_voices check the pools).
- **SOUND_STATUS_WAITING.** A sound request needs bit 0 set (SOUND_ARG_LOAD adds it). A hand-made 0x24xxFF80 is
  queued and never plays. Use `...FF81`.
- **sNumSoundsPerBank** silently rejects ids past the bank's count. Raising it is required for ids >= 0x40.
- **cpp includes are not make dependencies.** `00_sound_player.s` includes `e64_voices.inc`, so build.sh touches the .s
  when the inc changed.
- **Hardlinked out/ trees.** A second checkout's `out/base` made with `cp -al` from the main one shares inodes: editing a
  decomp file in place edits the main tree too, and the main build reverts it. Copy with `cp -a` before working in a
  second checkout's decomp tree.
- **The test must not count snores as leaks.** Mario falls asleep in a long test, and his real yawn / snore notes
  play. To check that a line is dropped, look at the sound bank's request list (sSoundBanks[2]), not at the notes.
- **VoiceDesign per line drifts.** Each call draws a new voice and pitches exclamations high. Hence the
  design -> anchor -> reference -> chatterbox chain, and a pitch normalisation in DSP.

- **`pgrep -f` over ssh matches itself.** A watch loop `ssh HOST 'pgrep -f job.py'` always finds the
  ssh command line that contains the pattern, so the loop never sees the job end. Watch for an output file or a
  log line instead, or use the `[j]ob.py` trick.
- **Run the tests with `PY=python3`** when the system python lacks PIL. The harness imports
  it, and every test then "crashes" at import.

## Costs (2026-12-08)

| what | cost |
|---|---|
| ROM | ~565 KB ADPCM. 33 lines x 3 characters + 3 shared snores, 99+3 AIFFs. Grunts (slot max <= 0.6 s) and snores are at 11025 Hz, word lines at 13000 Hz: at 16 kHz the set would be ~735 KB, which does not fit. After the build `__romPos` = 0x8F35A0, so 51.7 KB were left below BLOB_ROM (0x900000); the people merge then overflowed it and BLOB_ROM moved to 0xA00000 (8 Dec 2026, continuous-world.md "Base ROM space"). |
| RAM | `sE64VoiceBuf` 8 KB BSS (one character's bank: 36 instruments + sound structs; the samples stream from ROM), +0x400 persistent seq pool / AUDIO_HEAP_SIZE |
| CPU | one DMA when the character changes; a status write per audio frame |
| Repo | `base/tools/voices/takes/` 2.6 MB FLAC (the picked takes), AIFFs 2.1 MB |

## Making them again

The generation, scoring and picking scripts ran offline and are not in the repository; the picked takes are,
so steps 1-4 only matter for new lines.

1. Design the voices with Qwen3-TTS VoiceDesign (GPU, about 5 GB free VRAM): 8 anchor takes per voice. Pick each
   voice's anchor by ear and by score and set `anchorPick` / `ref`.
2. Move the designed reference into the character's register (Praat PSOLA).
3. Speak every line with Chatterbox (3 takes) and Chatterbox-Turbo (2 takes). That is
   495 takes, ~25 min on an RTX 2060S. Scoring them takes ~15 min of CPU.
4. Pick the takes. The score is voice consistency + UTMOS + Whisper's words vs the
   line (fuzzy) - over-length. `"fixed": true` entries in picks.json are hand picks, kept as they are. TTS is weak at
   pure grunts (Whisper hears babble), so those were picked by hand.
5. `make_voices.py --preview out/look/voices/samples`. Then `base/build.sh`, test_voices, and voice_demo.py for
   the ear.

Level: the lines are at -12 dB RMS with a soft limit above 0.7. At -17 dB they played ~6 dB under Mario's own voice
in the game.

## The townspeople (Dec 2026)

The people Mario punches cry out, and the crowd screams as it runs (life.md "The punch", sound.md "The punch").
Four voices: two men, two women. Each has six cries: ow, ugh, agh (pain), down (a long cry when knocked down or
killed), scream, help. That makes 24 one-shot samples in bank 26_e64, instruments 27-50.

**The rule is the same as above**: the voices are designed from text descriptions of vocal traits, with no names
and no reference audio. Nothing is recorded or cloned.

Files (`base/tools/voices/`):
- `people/people.json`: the designs and the six slots (what is said, how, the longest it may be).
- `people/picks.json`: the chosen take per voice and cry. `"fixed": true` marks a hand pick, with its reason.
- `people/takes/<voice>/*.flac`: the picked takes, 796 KB.
- `people/ship/*.wav`: the processed cries, 16 kHz mono. synth_sounds.py reads these into the bank and writes
  `e64_people.h` (each cry's length in frames).
- `make_people.py`: the pick and the DSP.

The designs (Qwen3-TTS VoiceDesign, one seed each):

| voice | seed | description |
|---|---|---|
| man_a | 5101 | A man in his late twenties speaking American English: an ordinary, medium-pitched male voice, a little husky, natural and unpolished, a regular guy on the street. |
| man_b | 5202 | A heavyset man in his fifties speaking American English: a deep, rough, chesty male voice with a gravelly edge, a regular passer-by. |
| woman_a | 5303 | A young woman in her twenties speaking American English: a clear, bright, medium-high female voice, natural and unpolished, a regular passer-by. |
| woman_b | 5404 | A woman in her forties speaking American English: a warm, slightly low, full female voice with a little rasp, a regular passer-by. |

Each slot's delivery ("how") describes the situation, never a person. For example, ow is "Someone just punched
them in the face without warning. They cry out once in sudden, sharp pain: one short, loud, involuntary yelp,
nothing else."

**Making them.**
1. Qwen3-TTS VoiceDesign from `people.json`, no reference audio: 6 takes per
   voice and cry, 144 in all.
2. Score the takes (CPU). It is slow: tens of minutes for the 144 takes.
3. `make_people.py --pick SCORES OUT`, then hand-fix the bad picks, then `make_people.py` again (no GPU,
   same output every time) and `synth_sounds.py`.

**What the scores miss.**
- UTMOS is ~1.3-2.2 for every cry, so it does not separate good takes from bad ones. It is made for speech.
- Whisper writes "AHHHH..." for any long cry.
- pyin in the scoring stops at fmax 500 Hz, so a woman's 850 Hz scream reads as 425. Check the harmonics: there
  was no energy at 425.
- The automatic pick chose five takes that were plainly wrong, so they were picked by hand:
  - a short "Ugh!" as man_a's knock-down cry;
  - "Ahh, D'Mara!" as a scream (babble);
  - a 0.37 s "HUH!" as a scream;
  - "Whoa!" as a knock-down cry;
  - "Ha ha!", a laugh, as a scream.
- Always read the picks' transcripts and lengths before shipping.

**Pitch.** VoiceDesign pitches exclamations far above the voice's register. The men's "Ow!" came out at 300-450 Hz,
and a man's scream at 450.
- make_people moves the median 65 % of the way to `REGISTER x LIFT` with Praat PSOLA, when they differ by more
  than 12 %. REGISTER is man_a 125, man_b 105, woman_a 215, woman_b 190 Hz. LIFT is ow 2.3, ugh 1.8, agh 2.2,
  down 2.4, scream 3.0, help 2.4.
- Going only part of the way keeps the take's own contour.
- The results, as medians: man_a 235-400 Hz, man_b 210-340 Hz (the deeper man), woman_a 410-630 Hz, woman_b
  380-655 Hz. The screams are the highest in each voice.

**The rest of the DSP**, per cry:
- trim, cutting the take at its first gap longer than 0.22 s (the TTS babbles a second word);
- bring it within the slot's max (PSOLA speed-up to 0.8x, then a faded cut);
- EQ: +3 dB at 3 kHz (presence on a street) and -2 dB at 250 Hz;
- 16 kHz, RMS levelled: -13 dB, the knock-down cry -10.5, the screams -12;
- a soft limit above 0.7.

**Costs.**
- ROM: 17.2 s of cries, ~151 KB ADPCM (the punches add ~11 KB).
- RAM: nothing new. The samples stream; the bank's structs fit the persistent pool after +0x800 (sound.md).
