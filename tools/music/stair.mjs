// "The Descent": the temple's long dark stair (seq 0x27, SEQ_E64_STAIR), which goes on into Moloch's pit until the
// idol wakes. Dark ambient in C (Phrygian: the Db above it is the dread): a low drone, water dripping, a heartbeat,
// distant gongs a tritone apart, and over each pass of the loop it gets heavier -- Bowser's lahna pad, a falling
// alto-flute figure, the monk choir creeping C - Db - C - B, low strings and toms, then orchestra hits on Db and the
// heart racing -- before it thins back to the drone. Banks: Bowser's (12) and the haunted house's (10). Original.
//
//   node tools/music/stair.mjs [OUT.m64]      (default base/sound/sequences/27_e64_stair.m64)
//
// Form (60 bpm, a bar 4 s): intro 4 (once) | 16 bars getting heavier, the last one thinning -> back.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/27_e64_stair.m64');

// sequences.json: "27_e64_stair": ["12", "10"] -> bank 0 Bowser's, bank 1 the haunted house's
const BOWSER = 0, SPOOKY = 1;
const s = new Song({ name: 'The Descent', tempo: 60, volume: 80 });
const T = {
  drone: s.track('Drone', { bank: BOWSER, program: 1, shift: 12, volume: 58, pan: 64, reverb: 70, env: { points: [[300, 30000], [6000, 26000]], release: 6 } }),
  drone2: s.track('Drone fifth', { bank: BOWSER, program: 2, shift: 12, volume: 52, pan: 40, reverb: 80, env: { points: [[400, 28000], [6000, 24000]], release: 5 } }),
  pad: s.track('Lahna', { bank: BOWSER, program: 0, shift: 12, volume: 66, pan: 92, reverb: 90, env: { points: [[300, 30000], [3000, 24000]], release: 6 } }),
  flute: s.track('Alto flute', { bank: BOWSER, program: 4, shift: 0, volume: 76, pan: 30, reverb: 100, vib: [5, 14] }),
  strings: s.track('Low strings', { bank: BOWSER, program: 6, shift: 0, volume: 76, pan: 52, reverb: 70, env: { points: [[200, 30000], [4000, 26000]], release: 8 } }),
  hit: s.track('Orchestra hit', { bank: BOWSER, program: 3, shift: 12, volume: 74, pan: 64, reverb: 90 }),
  drip: s.track('Drips', { kind: 'raw', bank: BOWSER, program: 8, volume: 54, pan: 100, reverb: 110 }),
  monks: s.track('Monk choir', { bank: SPOOKY, program: 0, shift: 12, volume: 84, pan: 28, reverb: 90, env: { points: [[250, 30000], [3000, 24000]], release: 6 } }),
  gong: s.track('Gong', { bank: SPOOKY, program: 5, shift: -12, volume: 60, pan: 84, reverb: 110 }),
  heart: s.track('Heartbeat', { kind: 'drums', bank: SPOOKY, volume: 104, pan: 64, reverb: 30 }),
};
const K = { LUB: 0, DUB: 2, TOM: 20 };
const RIM = 17;
const at = (bar, step = 0) => bar * BAR + step;

// the heart: lub-dub every beat (rate 1), every other beat (2), or racing in eighths (0.5)
function heart(bar, rate, v = 90) {
  for (let i = 0; i < 16; i += rate * 4) {
    s.put(T.heart, at(bar, i), 1, K.LUB, v);
    s.put(T.heart, at(bar, i + 1), 1, K.DUB, v - 22);
  }
}
// the drips: a fixed scatter of rimshots, high up, far away (deterministic)
const DRIP = [[0, 3, 70], [0, 11, 50], [1, 6, 64], [2, 1, 54], [2, 9, 72], [3, 13, 58]];
function drips(bar0, bars, v = 0) {
  for (let k = 0; k < bars; k++) for (const [b, i, vv] of DRIP) if (b === k % 4) s.put(T.drip, at(bar0 + k, i), 1, RIM + ((k + i) % 2), vv + v);
}

// ---- intro (once): the drone rises out of nothing, a gong, the drips
s.put(T.drone, at(0), 64, N('C2'), 80);
s.put(T.gong, at(1), 16, N('C4'), 90);
drips(0, 4, -10);
heart(3, 2, 70);
const LOOP_BAR = 4;
let bar = LOOP_BAR;

// ---- 1-4: drone and fifth, drips, the heart every other beat, the gongs
s.put(T.drone, at(bar), 64, N('C2'), 96);
s.put(T.drone2, at(bar), 64, N('G2'), 76);
drips(bar, 4);
for (let k = 0; k < 4; k++) heart(bar + k, 2, 78 + k * 3);
s.put(T.gong, at(bar), 16, N('C4'), 96); s.put(T.gong, at(bar + 2), 16, N('F#3'), 80);
bar += 4;

// ---- 5-8: the lahna, the flute's falling figure, the heart every beat
s.put(T.drone, at(bar), 64, N('C2'), 100);
s.put(T.drone2, at(bar), 32, N('G2'), 80); s.put(T.drone2, at(bar + 2), 32, N('Ab2'), 84);
s.mel(T.pad, at(bar), 'Eb4+G4:32 Db4+Ab4:32', { v: 84 });
s.mel(T.flute, at(bar), '_:4 G4:6 Eb4:2 D4:4 Db4:12 C4:4 _:16 G4:4 F#4:4 F4:4 Eb4:4 Db4:12 _:4', { v: 92 });
drips(bar, 4, -6);
for (let k = 0; k < 4; k++) heart(bar + k, 1, 82 + k * 2);
s.put(T.gong, at(bar), 16, N('C4'), 90); s.put(T.gong, at(bar + 2), 16, N('F#3'), 86);
bar += 4;

// ---- 9-12: the monk choir creeps C - Db - C - B, low strings, toms under the heart
s.put(T.drone, at(bar), 64, N('C2'), 106);
s.put(T.drone2, at(bar), 64, N('G2'), 84);
s.mel(T.monks, at(bar), 'C3+G3:16 Db3+Ab3:16 C3+G3:16 B2+F3:16', { v: 96 });
s.mel(T.strings, at(bar), 'C3+Db3:32 C3+Gb3:32', { v: 86 });
s.mel(T.pad, at(bar), 'Eb4:32 D4:32', { v: 80 });
for (let k = 0; k < 4; k++) {
  heart(bar + k, 1, 90);
  s.put(T.heart, at(bar + k, 8), 2, K.TOM, 76 + k * 4);
}
s.put(T.gong, at(bar), 16, N('C4'), 100);
s.put(T.hit, at(bar + 3), 6, N('B2'), 70);
drips(bar, 4, -14);
bar += 4;

// ---- 13-16: the heaviest: hits on Db, the choir up to Db - Eb, the heart racing; the last bar thins away
s.put(T.drone, at(bar), 48, N('C2'), 112);
s.put(T.drone2, at(bar), 48, N('Db3'), 84);
s.mel(T.monks, at(bar), 'Db3+Ab3:16 Eb3+Bb3:16 Db3+G3:16', { v: 104 });
s.mel(T.strings, at(bar), 'C3+Db3+G3:48', { v: 96 });
s.mel(T.flute, at(bar), 'Db5:8 C5:8 B4:8 Bb4:8 Ab4:8 G4:8', { v: 84 });
for (let k = 0; k < 3; k++) {
  heart(bar + k, k < 1 ? 1 : 0.5, 96 + k * 4);
  s.put(T.heart, at(bar + k, 0), 2, K.TOM, 96);
  s.put(T.heart, at(bar + k, 8), 2, K.TOM + 1, 90);
}
s.put(T.hit, at(bar), 8, N('Db3'), 90); s.put(T.hit, at(bar + 2), 8, N('Db3'), 96);   // (headroom: were 100 / 108)
s.put(T.gong, at(bar), 16, N('F#3'), 96); s.put(T.gong, at(bar + 2), 16, N('C4'), 94);
// (the thinning bar: only the drone and the heart slowing)
s.put(T.drone, at(bar + 3), 16, N('C2'), 90);
s.put(T.heart, at(bar + 3, 0), 1, K.LUB, 80); s.put(T.heart, at(bar + 3, 1), 1, K.DUB, 60);
s.put(T.heart, at(bar + 3, 8), 1, K.LUB, 66); s.put(T.heart, at(bar + 3, 9), 1, K.DUB, 50);
drips(bar + 3, 1, -10);
bar += 4;
const END_BAR = bar;

s.write(OUT, { loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR });
