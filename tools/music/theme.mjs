// "Earth 64" theme: the level's own background music (seq 0x23, SEQ_E64_THEME), an N64 arrangement of a
// reference song (C minor, ~89 bpm, the loop Eb - Cm - G - F with a sustained top line and the hook
// F5 A5 G5 | G5 Eb5 D5 | D5 Eb5 Bb5 | A5 F5; tools/music/analyze.py + topline.py found them), played by SM64's
// credits bank (0x25: grand piano, crystal rhodes, strings, pan flute, harmonica, slap bass, guitar, drum kit).
//
//   node tools/music/theme.mjs [OUT.m64]   (default base/sound/sequences/23_e64_theme.m64; also writes OUT.json)
//
// Form: intro 4 bars (once) | A 8 | B 8 | bridge 8 -> back to A. A bar is 16 steps (16ths).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeSong } from './encode.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/23_e64_theme.m64');

// the credits bank's programs and kit
const P = { HARMONICA: 0, SLAP_BASS: 1, GUITAR: 2, RHODES: 3, PIANO: 4, HORNS: 5, PAN_FLUTE: 6, STRINGS: 7 };
const K = { KICK: 10, SNARE: 18, RIM: 16, SHAKER: 36, CRASH: 26, TOM_HI: 47, TOM_LO: 43 };
const BAR = 16;

// chords: root (bass, MIDI), pad (3 voices, smooth leading), arpeggio tones, the top line's note
const CH = {
  Eb: { root: 39, pad: [63, 67, 70], arp: [63, 67, 70, 75], top: 77 },
  Cm: { root: 36, pad: [63, 67, 72], arp: [60, 63, 67, 72], top: 75 },
  G: { root: 43, pad: [62, 67, 71], arp: [59, 62, 67, 71], top: 74 },
  F: { root: 41, pad: [60, 65, 69], arp: [60, 65, 69, 72], top: 74 },
};
const LOOP = ['Eb', 'Cm', 'G', 'F'];
// the bridge: the same chords a half bar on and descending (Cm G | G F | F Eb | Eb Cm)
const BRIDGE = [['Cm', 'G'], ['G', 'F'], ['F', 'Eb'], ['Eb', 'Cm']];

// the hook (pan flute / harmonica / strings), per bar of the loop: [step, length, note]
const N = { Bb4: 70, C5: 72, D5: 74, Eb5: 75, F5: 77, G5: 79, A5: 81, Bb5: 82, C6: 84, D6: 86, Eb6: 87 };
const HOOK_A = [
  [[0, 8, N.F5], [8, 6, N.A5], [14, 2, N.G5]],
  [[0, 2, N.G5], [2, 2, N.Eb5], [4, 1, N.D5], [5, 7, N.Eb5], [12, 4, N.D5]],
  [[0, 8, N.D5], [8, 4, N.Eb5], [12, 2, N.D5], [14, 2, N.Bb5]],
  [[0, 4, N.Bb5], [4, 8, N.A5], [12, 4, N.F5]],
];
const HOOK_B = [
  [[0, 8, N.F5], [8, 4, N.A5], [12, 1, N.Eb5], [13, 3, N.G5]],
  [[0, 1, N.G5], [1, 7, N.Eb5], [9, 7, N.D5]],
  [[0, 6, N.D5], [6, 4, N.Eb5], [10, 2, N.D5], [12, 4, N.Bb5]],
  [[0, 2, N.D5], [2, 8, N.A5], [10, 6, N.F5]],
];
const HOOK_BRIDGE = [
  [[0, 1, N.Eb5], [1, 1, N.G5], [2, 1, N.Eb5], [3, 1, N.G5], [4, 6, N.Eb5], [10, 6, N.D5]],
  [[0, 6, N.D5], [6, 4, N.C5], [10, 2, N.D5], [12, 4, N.Bb5]],
  [[0, 2, N.D5], [2, 6, N.A5], [8, 8, N.F5]],
  [[0, 4, N.F5], [4, 4, N.A5], [8, 2, N.Eb5], [10, 3, N.G5], [13, 3, N.Eb5]],
];

const track = (name, kind, program, volume, pan, reverb, legato = false) => ({ name, kind, program, volume, pan, reverb, legato, notes: [] });
const T = {
  pad: track('Strings pad', 'inst', P.STRINGS, 62, 64, 40),
  air: track('Rhodes air', 'inst', P.RHODES, 60, 40, 50),
  arp: track('Rhodes arpeggio', 'inst', P.RHODES, 48, 88, 40),
  bass: track('Slap bass', 'inst', P.SLAP_BASS, 92, 64, 10),
  drums: track('Drums', 'drums', 0, 88, 64, 20),
  flute: track('Pan flute', 'inst', P.PAN_FLUTE, 96, 56, 40),
  harm: track('Harmonica', 'inst', P.HARMONICA, 88, 72, 35),
  piano: track('Piano stabs', 'inst', P.PIANO, 66, 76, 30),
  guitar: track('Guitar', 'inst', P.GUITAR, 64, 44, 30),
  lead: track('Strings lead', 'inst', P.STRINGS, 90, 64, 45),
};
const put = (tr, t, d, p, v = 100) => tr.notes.push({ t, d, p, v });

// ---- parts ---------------------------------------------------------------------------------------------------
function pad(bar, ch, len = BAR, v = 80) { for (const p of CH[ch].pad) put(T.pad, bar * BAR + (len === BAR ? 0 : 0), len, p, v); }
function padHalf(bar, [a, b], v = 80) {
  for (const p of CH[a].pad) put(T.pad, bar * BAR, 8, p, v);
  for (const p of CH[b].pad) put(T.pad, bar * BAR + 8, 8, p, v);
}
function arp16(bar, ch, v = 70) {
  const a = CH[ch].arp, order = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];
  order.forEach((k, i) => put(T.arp, bar * BAR + i, 1, a[k], i % 4 === 0 ? v + 12 : v));
}
// the bass: root on 1, a 16th push before 2, root on 2&, octave on 3, root on 3&, the next chord's root on 4
function bass(bar, ch, next, v = 104) {
  const r = CH[ch].root, n = CH[next].root, b = bar * BAR;
  put(T.bass, b + 0, 3, r, v); put(T.bass, b + 3, 1, r, v - 20); put(T.bass, b + 6, 2, r, v - 8);
  put(T.bass, b + 8, 2, r + 12, v - 4); put(T.bass, b + 10, 2, r, v - 12); put(T.bass, b + 12, 3, n, v - 6); put(T.bass, b + 15, 1, n + 12, v - 24);
}
function bassHalf(bar, [a, b], v = 100) {
  const x = bar * BAR;
  put(T.bass, x, 6, CH[a].root, v); put(T.bass, x + 6, 2, CH[a].root + 12, v - 20);
  put(T.bass, x + 8, 6, CH[b].root, v); put(T.bass, x + 14, 2, CH[b].root + 7, v - 20);
}
function drumsLight(bar) {
  const b = bar * BAR;
  put(T.drums, b, 2, K.KICK, 110); put(T.drums, b + 8, 2, K.KICK, 100); put(T.drums, b + 10, 1, K.KICK, 70);
  put(T.drums, b + 4, 2, K.RIM, 84); put(T.drums, b + 12, 2, K.RIM, 88);
  for (let i = 2; i < 16; i += 4) put(T.drums, b + i, 1, K.SHAKER, 54);
}
function drumsFull(bar, crash = false) {
  const b = bar * BAR;
  for (let i = 0; i < 16; i += 4) put(T.drums, b + i, 2, K.KICK, i === 0 ? 118 : 104);
  put(T.drums, b + 4, 2, K.SNARE, 108); put(T.drums, b + 12, 2, K.SNARE, 112);
  for (let i = 0; i < 16; i++) if (i % 4 !== 0 || !crash) put(T.drums, b + i, 1, K.SHAKER, i % 2 ? 46 : 64);
  if (crash) put(T.drums, b, 8, K.CRASH, 70);
}
function drumsHalf(bar) {
  const b = bar * BAR;
  put(T.drums, b, 2, K.KICK, 112); put(T.drums, b + 6, 2, K.KICK, 84); put(T.drums, b + 8, 2, K.SNARE, 104);
  for (let i = 2; i < 16; i += 4) put(T.drums, b + i, 1, K.SHAKER, 58);
}
function fill(bar, from = 8) {
  const b = bar * BAR;
  for (let i = from; i < 16; i++) put(T.drums, b + i, 1, i < 12 ? K.TOM_HI : i < 14 ? K.TOM_LO : K.SNARE, 70 + (i - from) * 5);
}
function hook(tr, bar, lines, shift = 0, v = 100) {
  lines.forEach((ln, k) => ln.forEach(([t, d, p]) => put(tr, (bar + k) * BAR + t, d, p + shift, v)));
}
// the piano: off-beat stabs of the chord (on 1&, 2&, 3&, 4&), the top line's note on top
function stabs(bar, ch, v = 84) {
  for (const s of [2, 6, 10, 14]) for (const p of [...CH[ch].pad, CH[ch].top - 12]) put(T.piano, bar * BAR + s, 1, p, s === 2 || s === 10 ? v : v - 14);
}
function guitarArp(bar, [a, b], v = 80) {
  [a, a, a, a, b, b, b, b].forEach((ch, i) => put(T.guitar, bar * BAR + i * 2, 2, CH[ch].arp[[0, 2, 1, 3][i % 4]] - 12, v - (i % 2) * 12));
}

// ---- the form --------------------------------------------------------------------------------------------------
let bar = 0;
// intro: pad + the top line on rhodes, the arpeggio from bar 2, a fill into A
for (let k = 0; k < 4; k++) {
  const ch = LOOP[k];
  pad(bar, ch, BAR, 70);
  put(T.air, bar * BAR, k === 3 ? 12 : 16, CH[ch].top, 84);
  if (k === 3) put(T.air, bar * BAR + 12, 4, N.F5, 80);
  if (k >= 1) arp16(bar, ch, 56);
  if (k === 3) fill(bar, 10);
  bar++;
}
const LOOP_BAR = bar;
// A: bass, light drums, the hook on pan flute (A then B)
for (let k = 0; k < 8; k++) {
  const ch = LOOP[k % 4], next = LOOP[(k + 1) % 4];
  pad(bar, ch, BAR, 66); arp16(bar, ch, 50); bass(bar, ch, next); drumsLight(bar);
  bar++;
}
hook(T.flute, LOOP_BAR, HOOK_A); hook(T.flute, LOOP_BAR + 4, HOOK_B);
fill(bar - 1, 12);
// B: full drums, piano stabs, the hook on harmonica (A then B), pan flute an octave down under it
const B0 = bar;
for (let k = 0; k < 8; k++) {
  const ch = LOOP[k % 4], next = LOOP[(k + 1) % 4];
  pad(bar, ch, BAR, 60); bass(bar, ch, next, 110); drumsFull(bar, k === 0 || k === 4); stabs(bar, ch);
  bar++;
}
hook(T.harm, B0, HOOK_A); hook(T.harm, B0 + 4, HOOK_B);
hook(T.flute, B0 + 4, HOOK_B, -12, 78);
fill(bar - 1, 8);
// bridge: half-bar chords, strings lead, guitar arpeggios, half-time drums
const C0 = bar;
for (let k = 0; k < 8; k++) {
  const pr = BRIDGE[k % 4];
  padHalf(bar, pr, 58); bassHalf(bar, pr); guitarArp(bar, pr); drumsHalf(bar);
  bar++;
}
hook(T.lead, C0, HOOK_BRIDGE); hook(T.lead, C0 + 4, HOOK_BRIDGE, 0, 108);
fill(bar - 1, 8);
const END_BAR = bar;

const song = { name: 'Earth 64 theme', tempo: 89, volume: 100, loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR, tracks: Object.values(T) };
const bytes = encodeSong(song);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, bytes);
if (process.env.E64_SONG_JSON) fs.writeFileSync(process.env.E64_SONG_JSON, JSON.stringify(song));
const secs = (END_BAR * 4 * 60) / song.tempo, loopSecs = ((END_BAR - LOOP_BAR) * 4 * 60) / song.tempo;
console.log(`${OUT}: ${bytes.length} bytes, ${song.tracks.filter((t) => t.notes.length).length} channels, ${song.tracks.reduce((a, t) => a + t.notes.length, 0)} notes, ${END_BAR} bars (${secs.toFixed(0)} s; the loop ${loopSecs.toFixed(0)} s from bar ${LOOP_BAR})`);
