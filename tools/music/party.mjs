// "Neon Ritual": the temple's nightclub (seq 0x25, SEQ_E64_PARTY). A 90s house groove in F minor: four on the floor,
// off-beat open hats, an organ riff, a slap bass, brass stabs and a square-synth hook (the title screen's bank 11 and
// the metal cap's bank 18). Underneath, something is wrong: the hook's last bar bends onto the flat ninth, the B part
// turns to the Neapolitan Gb, a saw synth creeps down chromatically and the breakdown hands the hook to a steel drum
// over orchestra hits. Original.
//
//   node tools/music/party.mjs [OUT.m64]      (default base/sound/sequences/25_e64_party.m64)
//
// Form (124 bpm): intro 4 (once) | A 8 | B 8 | A2 8 | breakdown 4 | build 4 -> back to A.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N, ch } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/25_e64_party.m64');

// sequences.json: "25_e64_party": ["11", "18"] -> bank 0 the title screen's, bank 1 the metal cap's
const TITLE = 0, METAL = 1;
const s = new Song({ name: 'Neon Ritual', tempo: 124, volume: 78 });
const T = {
  kick: s.track('Kick', { kind: 'raw', bank: TITLE, program: 0, volume: 110, pan: 64, reverb: 10 }),
  clap: s.track('Clap', { kind: 'raw', bank: TITLE, program: 0, volume: 92, pan: 60, reverb: 40 }),
  snare: s.track('Snare', { kind: 'raw', bank: TITLE, program: 12, volume: 70, pan: 70, reverb: 30 }),
  hats: s.track('Hats', { kind: 'raw', bank: TITLE, program: 10, volume: 74, pan: 92, reverb: 20 }),
  cym: s.track('Cymbal', { kind: 'raw', bank: TITLE, program: 11, volume: 70, pan: 30, reverb: 40 }),
  shaker: s.track('Cabasa', { kind: 'raw', bank: TITLE, program: 13, volume: 66, pan: 20, reverb: 20 }),
  kit: s.track('Toms', { kind: 'drums', bank: TITLE, volume: 90, pan: 64, reverb: 30 }),
  bass: s.track('Slap bass', { bank: TITLE, program: 6, shift: 0, volume: 108, pan: 60, reverb: 10 }),
  organ: s.track('Organ riff', { bank: TITLE, program: 3, shift: 12, volume: 74, pan: 44, reverb: 35 }),
  brass: s.track('Brass stabs', { bank: TITLE, program: 5, shift: 0, volume: 76, pan: 84, reverb: 35 }),
  perc: s.track('Perc synth', { bank: TITLE, program: 7, shift: 0, volume: 86, pan: 76, reverb: 40 }),
  steel: s.track('Steel drum', { bank: TITLE, program: 4, shift: -12, volume: 84, pan: 40, reverb: 55 }),
  lead: s.track('Square lead', { bank: METAL, program: 2, shift: 0, volume: 90, pan: 68, reverb: 40, vib: [2, 24] }),
  saw: s.track('Saw creep', { bank: METAL, program: 1, shift: 0, volume: 58, pan: 52, reverb: 60, env: { points: [[60, 24000], [2000, 20000]], release: 16 } }),
  hit: s.track('Orchestra hit', { bank: METAL, program: 3, shift: 12, volume: 80, pan: 64, reverb: 60 }),
};
const R = { KICK: 14, CLAP: 19, SNARE: 26, HAT: 22, OPEN: 25, SPLASH: 28, CABASA: 61 };
const KIT = { TOM_LO: 22, TOM: 25, TOM_HI: 29, TAMB: 36 };

// chords: organ voicing, bass root (sounding), the bass's fill interval, brass voicing
const C = {
  Fm: { org: ch('Ab3 C4 F4'), root: N('F2'), fill: 10, brass: ch('C5 F5 Ab5') },
  Db: { org: ch('Ab3 Db4 F4'), root: N('Db2'), fill: 7, brass: ch('Db5 F5 Ab5') },
  Eb: { org: ch('G3 Bb3 Eb4'), root: N('Eb2'), fill: 7, brass: ch('Eb5 G5 Bb5') },
  C: { org: ch('G3 C4 E4'), root: N('C2'), fill: 7, brass: ch('E5 G5 C6') },
  Gb: { org: ch('Gb3 Bb3 Db4'), root: N('Gb2'), fill: 7, brass: ch('Db5 Gb5 Bb5') },
  C7: { org: ch('G3 Bb3 E4'), root: N('C2'), fill: 10, brass: ch('E5 G5 Bb5') },
};
const LOOP = ['Fm', 'Db', 'Eb', 'C'];
const BLOOP = ['Fm', 'Gb', 'Eb', 'C7'];

// the hook (square), and its answer
const HOOK = [
  'F5:2 _:1 F5:1 Eb5:2 F5:2 Ab5:3 G5:1 F5:2 C5:2',
  'Db5:2 _:1 Db5:1 C5:2 Db5:2 F5:4 Eb5:2 Db5:2',
  'Eb5:2 _:1 Eb5:1 D5:2 Eb5:2 G5:3 F5:1 Eb5:2 Bb4:2',
  'C5:3 Db5:1 E5:4 G5:2 F5:2 E5:2 C5:2',
  'F5:2 _:1 F5:1 Eb5:2 F5:2 Ab5:3 G5:1 F5:2 Ab5:2',
  'Bb5:2 _:1 Ab5:1 F5:2 Ab5:2 Db6:4 C6:2 Ab5:2',
  'G5:2 _:1 G5:1 F5:2 Eb5:2 Bb5:3 G5:1 Eb5:2 D5:2',
  'E5:3 F5:1 G5:4 Db6:2 C6:2 Bb5:2 G5:2',
];
// the B part's line (perc synth): up the chord, then the C7 with its flat nine climbing
const HOOK_B = [
  'C5:2 F5:2 Ab5:2 C6:4 Ab5:2 G5:2 F5:2',
  'Bb5:2 Gb5:2 Db5:2 Gb5:4 F5:2 Gb5:2 Ab5:2',
  'G5:2 Eb5:2 Bb4:2 Eb5:4 D5:2 Eb5:2 F5:2',
  'E5:4 G5:4 Bb5:4 Db6:4',
];

// ---- parts
const bars = (b0, prog, n, fn) => { for (let k = 0; k < n; k++) fn(b0 + k, prog[k % prog.length], k); };
function four(bar, v = 112) { for (let i = 0; i < 16; i += 4) s.put(T.kick, bar * BAR + i, 2, R.KICK, i ? v - 6 : v); }
function backbeat(bar, snare = false) {
  for (const i of [4, 12]) { s.put(T.clap, bar * BAR + i, 2, R.CLAP, 104); if (snare) s.put(T.snare, bar * BAR + i, 2, R.SNARE, 86); }
}
function hats(bar, { closed = true, open = true } = {}) {
  const b = bar * BAR;
  for (let i = 0; i < 16; i++) {
    if (open && i % 4 === 2) s.put(T.hats, b + i, 2, R.OPEN, 88);
    else if (closed && i % 2 === 1) s.put(T.hats, b + i, 1, R.HAT, i % 4 === 3 ? 70 : 54);
    else if (closed && i % 4 === 0) s.put(T.hats, b + i, 1, R.HAT, 40);
  }
}
function shaker(bar) { for (let i = 0; i < 16; i += 2) s.put(T.shaker, bar * BAR + i, 1, R.CABASA, i % 4 ? 70 : 50); }
function bass(bar, c) {
  const r = C[c].root, f = r + C[c].fill, b = bar * BAR;
  for (const [t, d, p, v] of [[0, 2, r, 112], [3, 1, r, 84], [4, 2, r + 12, 100], [7, 1, r, 80], [8, 2, r, 108], [10, 2, r + 12, 96], [12, 2, f, 92], [14, 2, r + 12, 98]]) s.put(T.bass, b + t, d, p, v);
}
function organ(bar, c, v = 96) {
  for (const [t, a] of [[0, 0], [3, -12], [6, -6], [10, 0], [13, -10]]) s.chord(T.organ, bar * BAR + t, 2, C[c].org, v + a);
}
function brass(bar, c) { for (const t of [6, 14]) s.chord(T.brass, bar * BAR + t, 2, C[c].brass, t === 14 ? 96 : 84); }
function line(tr, bar0, lines, opts) { lines.forEach((ln, k) => s.mel(tr, (bar0 + k) * BAR, ln, opts)); }
function fill(bar, from = 12) {
  for (let i = from; i < 16; i++) s.put(T.kit, bar * BAR + i, 1, i < from + 2 ? KIT.TOM_HI : KIT.TOM, 80 + (i - from) * 8);
}

