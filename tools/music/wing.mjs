// "Under Watch": the temple's surveillance wing (seq 0x26, SEQ_E64_WING), where the agents and the cult guards
// attack. Tense stealth-action in E minor: a pulsing saw-synth ostinato with a flat fifth in it, a clock of metal
// rimshots and closed hats, camera "pings" on the square synth, Bowser's eerie lahna pad drifting a half step, a spy
// melody, a quiet alto-flute break, and a build a half step up (F minor) with orchestra hits before it drops back.
// Banks: the metal cap's (18) and Bowser's (12). Original.
//
//   node tools/music/wing.mjs [OUT.m64]      (default base/sound/sequences/26_e64_wing.m64)
//
// Form (138 bpm): intro 2 (once) | A 8 | B 8 | D 8 (the flute break) | C 8 (up a half step, the build) -> back to A.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/26_e64_wing.m64');

// sequences.json: "26_e64_wing": ["18", "12"] -> bank 0 the metal cap's, bank 1 Bowser's
const METAL = 0, BOWSER = 1;
const s = new Song({ name: 'Under Watch', tempo: 138, volume: 80 });
const T = {
  bass: s.track('Saw ostinato', { bank: METAL, program: 1, shift: 0, volume: 96, pan: 56, reverb: 20, env: { points: [[2, 32700], [60, 22000], [400, 16000]], release: 60 } }),
  lead: s.track('Square spy', { bank: METAL, program: 2, shift: 0, volume: 88, pan: 74, reverb: 45, vib: [3, 30] }),
  ping: s.track('Camera pings', { bank: METAL, program: 2, shift: 0, volume: 56, pan: 100, reverb: 80, env: { points: [[1, 32700], [30, 8000], [60, 0]], release: 40 } }),
  organ: s.track('Organ', { bank: METAL, program: 0, shift: 12, volume: 62, pan: 40, reverb: 50 }),
  hitA: s.track('Orchestra hit', { bank: METAL, program: 3, shift: 12, volume: 84, pan: 64, reverb: 60 }),
  snare: s.track('Snare', { kind: 'raw', bank: METAL, program: 13, volume: 82, pan: 60, reverb: 30 }),
  kit: s.track('Toms', { kind: 'drums', bank: METAL, volume: 86, pan: 64, reverb: 30 }),
  pad: s.track('Lahna pad', { bank: BOWSER, program: 0, shift: 12, volume: 70, pan: 84, reverb: 80, env: { points: [[120, 30000], [2000, 26000]], release: 12 } }),
  strings: s.track('Strings', { bank: BOWSER, program: 6, shift: 0, volume: 70, pan: 30, reverb: 60, env: { points: [[80, 30000], [3000, 28000]], release: 14 } }),
  flute: s.track('Alto flute', { bank: BOWSER, program: 4, shift: 0, volume: 96, pan: 70, reverb: 60, vib: [4, 20] }),
  tick: s.track('Clock', { kind: 'raw', bank: BOWSER, program: 8, volume: 70, pan: 90, reverb: 20 }),
  hats: s.track('Hats', { kind: 'raw', bank: BOWSER, program: 10, volume: 56, pan: 20, reverb: 15 }),
  cym: s.track('Cymbal', { kind: 'raw', bank: BOWSER, program: 11, volume: 66, pan: 40, reverb: 50 }),
};
const R = { KICK2: 15, RIM: 17, HAT: 22, SNARE2: 24, SPLASH: 28 };

// the ostinato's eighths per chord (sounding): root, root, octave, root, a colour, root, the flat fifth / leading
// note, and back
const OST = {
  Em: 'E2 E2 E3 E2 G2 E2 Bb2 A2',
  C: 'C2 C2 C3 C2 E2 C2 F#2 G2',
  B: 'B1 B1 B2 B1 D#2 B1 F2 F#2',
  F: 'F2 F2 F3 F2 A2 F2 B2 C3',
  B7: 'B1 B1 B2 B1 A2 B1 C3 D#2',
};
const PAD = { Em: ['E4', 'B4'], C: ['E4', 'G4'], B: ['D#4', 'F#4'], F: ['F4', 'A4'], B7: ['D#4', 'A4'] };
const PROG_A = ['Em', 'Em', 'C', 'B', 'Em', 'F', 'Em', 'B7'];

const MEL_B = [
  'E4:3 G4:3 B4:2 Bb4:2 A4:2 G4:4',
  'F#4:2 G4:2 E4:12',
  'E4:3 G4:3 C5:2 B4:2 A4:2 G4:4',
  'F#4:2 A4:2 D#4:12',
  'B4:3 E5:3 G5:2 F#5:2 E5:2 D5:4',
  'C5:3 A4:3 F4:2 E4:2 F4:2 A4:4',
  'G4:2 B4:2 E5:4 D#5:2 E5:2 F#5:4',
  'D#5:4 C5:4 A4:4 F#4:4',
];
const MEL_D = [
  'B3:4 E4:4 G4:6 F#4:2',
  'E4:8 D4:4 B3:4',
  'C4:4 E4:4 G4:6 A4:2',
  'F#4:12 _:4',
  'B3:4 E4:4 G4:4 B4:4',
  'C5:6 B4:2 A4:4 F4:4',
  'G4:4 F#4:4 E4:4 D#4:4',
  'D#4:8 F#4:4 B3:4',
];

const at = (bar, step = 0) => bar * BAR + step;
function ostinato(bar, c, { tr = 0, v = 100, half = false } = {}) {
  OST[c].split(' ').forEach((nm, i) => {
    if (half && i % 2) return;
    s.put(T.bass, at(bar, i * 2), half ? 3 : 1.5, N(nm) + tr, (i === 0 ? v + 10 : i % 2 ? v - 16 : v) - (half ? 10 : 0));
  });
}
function clock(bar, { hats = true, v = 80 } = {}) {
  for (let i = 2; i < 16; i += 4) s.put(T.tick, at(bar, i), 2, R.RIM, i === 6 || i === 14 ? v : v - 18);
  if (hats) for (let i = 0; i < 16; i++) if (i % 4 !== 2) s.put(T.hats, at(bar, i), 1, R.HAT, i % 2 ? 58 : 40);
}
function drums(bar, { snare = true, v = 100 } = {}) {
  for (const [i, vv] of [[0, v], [6, v - 20], [10, v - 8]]) s.put(T.tick, at(bar, i), 2, R.KICK2, vv);
  if (snare) { s.put(T.snare, at(bar, 4), 2, R.SNARE2, 96); s.put(T.snare, at(bar, 12), 2, R.SNARE2, 102); }
}
function pings(bar, tr = 0) { s.put(T.ping, at(bar, 0), 1, N('B5') + tr, 100); s.put(T.ping, at(bar, 3), 1, N('B5') + tr, 70); }
function pad(bar, c, len = 16, tr = 0, v = 80) { for (const nm of PAD[c]) s.put(T.pad, at(bar), len, N(nm) + tr, v); }
function line(tr, bar0, lines, opts) { lines.forEach((ln, k) => s.mel(tr, at(bar0 + k), ln, opts)); }
function fill(bar, from = 12) { for (let i = from; i < 16; i++) s.put(T.kit, at(bar, i), 1, [28, 26, 24, 22][(i - from) % 4], 84 + (i - from) * 6); }

// ---- intro (once): the clock and the camera pings, the pad drifting in
let bar = 0;
for (let k = 0; k < 2; k++) { clock(bar + k, { hats: k === 1, v: 70 }); pings(bar + k); }
s.put(T.pad, at(0), 32, N('E5'), 70); s.put(T.pad, at(0), 16, N('B4'), 64); s.put(T.pad, at(1), 16, N('C5'), 70);
ostinato(1, 'Em', { half: true, v: 90 });
bar = 2;
const LOOP_BAR = bar;

// ---- A: the ostinato, the clock, the pings; the lahna drifts E - F - E - D#; strings hold the dread
PROG_A.forEach((c, k) => {
  ostinato(bar + k, c);
  clock(bar + k);
  if (k % 2 === 0) pings(bar + k);
});
s.mel(T.pad, at(bar), 'E5:32 F5:32 E5:32 D#5:32', { v: 84 });
s.mel(T.strings, at(bar), 'B3+E4:32 C4+E4:16 B3+D#4:16 B3+E4:16 C4+F4:16 B3+E4:16 A3+D#4:16', { v: 82 });
s.put(T.cym, at(bar), 8, R.SPLASH, 80);
fill(bar + 7, 12);
bar += 8;

// ---- B: the drums come in, the spy melody on the square, the organ under it
PROG_A.forEach((c, k) => {
  ostinato(bar + k, c);
  clock(bar + k);
  drums(bar + k);
  for (const nm of PAD[c]) s.put(T.organ, at(bar + k), 16, N(nm) - 12, 70);
});
line(T.lead, bar, MEL_B, { v: 104 });
s.put(T.cym, at(bar), 8, R.SPLASH, 96);
s.put(T.hitA, at(bar + 7), 4, N('B2'), 96); s.put(T.hitA, at(bar + 7, 8), 4, N('C3'), 104);
fill(bar + 7, 10);
bar += 8;

// ---- D: hush -- the ostinato in quarters, the clock alone, the alto flute's lament; a ping now and then
PROG_A.forEach((c, k) => {
  ostinato(bar + k, c, { half: true, v: 86 });
  clock(bar + k, { hats: false, v: 72 });
  if (k % 4 === 3) pings(bar + k);
});
line(T.flute, bar, MEL_D, { v: 100 });
s.mel(T.pad, at(bar), 'E4:64 E4:32 D#4:32', { v: 70 });
s.mel(T.strings, at(bar + 4), 'B3+E4:16 C4+F4:16 B3+E4:16 B3+D#4:16', { v: 70 });
for (let i = 0; i < 16; i += 2) s.put(T.snare, at(bar + 7, i), 1, R.SNARE2, 50 + i * 4);
bar += 8;

// ---- C: up a half step (F minor), everything at once, orchestra hits on each bar's first beat late on, the
// melody on square and organ, a snare roll into the drop back to E minor
PROG_A.forEach((c, k) => {
  ostinato(bar + k, c, { tr: 1, v: 108 });
  clock(bar + k, { v: 90 });
  drums(bar + k, { v: 110 });
  pad(bar + k, c, 16, 1, 76);
  if (k >= 4) s.put(T.hitA, at(bar + k), 4, N(OST[c].split(' ')[2]) + 1, 90 + k * 3);
});
line(T.lead, bar, MEL_B, { v: 110, tr: 1 });
line(T.organ, bar, MEL_B, { v: 84, tr: -11 });
s.put(T.cym, at(bar), 8, R.SPLASH, 104); s.put(T.cym, at(bar + 4), 8, R.SPLASH, 96);
for (let i = 0; i < 16; i++) s.put(T.snare, at(bar + 7, i), 1, R.SNARE2, 60 + i * 3);
bar += 8;
const END_BAR = bar;

s.write(OUT, { loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR });
