// Helpers for writing songs (the temple's pieces: lodge.mjs, party.mjs, wing.mjs, stair.mjs, moloch.mjs).
//
// Notes are written at the pitch they SOUND: a track's `shift` turns that into the key the instrument needs. SM64's
// samples are tuned so the key "middle C" plays their recorded note, and that is not always C4: the organ, the monk
// choir, the slap bass, the gospel organ, the lahna pad play an octave lower (shift +12), the trumpet and the pan
// flute an octave higher (shift -12). Measured from the samples' own pitch (docs/knowledge/engineering/sound.md
// "The temple's music").
//
//   const s = new Song({ name, tempo, volume });
//   const lead = s.track('Lead', { bank: 0, program: 2, shift: 12, volume: 100, pan: 64, reverb: 30 });
//   s.mel(lead, bar(4), 'D5:4 F5:2 E5:2 _:4 A4+D5:4');      // NOTE:steps[:velocity], _ a rest, + a chord
//   s.write(OUT, { loopStep, endStep });
import fs from 'node:fs';
import path from 'node:path';
import { encodeSong, verifySong } from './encode.mjs';

export const BAR = 16; // steps (16ths) in a 4/4 bar

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 'C4' = 60, 'Eb3', 'F#5', 'Bb2' */
export function N(name) {
  const m = /^([A-G])(b|#)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0);
}
/** a chord's notes from names: ch('D3 F3 A3') */
export const ch = (s) => s.trim().split(/\s+/).map(N);

export class Song {
  constructor({ name, tempo, volume = 100 }) {
    this.name = name;
    this.tempo = tempo;
    this.volume = volume;
    this.tracks = [];
  }

  track(name, { kind = 'inst', bank = 0, program = 0, shift = 0, volume = 100, pan = 64, reverb = 20, legato = false, env, vib, bend = 0 } = {}) {
    const t = { name, kind, bank, program, shift, volume, pan, reverb, legato, env, vib, bend, notes: [] };
    this.tracks.push(t);
    return t;
  }

  /** one note: t, d in steps; p the sounding MIDI note (drums / raw: the key index) */
  put(tr, t, d, p, v = 100) {
    if (d <= 0) return;
    tr.notes.push({ t, d, p: tr.kind === 'inst' ? p + tr.shift : p, v: Math.max(1, Math.min(127, Math.round(v))) });
  }

  chord(tr, t, d, notes, v = 100) {
    for (const p of notes) this.put(tr, t, d, p, v);
  }

  /** a line from a string: 'D5:4 F5:2:90 _:2 A4+D5:8' -> returns the step after its end */
  mel(tr, t0, str, { v = 100, tr: transpose = 0, gate = 1 } = {}) {
    let t = t0;
    for (const tok of str.trim().split(/\s+/)) {
      const [n, len, vel] = tok.split(':');
      const d = Number(len);
      if (!Number.isFinite(d)) throw new Error(`bad token ${tok}`);
      if (n !== '_') {
        for (const nn of n.split('+')) this.put(tr, t, Math.max(1, d * gate), N(nn) + transpose, vel ? Number(vel) : v);
      }
      t += d;
    }
    return t;
  }

  /** the song for encodeSong (only tracks with notes) */
  song({ loopStep, endStep }) {
    return { name: this.name, tempo: this.tempo, volume: this.volume, loopStep, endStep, tempos: this.tempos, tracks: this.tracks.filter((t) => t.notes.length) };
  }

  /** encode, write OUT (.m64) and print a line; E64_SONG_JSON=path also writes the song as JSON */
  write(out, { loopStep, endStep }) {
    const song = this.song({ loopStep, endStep });
    const bytes = encodeSong(song);
    verifySong(song, bytes);   // (the bytes play back to exactly these notes)
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, bytes);
    if (process.env.E64_SONG_JSON) fs.writeFileSync(process.env.E64_SONG_JSON, JSON.stringify(song));
    // (seconds from step a to b, through the tempo changes)
    const tmap = [[0, this.tempo], ...(this.tempos || [])].sort((x, y) => x[0] - y[0]);
    const at = (st) => { let sec = 0; for (let i = 0; i < tmap.length; i++) { const a = tmap[i][0], b = i + 1 < tmap.length ? tmap[i + 1][0] : Infinity; if (st <= a) break; sec += ((Math.min(st, b) - a) / 4) * 60 / tmap[i][1]; } return sec; };
    const secs = (a, b) => (b === undefined ? at(a) : at(b) - at(a));
    console.log(`${out}: ${bytes.length} bytes, ${song.tracks.length} channels, ${song.tracks.reduce((a, t) => a + t.notes.length, 0)} notes, `
      + `intro ${secs(loopStep).toFixed(1)} s, loop ${secs(loopStep, endStep).toFixed(1)} s, polyphony max ${polyphony(song)}`);
    return bytes;
  }
}

/** the most notes sounding at once (not counting release tails) */
export function polyphony(song) {
  const ev = [];
  for (const t of song.tracks) for (const n of t.notes) ev.push([n.t, 1], [n.t + n.d, -1]);
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0;
  for (const [, k] of ev) { cur += k; max = Math.max(max, cur); }
  return max;
}