// ---- intro (once): the organ riff with the hats, then the kick and the bass come in
let bar = 0;
bars(bar, LOOP, 4, (b, c, k) => {
  organ(b, c, 80 + k * 6);
  hats(b, { closed: k >= 1, open: k >= 2 });
  if (k >= 2) { four(b, 104); bass(b, c); }
});
s.put(T.hit, 0, 8, N('F3'), 96);
for (let i = 8; i < 16; i += 2) s.put(T.snare, 3 * BAR + i, 1, R.SNARE, 60 + i * 2);
for (let i = 12; i < 16; i++) s.put(T.snare, 3 * BAR + i, 1, R.SNARE, 80 + i * 2);
bar = 4;
const LOOP_BAR = bar;

// ---- A: the groove and the hook
bars(bar, LOOP, 8, (b, c) => { four(b); backbeat(b); hats(b); bass(b, c); organ(b, c); });
s.put(T.cym, bar * BAR, 8, R.SPLASH, 96);
line(T.lead, bar, HOOK, { v: 104 });
fill(bar + 7);
bar += 8;

// ---- B: the Neapolitan Gb and the C7(b9); the perc synth's line, the square answers an octave down
bars(bar, BLOOP, 8, (b, c) => { four(b); backbeat(b, true); hats(b); shaker(b); bass(b, c); organ(b, c, 88); });
s.put(T.cym, bar * BAR, 8, R.SPLASH, 100);
line(T.perc, bar, HOOK_B, { v: 104 });
line(T.lead, bar + 4, HOOK_B, { v: 86, tr: -12 });
line(T.perc, bar + 4, HOOK_B, { v: 70 });
s.put(T.hit, (bar + 3) * BAR, 4, N('C3'), 90); s.put(T.hit, (bar + 7) * BAR, 4, N('C3'), 96);
fill(bar + 7, 8);
bar += 8;

// ---- A2: the hook again, with brass stabs, the cabasa, and the saw creeping down underneath
bars(bar, LOOP, 8, (b, c) => { four(b); backbeat(b, true); hats(b); shaker(b); bass(b, c); organ(b, c, 90); brass(b, c); });
s.put(T.cym, bar * BAR, 8, R.SPLASH, 100);
line(T.lead, bar, HOOK, { v: 108 });
s.mel(T.saw, bar * BAR, 'F4:16 E4:16 Eb4:16 D4:16 Db4:16 C4:16 B3:16 C4:16', { v: 90 });
fill(bar + 7, 10);
bar += 8;

// ---- breakdown: no kick; Db Db C C; the steel drum plays the hook over orchestra hits; the saw crawls on
const BD = ['Db', 'Db', 'C', 'C'];
bars(bar, BD, 4, (b, c, k) => {
  hats(b, { closed: true, open: false });
  s.chord(T.organ, b * BAR, 16, C[c].org, 70);
  s.put(T.bass, b * BAR, 4, C[c].root, 100); s.put(T.bass, b * BAR + 6, 2, C[c].root + 12, 80);
  if (k % 2 === 0) s.put(T.hit, b * BAR, 6, c === 'Db' ? N('Db3') : N('C3'), 104);
});
line(T.steel, bar, [HOOK[0], HOOK[1], HOOK[3], 'C5:4 Db5:4 C5:4 B4:4'], { v: 100 });
s.mel(T.saw, bar * BAR, 'Ab4:16 G4:16 Gb4:16 F4:16', { v: 96 });
bar += 4;

// ---- build: the loop's chords back, the snare rolling in 8ths then 16ths, the kick only on 1, then the drop
bars(bar, LOOP, 4, (b, c, k) => {
  s.put(T.kick, b * BAR, 2, R.KICK, 100);
  hats(b, { closed: true, open: k >= 2 });
  organ(b, c, 70 + k * 8);
  bass(b, c);
  const step = k < 2 ? 4 : k < 3 ? 2 : 1;
  for (let i = 0; i < 16; i += step) s.put(T.snare, b * BAR + i, 1, R.SNARE, 56 + k * 10 + i);
});
s.mel(T.lead, (bar + 2) * BAR, 'C5:2 C5:2 C5:2 C5:2 Db5:2 Db5:2 Db5:2 Db5:2 E5:2 E5:2 E5:2 E5:2 G5:2 Bb5:2 C6:2 E5:2', { v: 92 });
bar += 4;
const END_BAR = bar;

s.write(OUT, { loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR });
