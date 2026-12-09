// "Neon Ritual -- Masquerade": the party room's sword fight (seq 0x2A, SEQ_E64_PARTY_FIGHT). The club's music
// (party.mjs) stops dead on the host's line and the room is silent until Mario pulls the sword from the dance floor;
// this sequence starts on that frame and its very first event is a
// tutti hit (orchestra hit, splash, kick, the bass's F, a brass and organ F minor stab, all at full velocity). Then
// the party theme (party.mjs, "Neon Ritual") turned into a battle: the same F minor, the same chord loops
// (Fm Db Eb C / Fm Gb Eb C7), the same organ riff, square hook and perc-synth line, at 152 bpm with 16th hats,
// tom fills, a 16th-driven slap bass, brass stabs on every off-beat and the hook doubled by the brass an octave
// under the square. The Neapolitan B part has the saw creeping UP a half step a bar (C -> G, against the chords:
// the major seventh, the sharp nine), orchestra hits on the C7s. The heroic section is the emotional one: half time,
// the "royal road" Db Eb Cm Fm (IV V iii vi of Ab) under a broad melody in octaves (square + brass), the organ held,
// the steel drum's 8ths sparkling over it. Then the hook a whole step up in G minor (the key change), and a build on
// the C pedal (snare 4ths -> 8ths -> 16ths, the saw climbing in quarters to the leading tone, orchestra hits on
// every beat) back into the hook. Same banks and instruments as party.mjs. Original.
//
//   node tools/music/party_fight.mjs [OUT.m64]      (default base/sound/sequences/2A_e64_party_fight.m64)
//
// Form (152 bpm): hit 2 (once) | A 8 hook | B 8 Neapolitan | C 8 heroic half time | D 4 hook in G minor |
// build 4 on C -> back to A. Loop 32 bars, 50.5 s.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N, ch } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/2A_e64_party_fight.m64');

// sequences.json: "2A_e64_party_fight": ["11", "18"] -> bank 0 the title screen's, bank 1 the metal cap's
const TITLE = 0, METAL = 1;
const s = new Song({ name: 'Neon Ritual -- Masquerade', tempo: 152, volume: 59 });
const T = {
  kick: s.track('Kick', { kind: 'raw', bank: TITLE, program: 0, volume: 112, pan: 64, reverb: 10 }),
  clap: s.track('Clap', { kind: 'raw', bank: TITLE, program: 0, volume: 88, pan: 60, reverb: 40 }),
  snare: s.track('Snare', { kind: 'raw', bank: TITLE, program: 12, volume: 76, pan: 70, reverb: 30 }),
  hats: s.track('Hats', { kind: 'raw', bank: TITLE, program: 10, volume: 66, pan: 92, reverb: 20 }),
  cym: s.track('Cymbal', { kind: 'raw', bank: TITLE, program: 11, volume: 86, pan: 30, reverb: 40 }),
  kit: s.track('Toms', { kind: 'drums', bank: TITLE, volume: 92, pan: 64, reverb: 30 }),
  bass: s.track('Slap bass', { bank: TITLE, program: 6, shift: 0, volume: 106, pan: 60, reverb: 10 }),
  organ: s.track('Organ riff', { bank: TITLE, program: 3, shift: 12, volume: 70, pan: 44, reverb: 35 }),
  stab: s.track('Brass stabs', { bank: TITLE, program: 5, shift: 0, volume: 72, pan: 84, reverb: 35 }),
  horn: s.track('Brass lead', { bank: TITLE, program: 5, shift: 0, volume: 80, pan: 56, reverb: 45 }),
  perc: s.track('Perc synth', { bank: TITLE, program: 7, shift: 0, volume: 84, pan: 76, reverb: 40 }),
  steel: s.track('Steel drum', { bank: TITLE, program: 4, shift: -12, volume: 70, pan: 36, reverb: 55 }),
  lead: s.track('Square lead', { bank: METAL, program: 2, shift: 0, volume: 86, pan: 72, reverb: 40, vib: [2, 24] }),
  saw: s.track('Saw creep', { bank: METAL, program: 1, shift: 0, volume: 56, pan: 52, reverb: 60, env: { points: [[60, 24000], [2000, 20000]], release: 16 } }),
  hit: s.track('Orchestra hit', { bank: METAL, program: 3, shift: 12, volume: 100, pan: 64, reverb: 60 }),
};
const R = { KICK: 14, CLAP: 19, SNARE: 17, SNARE2: 26, HAT: 22, OPEN: 25, SPLASH: 28 };
const KIT = { T1: 21, T2: 23, T3: 25, T4: 27, T5: 29, T6: 31 };

// chords: organ voicing, bass root (sounding), the bass's fill interval, brass stab voicing
const C = {
  Fm: { org: ch('Ab3 C4 F4'), root: N('F2'), fill: 10, brass: ch('C5 F5 Ab5') },
  Db: { org: ch('Ab3 Db4 F4'), root: N('Db2'), fill: 7, brass: ch('Db5 F5 Ab5') },
  Eb: { org: ch('G3 Bb3 Eb4'), root: N('Eb2'), fill: 7, brass: ch('Eb5 G5 Bb5') },
  C: { org: ch('G3 C4 E4'), root: N('C2'), fill: 7, brass: ch('E5 G5 C6') },
  Gb: { org: ch('Gb3 Bb3 Db4'), root: N('Gb2'), fill: 7, brass: ch('Db5 Gb5 Bb5') },
  C7: { org: ch('G3 Bb3 E4'), root: N('C2'), fill: 10, brass: ch('E5 G5 Bb5') },
  Cm: { org: ch('G3 C4 Eb4'), root: N('C2'), fill: 7, brass: ch('Eb5 G5 C6') },
  DbC: { org: ch('Ab3 Db4 F4'), root: N('C2'), fill: 1, brass: ch('Db5 F5 Ab5') },
  // the key change (G minor): Gm Eb F D
  Gm: { org: ch('Bb3 D4 G4'), root: N('G2'), fill: 10, brass: ch('D5 G5 Bb5') },
  F: { org: ch('A3 C4 F4'), root: N('F2'), fill: 7, brass: ch('F5 A5 C6') },
  D: { org: ch('A3 D4 F#4'), root: N('D2'), fill: 7, brass: ch('F#5 A5 D6') },
};
const LOOP = ['Fm', 'Db', 'Eb', 'C'];
const BLOOP = ['Fm', 'Gb', 'Eb', 'C7'];
const HERO = ['Db', 'Eb', 'Cm', 'Fm', 'Db', 'Eb', 'C', 'C'];
const GLOOP = ['Gm', 'Eb', 'F', 'D'];

// the party's hook (square; the brass an octave under it) and its B line (perc synth)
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
const HOOK_B = [
  'C5:2 F5:2 Ab5:2 C6:4 Ab5:2 G5:2 F5:2',
  'Bb5:2 Gb5:2 Db5:2 Gb5:4 F5:2 Gb5:2 Ab5:2',
  'G5:2 Eb5:2 Bb4:2 Eb5:4 D5:2 Eb5:2 F5:2',
  'E5:4 G5:4 Bb5:4 Db6:4',
];
// the heroic melody (half time): broad, rising, the flat nine once on the C before the key change
const HERO_LINE = [
  'F5:4 Ab5:4 C6:8',
  'Bb5:6 Ab5:2 G5:4 Eb5:4',
  'G5:4 Ab5:4 Bb5:4 C6:4',
  'C6:12 Ab5:4',
  'Db6:6 C6:2 Ab5:8',
  'Eb6:6 Db6:2 Bb5:8',
  'C6:6 Db6:2 C6:4 Bb5:4',
  'E5:4 G5:4 Bb5:4 C6:4',
];

// ---- parts
const bars = (b0, prog, n, fn) => { for (let k = 0; k < n; k++) fn(b0 + k, prog[k % prog.length], k); };
// the fight's kit: four on the floor + a pickup kick, clap and snare on 2 and 4, ghost snares, 16th hats
function drums(bar, { ghost = true, pickup = true } = {}) {
  const b = bar * BAR;
  for (let i = 0; i < 16; i += 4) s.put(T.kick, b + i, 2, R.KICK, i ? 108 : 116);
  if (pickup) s.put(T.kick, b + 14, 1, R.KICK, 92);
  for (const i of [4, 12]) { s.put(T.clap, b + i, 2, R.CLAP, 104); s.put(T.snare, b + i, 2, R.SNARE2, 96); }
  if (ghost) for (const i of [7, 10, 15]) s.put(T.snare, b + i, 1, R.SNARE, 46);
}
function hats(bar, { half = false } = {}) {
  const b = bar * BAR;
  for (let i = 0; i < 16; i += half ? 2 : 1) {
    if (i % 4 === 2) s.put(T.hats, b + i, 1, R.OPEN, half ? 70 : 80);
    else s.put(T.hats, b + i, 1, R.HAT, i % 4 === 0 ? 62 : i % 2 ? 48 : 66);
  }
}
// half time: kick on 1 and the "and" of 2, the snare + clap on 3, the kick pushing into the next bar
function halfTime(bar, k) {
  const b = bar * BAR;
  for (const [i, v] of [[0, 116], [6, 96], [14, 90]]) s.put(T.kick, b + i, 2, R.KICK, v);
  s.put(T.clap, b + 8, 2, R.CLAP, 108); s.put(T.snare, b + 8, 2, R.SNARE2, 104);
  if (k % 2 === 1) s.put(T.snare, b + 15, 1, R.SNARE, 56);
}
// the slap bass in 16ths: root, octave pops, the fill interval
function bass(bar, c, v = 0) {
  const r = C[c].root, f = r + C[c].fill, b = bar * BAR;
  for (const [t, d, p, vv] of [[0, 2, r, 118], [2, 1, r + 12, 96], [3, 1, r, 84], [4, 2, r, 106], [6, 1, r + 12, 100], [7, 1, r, 80],
    [8, 2, r, 110], [10, 1, r + 12, 96], [11, 1, r, 82], [12, 2, f, 100], [14, 1, r + 12, 102], [15, 1, r, 86]]) s.put(T.bass, b + t, d, p, vv + v);
}
// the bass in plain 8ths (half time: it keeps the drive under the broad melody)
function bass8(bar, c) { const r = C[c].root; for (let i = 0; i < 16; i += 2) s.put(T.bass, bar * BAR + i, 2, i % 8 === 6 ? r + 12 : r, i % 8 ? 92 : 112); }
function organ(bar, c, v = 88) {
  for (const [t, a] of [[0, 0], [3, -12], [6, -6], [10, 0], [13, -10]]) s.chord(T.organ, bar * BAR + t, 2, C[c].org, v + a);
}
// brass on every off-beat: two notes, the full chord on the last one
function stabs(bar, c, v = 0) {
  const br = C[c].brass;
  for (const t of [2, 6, 10]) s.chord(T.stab, bar * BAR + t, 1, br.slice(1), 80 + v);
  s.chord(T.stab, bar * BAR + 14, 2, br, 96 + v);
}
function line(tr, bar0, lines, opts) { lines.forEach((ln, k) => s.mel(tr, (bar0 + k) * BAR, ln, opts)); }
// a tom run down over the last beats (16ths from `from`)
function fill(bar, from = 12, v0 = 84) {
  const ks = [KIT.T6, KIT.T5, KIT.T5, KIT.T4, KIT.T4, KIT.T3, KIT.T3, KIT.T2, KIT.T2, KIT.T1, KIT.T1, KIT.T1];
  for (let i = from, k = ks.length - (16 - from); i < 16; i++, k++) s.put(T.kit, bar * BAR + i, 1, ks[k], v0 + (i - from) * 4);
}

