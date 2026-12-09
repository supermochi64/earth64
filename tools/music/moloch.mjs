// "Moloch": the boss fight in the pit (seq 0x28, SEQ_E64_MOLOCH) and its last phase (seq 0x29,
// SEQ_E64_MOLOCH_FINAL). A black mass for Bowser's pipe organ and the monk choir, with taiko drums under it.
//
// The organ leads, on five manuals of bank 1D: a pedal (C1 + C2 held), a low ostinato grinding C C Db C Gb F Db C
// (the minor second and the tritone), sustained chords that are sacred-but-wrong over the pedal (C with its flat
// ninth, C diminished, Db over C, B diminished over C), a lead in full registration (octaves and fifths), and stabs
// on a second organ detuned a few cents against the first. The monks chant a "black mass" motif in parallel
// fifths, a second monk choir breathes in and out on a minor-second cluster, the boys' choir (a little flat) sings
// thin chromatic lines high above it all. A gamelan (its inharmonic partials: a wrong bell) and the gong; the kit's
// lowest kick and toms as taiko. Sections:
//   intro 2 (once, at the idol's roar): a tutti on the cluster, a sudden silence, a roll, Db over C, Gb over C
//   A 8   the black mass: the chant over the ostinato and the taiko
//   B 8   the descent: the organ falls chromatically in parallel tritones, the boys fall with it, the monks breathe
//   C 4   a tutti cut off: silence, a whisper, a bell -- then a swell, the organ re-struck louder and faster
//   D 8   the battle: the chant on the full organ, the ostinato through C - Gb - Db - G, accelerating (138 -> 168
//         bpm) into a G7(b9) that resolves wrong, to Gb, and a silence before the loop
// The last phase (0x29) is the same material more frantic: a half step higher, 160 bpm accelerating to 188, the
// ostinato and the taiko in sixteenths, the chant doubled by the boys two octaves up, the falling tritones in
// quarters and eighths, the swell cut to two bars. Banks: Bowser's organ (1D) and the haunted house's (10).
// Original.
//
//   node tools/music/moloch.mjs [OUT.m64 [OUT_FINAL.m64]]
//      (default base/sound/sequences/28_e64_moloch.m64 and 29_e64_moloch_final.m64)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR, Song, N } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || path.join(ROOT, 'base/sound/sequences/28_e64_moloch.m64');
const OUT_FINAL = process.argv[3] || path.join(ROOT, 'base/sound/sequences/29_e64_moloch_final.m64');

// sequences.json: "28_e64_moloch" / "29_e64_moloch_final": ["1D_bowser_organ", "10"]
const ORGAN = 0, SPOOKY = 1;
// the kit (bank 10's drums): the kick sample pitched down (0 the deepest: the big taiko), toms low -> high,
// the conga stick (the taiko's rim "ka")
const K = { DON: 0, DON2: 3, KICK: 8, T1: 20, T2: 22, T3: 24, T4: 26, T5: 28, KA: 55 };
// the organ sounds right up to about G5 (its C4 sample an octave up at most)
const ORGAN_TOP = N('G5');

// the ostinato over a root: the minor second and the tritone (C C Db C Gb F Db C)
const OST = [0, 0, 1, 0, 6, 5, 1, 0];
// A: the organ's chords, two bars each, over the C pedal: C(b9), C dim, Db/C, B dim/C
const CHORDS_A = ['C3 G3 Db4', 'C3 Gb3 Eb4', 'Db3 Ab3 F4', 'B2 F3 D4'];
// the black mass: the monks' chant in fifths (the tritone where it hurts)
const CHANT = [
  'C3+G3:8 C3+G3:4 Db3+Ab3:4', 'C3+G3:12 _:4', 'Bb2+F3:8 C3+G3:4 Db3+Ab3:4', 'Gb3+C4:12 _:4',
  'C3+G3:8 Db3+Ab3:4 Eb3+Bb3:4', 'Db3+Ab3:8 C3+Gb3:8', 'B2+F3:8 C3+G3:4 Db3+G3:4', 'C3+G3:14 _:2',
];
// the same motif for the organ's lead (D): one line, doubled below by registration
const MOTIF = [
  'C5:8 C5:4 Db5:4', 'C5:12 _:4', 'Gb4:8 Gb4:4 G4:4', 'Gb4:12 _:4',
  'Db5:8 Db5:4 D5:4', 'Db5:8 C5:8', 'B4:8 C5:4 Db5:4', 'B4:4 Ab4:4 G4:8',
];
// D: the ostinato's roots (sounding, octave 2), the stabs and the pedal per two bars
const D_ROOTS = ['C2', 'Gb2', 'Db2', 'G1'];
const D_STABS = ['Db4 G4', 'C4 Db4', 'F4 C5', 'B3 Ab4'];

function build(final) {
  const X = final ? 1 : 0;          // the last phase: half a step up
  const tempo = final ? 160 : 138;
  const s = new Song({ name: final ? 'Moloch (last phase)' : 'Moloch', tempo, volume: 68 });   // (-19 dBFS RMS, peaks near -4: room for the fight's slams)
  s.tempos = [];
  const T = {
    pedal: s.track('Organ pedal', { bank: ORGAN, program: 1, shift: 12, volume: 114, pan: 64, reverb: 60 }),
    ost: s.track('Organ ostinato', { bank: ORGAN, program: 0, shift: 12, volume: 104, pan: 50, reverb: 45 }),
    chords: s.track('Organ chords', { bank: ORGAN, program: 2, shift: 12, volume: 88, pan: 40, reverb: 85 }),
    lead: s.track('Organ lead', { bank: ORGAN, program: 3, shift: 12, volume: 106, pan: 84, reverb: 80 }),
    stabs: s.track('Organ stabs (detuned)', { bank: ORGAN, program: 4, shift: 12, volume: 88, pan: 74, reverb: 60, bend: -2 }),
    boys: s.track("Boys' choir", { bank: ORGAN, program: 5, shift: 0, volume: 64, pan: 96, reverb: 100, bend: -1, env: { points: [[160, 30000], [2000, 26000]], release: 6 } }),
    chant: s.track('Monk chant', { bank: SPOOKY, program: 0, shift: 12, volume: 90, pan: 30, reverb: 80, env: { points: [[40, 30000], [500, 26000], [3000, 22000]], release: 8 } }),
    breath: s.track('Monk breath', { bank: SPOOKY, program: 1, shift: 12, volume: 74, pan: 100, reverb: 110, env: { points: [[90, 24000], [110, 2500], [200, 0]], release: 20 } }),
    gong: s.track('Gong', { bank: SPOOKY, program: 4, shift: -12, volume: 66, pan: 64, reverb: 100 }),
    bell: s.track('Gamelan bell', { bank: SPOOKY, program: 2, shift: 0, volume: 58, pan: 20, reverb: 110 }),
    kit: s.track('Taiko', { kind: 'drums', bank: SPOOKY, volume: 82, pan: 64, reverb: 35 }),
  };
  const at = (bar, step = 0) => bar * BAR + step;
  const ns = (str) => str.trim().split(/\s+/).map((n) => N(n) + X);
  const chord = (tr, t, d, str, v) => s.chord(tr, t, d, ns(str), v);
  const line = (tr, bar0, lines, opts = {}) => lines.forEach((ln, k) => s.mel(tr, at(bar0 + k), ln, { ...opts, tr: (opts.tr || 0) + X }));
  // the organ lead in full registration: the line, an octave under it, a fifth under that (and an octave over it
  // in the last phase, where the organ still reaches)
  const full = (bar0, lines, v, { up = false } = {}) => {
    lines.forEach((ln, k) => {
      let t = at(bar0 + k);
      for (const tok of ln.trim().split(/\s+/)) {
        const [n, len] = tok.split(':');
        const d = Number(len);
        if (n !== '_') {
          const p = N(n) + X;
          s.put(T.lead, t, d, p, v);
          s.put(T.lead, t, d, p - 12, v - 6);
          s.put(T.lead, t, d, p - 17, v - 12);
          if (up && p + 12 <= ORGAN_TOP) s.put(T.lead, t, d, p + 12, v - 16);
        }
        t += d;
      }
    });
  };
  // the ostinato over a root (sounding), eighths (or sixteenths), with its octave on the strong notes
  const ost = (bar, root, v = 100, six = final) => {
    const r = N(root) + X;
    const n = six ? 16 : 8, len = six ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const iv = OST[i % 8], p = r + iv;
      const acc = i % 8 === 0 ? 12 : iv === 6 ? 8 : 0;
      s.put(T.ost, at(bar, i * len), len, p, v + acc - (i % 2) * 8);
      if (i % 2 === 0) s.put(T.ost, at(bar, i * len), len, p + 12, v - 14 + acc);
    }
  };
  const pedal = (bar, bars, root, v = 100) => {
    s.put(T.pedal, at(bar), bars * BAR, N(root) + X, v);
    s.put(T.pedal, at(bar), bars * BAR, N(root) + X - 12, v - 6);
  };
  // taiko: A's pattern (DON . . . ka . DON . DON . . don don . DON .), D's busier one, the last phase's in sixteenths
  const TAIKO_A = [[0, K.DON, 110], [4, K.KA, 60], [6, K.DON, 92], [8, K.DON, 108], [11, K.T1, 84], [12, K.T2, 92], [14, K.DON2, 98]];
  const TAIKO_D = [[0, K.DON, 120], [2, K.KICK, 80], [4, K.T3, 96], [6, K.DON, 100], [8, K.DON, 112], [10, K.T1, 88],
    [11, K.T1, 80], [12, K.T3, 96], [13, K.T2, 90], [14, K.DON, 104], [15, K.T4, 86]];
  const TAIKO_F = [[0, K.DON, 120], [1, K.KICK, 70], [2, K.DON2, 90], [3, K.KA, 60], [4, K.T3, 98], [5, K.T2, 80], [6, K.DON, 104],
    [7, K.KA, 64], [8, K.DON, 114], [9, K.KICK, 74], [10, K.T1, 92], [11, K.T1, 84], [12, K.T4, 100], [13, K.T3, 94], [14, K.DON, 108], [15, K.T5, 90]];
  const taiko = (bar, pat, dv = 0) => { for (const [i, k, v] of pat) s.put(T.kit, at(bar, i), 1, k, v + dv); };
  const fill = (bar, from = 8) => {   // toms high -> low, louder
    for (let i = from; i < 16; i++) s.put(T.kit, at(bar, i), 1, [K.T5, K.T4, K.T3, K.T2, K.T1][Math.min(4, Math.floor((i - from) / 2))], 84 + (i - from) * 4);
  };
  const roll = (bar, from, to, v0, v1, step = 1) => {   // a roll on the big drum, louder
    const n = Math.round((to - from) / step);
    for (let k = 0; k < n; k++) s.put(T.kit, at(bar, from + k * step), step, k % 2 ? K.DON2 : K.DON, v0 + ((v1 - v0) * k) / Math.max(1, n - 1));
  };
  const breathe = (bar, bars, str, v = 72, every = 8) => {   // the monks breathing in and out
    for (let i = 0; i < bars * BAR; i += every) chord(T.breath, at(bar) + i, every, str, v - ((i / every) % 2) * 10);
  };

  let bar = 0;
  // ---- intro (once): the tutti on the cluster, cut off; a roll out of the silence; Db over C, then Gb over C
  if (!final) {
    pedal(0, 0.5, 'C2', 116);
    chord(T.chords, at(0), 8, 'C3 G3 C4 Db4', 110);
    chord(T.stabs, at(0), 8, 'Gb4 B4 C5', 104);
    chord(T.chant, at(0), 8, 'C3 G3', 110);
    s.put(T.gong, at(0), 16, N('C4') + X, 110);
    s.put(T.kit, at(0), 1, K.DON, 112);
    // (silence: steps 8-12)
    roll(0, 12, 16, 70, 112, 0.5);
    pedal(1, 1, 'C2', 108);
    chord(T.chords, at(1), 8, 'Db3 F3 Ab3 Db4', 112);
    chord(T.chords, at(1, 8), 8, 'Gb3 Bb3 Db4 C4', 118);
    chord(T.boys, at(1), 16, 'Ab4 Db5', 90);
    chord(T.chant, at(1, 8), 8, 'Gb3 C4', 104);
    s.put(T.kit, at(1), 1, K.DON, 120); s.put(T.kit, at(1, 6), 1, K.DON, 100); s.put(T.kit, at(1, 8), 1, K.DON, 116);
    roll(1, 12, 16, 90, 118, 1);
    bar = 2;
  } else {
    // one bar: the tutti, cut off, the roll
    pedal(0, 0.5, 'C2', 116);
    chord(T.chords, at(0), 8, 'C3 G3 C4 Db4', 110);
    chord(T.stabs, at(0), 8, 'Gb4 B4 C5', 106);
    chord(T.boys, at(0), 8, 'G5 Ab5', 96);
    s.put(T.gong, at(0), 16, N('C4') + X, 112);
    s.put(T.kit, at(0), 1, K.DON, 112);
    roll(0, 8, 16, 76, 118, 0.5);
    bar = 1;
  }
  const LOOP_BAR = bar;

  // ---- A: the black mass
  const sectionA = () => {
    CHORDS_A.forEach((c, k) => {
      if (final) { chord(T.chords, at(bar + 2 * k), 16, c, 92); chord(T.chords, at(bar + 2 * k + 1), 16, c, 86); }   // (re-struck: a pulse)
      else chord(T.chords, at(bar + 2 * k), 32, c, 90);
    });
    pedal(bar, 8, 'C2', 100);
    for (let k = 0; k < 8; k++) {
      ost(bar + k, k === 4 || k === 5 ? 'Db2' : 'C2', 98);
      taiko(bar + k, final ? TAIKO_F : TAIKO_A, final ? -6 : 0);
    }
    line(T.chant, bar, CHANT, { v: 112 });
    if (final) {   // (the boys two octaves over the monks, but not above A5: the sample goes an octave up at most)
      const up2 = (ln) => ln.replace(/([A-G]b?)(\d)/g, (_, n, o) => (N(n + (Number(o) + 2)) > N('A5') ? n + (Number(o) + 1) : n + (Number(o) + 2)));
      line(T.boys, bar, CHANT.map((ln) => up2(ln.replace(/\+[A-G]b?\d/g, ''))), { v: 84 });
    }
    else line(T.boys, bar + 4, ['G5:32', 'Gb5:32'], { v: 70 });
    if (final) {   // the falling tritones already, in quarters, a spiral
      ['Db5', 'C5', 'B4', 'Db5'].forEach((top, k) => {
        for (let i = 0; i < 8; i++) {
          const p = N(top) + X - i;
          s.put(T.lead, at(bar + 2 * k, i * 4), 4, p, 96 - (i % 2) * 6);
          s.put(T.lead, at(bar + 2 * k, i * 4), 4, p - 6, 90 - (i % 2) * 6);
        }
      });
    }
    s.put(T.gong, at(bar), 16, N('C4') + X, 100); s.put(T.gong, at(bar + 4), 16, N('Gb3') + X, 92);
    fill(bar + 7, 12);
    bar += 8;
  };

  // ---- B: the descent -- the organ falls in parallel tritones, then in minor-second clusters; the boys fall too
  const sectionB = () => {
    pedal(bar, 8, 'C2', 96);
    for (let k = 0; k < 8; k++) {
      ost(bar + k, k === 4 || k === 5 ? 'Db2' : 'C2', 92);
      taiko(bar + k, final ? TAIKO_F : TAIKO_A, final ? -4 : -4);
      for (const i of final ? [2, 6, 10, 14] : [6, 14]) chord(T.stabs, at(bar + k, i), 2, 'C4 Db4', i === 14 ? 100 : 88);
    }
    const len = final ? 2 : 8;               // (the last phase falls in eighths)
    const n = (4 * BAR) / len;
    for (let i = 0; i < n; i++) {           // phrase 1: tritones from Db5
      const p = N('Db5') + X - (final ? i % 12 : i);
      s.put(T.lead, at(bar) + i * len, len, p, 100 - (i % 2) * 6);
      s.put(T.lead, at(bar) + i * len, len, p - 6, 94 - (i % 2) * 6);
      s.put(T.lead, at(bar) + i * len, len, p - 12, 84);
    }
    for (let i = 0; i < n; i++) {           // phrase 2: minor-second clusters from G4
      const p = N(final ? 'Ab4' : 'G4') + X - (final ? i % 12 : i);
      s.put(T.lead, at(bar + 4) + i * len, len, p, 100 - (i % 2) * 6);
      s.put(T.lead, at(bar + 4) + i * len, len, p - 1, 96 - (i % 2) * 6);
      s.put(T.lead, at(bar + 4) + i * len, len, p - 12, 86);
    }
    line(T.boys, bar, final ? ['Ab5:16', 'G5:16', 'Gb5:16', 'F5:16', 'E5:16', 'Eb5:16', 'D5:16', 'Db5:16'] : ['Eb5:32', 'D5:32', 'Db5:32', 'C5:32'], { v: 78 });
    breathe(bar, 8, 'C3 Db3', 76, final ? 4 : 8);
    for (let k = 0; k < 8; k += final ? 1 : 2) s.put(T.bell, at(bar + k), final ? 4 : 8, N('C5') + X, 76);
    s.put(T.gong, at(bar), 16, N('Gb3') + X, 96);
    fill(bar + 7, 12);
    bar += 8;
  };

  // ---- C: cut off -- silence, a whisper, a bell; then the swell, re-struck louder and faster
  const sectionC = () => {
    // (the tuttis here and at the D's end are the music's loudest moments: kept under -3 dBFS, room for the slams)
    const quiet = final ? 0 : 2;            // (bars of quiet before the swell)
    pedal(bar, 0.25, 'C2', 108);
    chord(T.chords, at(bar), 4, 'C3 Db3 G3 C4', 110);
    chord(T.stabs, at(bar), 4, 'Gb4 B4 C5', 112);
    s.put(T.gong, at(bar), 16, N('C4') + X, 104);
    s.put(T.kit, at(bar), 1, K.DON, 110);
    // (silence: steps 4-12)
    if (quiet) {
      chord(T.breath, at(bar, 12), 8, 'C2 Db2', 66);
      chord(T.breath, at(bar + 1, 4), 8, 'B1 C2', 62);
      chord(T.breath, at(bar + 1, 12), 4, 'C2 Db2', 58);
      s.put(T.bell, at(bar + 1), 12, N('Gb4') + X, 80);
      s.put(T.boys, at(bar + 1), 16, N('G5') + X, 56);
    }
    // the swell: the cluster re-struck every eighth, then every sixteenth, louder; the voices climb chromatically
    const sw = bar + (final ? 1 : 2), swBars = final ? 1 : 2;
    const hits = [];
    for (let i = 0; i < swBars * BAR; i += i < swBars * BAR / 2 ? 2 : 1) hits.push(i);
    hits.forEach((i, k) => {
      const v = 46 + (62 * k) / (hits.length - 1);
      const len = (hits[k + 1] ?? swBars * BAR) - i;
      chord(T.chords, at(sw) + i, len, 'C3 Db3 G3 Gb3', v);
      s.put(T.pedal, at(sw) + i, len, N('C2') + X, v + 4);
      s.put(T.kit, at(sw) + i, len, i % 4 ? K.DON2 : K.DON, v + 4);
    });
    const climb = final ? ['C3+C5:4', 'Db3+Db5:4', 'D3+D5:4', 'Eb3+Eb5:4'] : ['C3+C5:8', 'Db3+Db5:8', 'D3+D5:8', 'Eb3+Eb5:8'];
    s.mel(T.chant, at(sw), climb.map((c) => c.split('+')[0] + ':' + c.split(':')[1]).join(' '), { v: 100, tr: X });
    s.mel(T.boys, at(sw), climb.map((c) => c.split('+')[1]).join(' '), { v: 84, tr: X });
    bar += final ? 2 : 4;
  };

  // ---- D: the battle -- the chant on the full organ, the ostinato round C - Gb - Db - G, accelerating into a
  // G7(b9) that resolves wrong (Gb), and a silence before the loop
  const sectionD = () => {
    const t0 = tempo + (final ? 6 : 8);
    s.tempos.push([at(bar), t0], [at(bar + 4), t0 + (final ? 6 : 6)], [at(bar + 6), t0 + (final ? 14 : 14)], [at(bar + 7), t0 + (final ? 22 : 22)]);
    D_ROOTS.forEach((r, j) => {
      const b = bar + 2 * j;
      const last = j === 3;
      pedal(b, last ? 1 : 2, r, 104);
      for (let k = 0; k < (last ? 1 : 2); k++) {
        ost(b + k, r, 102);
        taiko(b + k, final ? TAIKO_F : TAIKO_D);
        for (const i of final ? [2, 6, 10, 14] : [6, 14]) chord(T.stabs, at(b + k, i), 2, D_STABS[j], i === 14 ? 104 : 92);
      }
      // the chant syllables: "Mo-loch, Mo-loch" in fifths over the root
      const cr = N(r.replace(/\d/, '3')) + X;
      for (let k = 0; k < (last ? 1 : 2); k++) {
        const rhythm = final ? [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4]] : [[0, 2], [2, 2], [4, 8], [12, 4]];
        rhythm.forEach(([i, d], q) => { s.put(T.chant, at(b + k, i), d, cr + (q === 3 && !final ? 1 : 0), 104); s.put(T.chant, at(b + k, i), d, cr + 7, 98); });
      }
    });
    full(bar, MOTIF.slice(0, 7), 100);
    line(T.boys, bar + 4, final ? ['Ab5:16', 'G5:16', 'Gb5:16'] : ['Ab5:16', 'G5:16', 'Gb5:16'], { v: 80 });
    s.put(T.gong, at(bar), 16, N('C4') + X, 104); s.put(T.gong, at(bar + 2), 16, N('Gb3') + X, 100);
    s.put(T.gong, at(bar + 4), 16, N('Db4') + X, 100);
    for (let k = 0; k < 7; k++) s.put(T.bell, at(bar + k, 8), 6, N(['C5', 'C5', 'Gb4', 'Gb4', 'Db5', 'Db5', 'G4'][k]) + X, 70);
    // the last bar: G7(b9) -- resolving wrong, to Gb -- silence
    const e = bar + 7;
    pedal(e, 0.5, 'G1', 102);
    chord(T.chords, at(e), 8, 'G2 B2 F3 Ab3', 100);
    chord(T.lead, at(e), 8, 'B4 F5', 96);
    chord(T.stabs, at(e), 8, 'Db5 G5', 90);
    chord(T.chant, at(e), 8, 'G3 Db4', 100);
    s.put(T.boys, at(e), 8, N('Ab5') + X, 88);
    roll(e, 0, 8, 84, 100, final ? 0.5 : 1);
    s.put(T.pedal, at(e, 8), 4, N('Gb1') + X, 102); s.put(T.pedal, at(e, 8), 4, N('Gb2') + X, 94);
    chord(T.chords, at(e, 8), 4, 'Gb3 Bb3 Db4 Gb4', 100);
    chord(T.chant, at(e, 8), 4, 'Gb3 Db4', 98);
    s.put(T.gong, at(e, 8), 8, N('Gb3') + X, 90);
    s.put(T.kit, at(e, 8), 1, K.DON, 100);
    // (silence: steps 12-16)
    bar += 8;
  };

  if (!final) { sectionA(); sectionB(); sectionC(); sectionD(); }
  else { sectionA(); sectionC(); sectionB(); sectionD(); }
  return { s, loopStep: LOOP_BAR * BAR, endStep: bar * BAR };
}

const ONLY = process.env.E64_ONLY; for (const [final, out] of [[false, OUT], [true, OUT_FINAL]]) {
  if (ONLY && ONLY !== String(final)) continue;
  const { s, loopStep, endStep } = build(final);
  s.write(out, { loopStep, endStep });
}
