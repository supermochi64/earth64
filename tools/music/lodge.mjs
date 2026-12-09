// "The Lodge": the temple's first room (seq 0x24, SEQ_E64_LODGE). A slow ceremonial processional in D minor for
// Bowser's pipe organ (bank 1D) and the monk choir, gong and drums of the haunted house's bank (10). Its motif is
// three knocks on a repeated A, then a leap: the lodge's door rite. Original; the harmony leans on the Neapolitan
// Eb and the A7 with its C# for the secret-society colour.
//
//   node tools/music/lodge.mjs [OUT.m64]      (default base/sound/sequences/24_e64_lodge.m64)
//
// Form (69 bpm, a bar = 16 steps): intro 2 bars (once) | A 8 (organ) | A' 8 (boys' choir, drums) | B 8 -> back to A.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N, ch } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/24_e64_lodge.m64');

// sequences.json: "24_e64_lodge": ["1D_bowser_organ", "10"] -> bank 0 the organ, bank 1 the haunted house's
const ORGAN = 0, SPOOKY = 1;
const s = new Song({ name: 'The Lodge', tempo: 69, volume: 110 });
const T = {
  chords: s.track('Organ chords', { bank: ORGAN, program: 0, shift: 12, volume: 82, pan: 52, reverb: 70 }),
  pedal: s.track('Organ pedal', { bank: ORGAN, program: 1, shift: 12, volume: 100, pan: 64, reverb: 60 }),
  lead: s.track('Organ melody', { bank: ORGAN, program: 2, shift: 12, volume: 104, pan: 76, reverb: 75, vib: [3, 18] }),
  boys: s.track("Boys' choir", { bank: ORGAN, program: 5, shift: 0, volume: 84, pan: 88, reverb: 90, env: { points: [[50, 32700], [400, 29000], [2000, 24000]], release: 8 } }),
  monks: s.track('Monk choir', { bank: SPOOKY, program: 0, shift: 12, volume: 90, pan: 36, reverb: 80, env: { points: [[90, 30000], [600, 26000], [3000, 22000]], release: 6 } }),
  gong: s.track('Gong', { bank: SPOOKY, program: 4, shift: -12, volume: 92, pan: 64, reverb: 90 }),
  drums: s.track('Drums', { kind: 'drums', bank: SPOOKY, volume: 100, pan: 64, reverb: 50 }),
};
const K = { KICK: 3, KICK_LO: 1, TOM_LO: 21, TOM: 23, TOM_MID: 25, TOM_HI: 28 };

// the harmony: per half bar, [organ voicing, pedal root, monk choir]
const H = {
  Dm: [ch('A3 D4 F4'), N('D2'), ch('D3 A3')],
  Gm: [ch('Bb3 D4 G4'), N('G1'), ch('D3 G3')],
  Bb: [ch('Bb3 D4 F4'), N('Bb1'), ch('Bb2 F3')],
  A: [ch('A3 C#4 E4'), N('A1'), ch('A2 E3')],
  A7: [ch('A3 C#4 G4'), N('A1'), ch('A2 E3')],
  Eb: [ch('Bb3 Eb4 G4'), N('Eb2'), ch('Bb2 Eb3')],
  F: [ch('A3 C4 F4'), N('F2'), ch('F2 C3')],
  Cm: [ch('C4 Eb4 G4'), N('C2'), ch('C3 G3')],
};
// a bar's chords: one name (the whole bar) or two (half bars)
const PROG_A = [['Dm'], ['Gm'], ['Bb'], ['A'], ['Dm'], ['Bb', 'Eb'], ['Gm', 'A7'], ['Dm']];
const PROG_B = [['F'], ['Bb'], ['Eb'], ['Cm'], ['Gm'], ['Eb'], ['A7'], ['Dm']];

// the melody (sounding pitch): the three knocks, the leap, the falling answer
const MEL_A = [
  'A4:2 A4:2 A4:2 _:2 D5:8',
  'C5:4 Bb4:4 A4:4 G4:4',
  'F4:4 G4:4 Bb4:6 A4:2',
  'A4:12 _:4',
  'A4:2 A4:2 A4:2 _:2 F5:8',
  'E5:4 Eb5:4 D5:4 C5:4',
  'Bb4:4 A4:4 G4:4 C#5:4',
  'D5:12 _:4',
];
const MEL_B = [
  'F5:6 E5:2 D5:4 C5:4',
  'D5:8 Bb4:4 C5:4',
  'G5:6 F5:2 Eb5:8',
  'D5:4 Eb5:4 C5:8',
  'Bb4:4 C5:2 D5:2 G5:8',
  'G5:4 F5:4 Eb5:4 D5:4',
  'E5:6 D5:2 C#5:4 E5:4',
  'D5:12 _:4',
];

function harmony(bar0, prog, { v = 80, pedalOct = true, monks = true, monkV = 70, halfPedal = false } = {}) {
  prog.forEach((names, k) => {
    const len = BAR / names.length;
    names.forEach((nm, j) => {
      const [voicing, root, hum] = H[nm];
      const t = (bar0 + k) * BAR + j * len;
      s.chord(T.chords, t, len, voicing, v);
      if (halfPedal && len === BAR) {
        s.put(T.pedal, t, 8, root, v + 14); s.put(T.pedal, t + 8, 8, root + 12, v + 4);
      } else {
        s.put(T.pedal, t, len, root, v + 14);
        if (pedalOct) s.put(T.pedal, t, len, root + 12, v);
      }
      if (monks) s.chord(T.monks, t, len, hum, monkV);
    });
  });
}
function melody(tr, bar0, lines, opts) {
  lines.forEach((ln, k) => s.mel(tr, (bar0 + k) * BAR, ln, opts));
}
// the procession's drum: a low kick on 1 and 3; `march` adds soft toms on 2 and 4
function procession(bar0, bars, { march = false, v = 84 } = {}) {
  for (let k = 0; k < bars; k++) {
    const b = (bar0 + k) * BAR;
    s.put(T.drums, b, 4, K.KICK, v); s.put(T.drums, b + 8, 4, K.KICK, v - 10);
    if (march) { s.put(T.drums, b + 4, 2, K.TOM_LO, v - 26); s.put(T.drums, b + 12, 2, K.TOM_LO, v - 22); }
  }
}
// the three knocks (with the melody's A A A)
function knocks(t, v = 100) {
  s.put(T.drums, t, 2, K.TOM_MID, v - 8); s.put(T.drums, t + 2, 2, K.TOM_MID, v - 4); s.put(T.drums, t + 4, 2, K.TOM, v + 10);
}
function roll(bar, from = 8) {
  const b = bar * BAR;
  for (let i = from; i < 16; i++) s.put(T.drums, b + i, 1, i < 12 ? K.TOM_HI : i < 14 ? K.TOM_MID : K.TOM, 64 + (i - from) * 6);
}

// ---- intro (once): the gong, the pedal, the knocks; the organ's first chords
let bar = 0;
s.put(T.gong, 0, 16, N('D4'), 110);
s.put(T.pedal, 0, 16, N('D2'), 76); s.put(T.pedal, 0, 16, N('D3'), 62);
s.chord(T.monks, 0, 2 * BAR, ch('D3 A3'), 64);
knocks(8, 96); s.put(T.drums, 12, 4, K.KICK_LO, 90);
s.chord(T.chords, BAR, 8, H.Dm[0], 74); s.chord(T.chords, BAR + 8, 8, H.A[0], 80);
s.put(T.pedal, BAR, 8, N('D2'), 92); s.put(T.pedal, BAR + 8, 8, N('A1'), 96);
s.put(T.drums, BAR, 4, K.KICK, 80); s.put(T.drums, BAR + 8, 4, K.KICK, 84);
roll(1, 12);
bar = 2;
const LOOP_BAR = bar;

// ---- A: the organ alone carries the tune
harmony(bar, PROG_A, { v: 74, monkV: 58 });
melody(T.lead, bar, MEL_A, { v: 104 });
procession(bar, 8, { v: 78 });
knocks(bar * BAR, 96); knocks((bar + 4) * BAR, 100);
s.put(T.gong, bar * BAR, 16, N('D4'), 96);
bar += 8;

// ---- A': the boys' choir sings it, the organ an octave under; the drums march
harmony(bar, PROG_A, { v: 78, monkV: 66 });
melody(T.boys, bar, MEL_A, { v: 100 });
melody(T.lead, bar, MEL_A, { v: 76, tr: -12 });
procession(bar, 8, { march: true, v: 84 });
knocks(bar * BAR, 104); knocks((bar + 4) * BAR, 106);
s.put(T.gong, bar * BAR, 16, N('A3'), 90);
roll(bar + 7, 12);
bar += 8;

// ---- B: up to F, the Neapolitan Eb, the A7: the organ high, the choir under it, the pedal walks
harmony(bar, PROG_B, { v: 82, monkV: 72, halfPedal: true });
melody(T.lead, bar, MEL_B, { v: 108 });
melody(T.boys, bar + 4, MEL_B.slice(4), { v: 86, tr: -12 });
procession(bar, 8, { march: true, v: 90 });
s.put(T.gong, (bar + 2) * BAR, 16, N('Eb4'), 92);
s.put(T.gong, (bar + 6) * BAR, 16, N('A3'), 98);
roll(bar + 7, 8);
bar += 8;
const END_BAR = bar;

s.write(OUT, { loopStep: LOOP_BAR * BAR, endStep: END_BAR * BAR });