// ---- the hit (once): on step 0 everything at full velocity; two answers; then the C bar rolls into the hook
const HIT = 127;
s.chord(T.hit, 0, 12, [N('F3'), N('F4')], HIT);
s.put(T.cym, 0, 16, R.SPLASH, HIT);
s.put(T.kick, 0, 4, R.KICK, HIT);
s.put(T.clap, 0, 2, R.CLAP, 116);
s.put(T.snare, 0, 2, R.SNARE2, HIT);
s.put(T.kit, 0, 4, KIT.T1, HIT);
s.put(T.bass, 0, 8, N('F2'), HIT);
s.chord(T.stab, 0, 6, ch('F4 Ab4 C5'), HIT);
s.chord(T.organ, 0, 8, C.Fm.org, 120);
s.put(T.lead, 0, 8, N('F5'), 112);
// (the answers: the Db and the Eb, short)
for (const [t, c, hp] of [[10, 'Db', 'Db3'], [13, 'Eb', 'Eb3']]) {
  s.put(T.hit, t, 2, N(hp), 104);
  s.put(T.kick, t, 2, R.KICK, 108);
  s.put(T.bass, t, 2, C[c].root, 112);
  s.chord(T.stab, t, 2, C[c].brass.slice(1), 104);
}
// bar 1 on C: the groove's bass and hats in, the snare in 16ths crescendo, toms, the saw rising
{
  const b = BAR;
  bass(1, 'C');
  hats(1);
  for (let i = 0; i < 16; i += 4) s.put(T.kick, b + i, 2, R.KICK, 108);
  for (let i = 0; i < 8; i++) s.put(T.snare, b + i * 2, 1, R.SNARE, 56 + i * 5);
  organ(1, 'C');
  s.put(T.hit, b, 4, N('C3'), 104);
  fill(1, 8, 88);
  s.mel(T.saw, b, 'C4:4 Db4:4 D4:4 E4:4', { v: 90 });
}
const LOOP_BAR = 2;
let bar = LOOP_BAR;

// ---- A: the hook, square + brass in octaves, the full fight kit
bars(bar, LOOP, 8, (b, c, k) => { drums(b); hats(b); bass(b, c); organ(b, c); stabs(b, c); if (k === 3) fill(b, 14); });
s.put(T.cym, bar * BAR, 8, R.SPLASH, 88);
s.put(T.hit, bar * BAR, 6, N('F3'), 84);
line(T.lead, bar, HOOK, { v: 106 });
line(T.horn, bar, HOOK, { v: 92, tr: -12 });
fill(bar + 7, 8);
bar += 8;

// ---- B: the Neapolitan; the perc synth's line (the square answers it an octave down), the saw creeping up
bars(bar, BLOOP, 8, (b, c, k) => {
  drums(b); hats(b); bass(b, c); organ(b, c);
  if (k % 4 === 3) { for (const [t, v] of [[0, 104], [6, 92], [12, 100]]) s.put(T.hit, b * BAR + t, 3, N("C3"), v); stabs(b, c); }
  else if (k % 2 === 1) stabs(b, c);
  if (k === 3) fill(b, 14);
});
s.put(T.cym, bar * BAR, 8, R.SPLASH, 88);
line(T.perc, bar, HOOK_B, { v: 104 });
line(T.lead, bar + 4, HOOK_B, { v: 90, tr: -12 });
line(T.perc, bar + 4, HOOK_B, { v: 76 });
s.mel(T.saw, bar * BAR, 'C4:16 Db4:16 D4:16 Eb4:16 E4:16 F4:16 Gb4:16 G4:16', { v: 96 });
fill(bar + 7, 8);
bar += 8;

// ---- C: heroic, half time; the broad melody in octaves, the organ held, the steel drum's 8ths over it
bars(bar, HERO, 8, (b, c, k) => {
  halfTime(b, k);
  hats(b, { half: true });
  bass8(b, c);
  s.chord(T.organ, b * BAR, 16, C[c].org, 78);
  // the steel drum: the chord an octave up, in 8ths after the downbeat
  const [lo, mid, hi] = C[c].org.map((p) => p + 12);
  [mid, hi, lo + 12, hi, mid, hi, lo + 12, mid].forEach((p, i) => { if (i) s.put(T.steel, b * BAR + i * 2, 2, p, i % 2 ? 66 : 74); });
});
for (const k of [0, 4]) s.put(T.cym, (bar + k) * BAR, 16, R.SPLASH, 86);
s.put(T.hit, bar * BAR, 6, N('Db3'), 84);
line(T.lead, bar, HERO_LINE, { v: 108 });
line(T.horn, bar, HERO_LINE, { v: 98, tr: -12 });
s.put(T.hit, (bar + 6) * BAR, 4, N('C3'), 96);
fill(bar + 3, 12); fill(bar + 7, 4, 76);
bar += 8;

// ---- D: the key change, the hook a whole step up in G minor
bars(bar, GLOOP, 4, (b, c) => { drums(b); hats(b); bass(b, c); organ(b, c); stabs(b, c); });
s.put(T.cym, bar * BAR, 8, R.SPLASH, 92);
s.put(T.hit, bar * BAR, 6, N('G3'), 92);
line(T.lead, bar, HOOK.slice(0, 4), { v: 108, tr: 2 });
line(T.horn, bar, HOOK.slice(0, 4), { v: 96, tr: -10 });
fill(bar + 3, 12);
bar += 4;

// ---- build on C: the snare in 4ths -> 8ths -> 16ths, the saw climbing to the leading tone, hits on every beat
bars(bar, ['C', 'DbC', 'C', 'C7'], 4, (b, c, k) => {
  for (let i = 0; i < 16; i += 4) s.put(T.kick, b * BAR + i, 2, R.KICK, 104 + k * 3);
  hats(b);
  bass(b, c);
  organ(b, c);
  const step = k < 1 ? 4 : k < 2 ? 2 : 1;
  for (let i = 0; i < 16; i += step) s.put(T.snare, b * BAR + i, 1, R.SNARE2, 58 + k * 9 + i);
});
s.mel(T.saw, bar * BAR, 'Db4:4 D4:4 Eb4:4 E4:4 F4:4 Gb4:4 G4:4 Ab4:4 A4:4 Bb4:4 B4:4 C5:4 Db5:4 D5:4 Eb5:4 E5:4', { v: 92 });
s.put(T.hit, bar * BAR, 4, N('C3'), 96);
s.put(T.hit, (bar + 1) * BAR, 4, N('Db3'), 96);
for (let i = 0; i < 4; i++) s.put(T.hit, (bar + 3) * BAR + i * 4, 3, N('C3'), 92 + i * 6);
const BUILD_LINE = 'C5:2 C5:2 C5:2 C5:2 Db5:2 Db5:2 Db5:2 Db5:2 E5:2 E5:2 E5:2 E5:2 G5:2 Bb5:2 C6:2 E5:2';
s.mel(T.lead, (bar + 2) * BAR, BUILD_LINE, { v: 96 });
s.mel(T.horn, (bar + 2) * BAR, BUILD_LINE, { v: 86, tr: -12 });
s.put(T.cym, (bar + 3) * BAR + 12, 4, R.SPLASH, 84);
bar += 4;
const END_BAR = bar;

// the opening hit stands out: the orchestra hit's and the cymbal's channels are 1.5 dB up, every later note of
// theirs 1.5 dB down (the player's amplitude goes with velocity squared: 0.92^2 = -1.5 dB)
for (const tr of [T.hit, T.cym]) for (const n of tr.notes) if (n.t > 0) n.v = Math.round(n.v * 0.92);

s.write(OUT, { loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR });
