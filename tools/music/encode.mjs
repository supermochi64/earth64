// Songs -> the game's sequence format (.m64), played by SM64's own sequence player with a vanilla instrument bank.
// Ported from Studio 64's encoder (web/js/music.js encodeSong) with one addition: an intro that plays once, then
// the rest loops for ever (`loopStep`).
//
//   song = { tempo, volume, loopStep, endStep, tracks: [{ kind: 'inst'|'drums'|'raw', program, volume, pan, reverb,
//            legato, bank, env, vib, notes: [{ t, d, p, v }] }] }
//            t, d in 16th steps (fractions in 1/12ths are exact: 48 ticks a beat); p: MIDI note (drums: the kit's
//            index; 'raw': the bank instrument's own key index, 39 = middle C, for the drum-like instruments whose
//            sample depends on the key)
//   bank: the index in the sequence's bank list (sound/sequences.json; chan_setbank), default 0
//   env: { points: [[delay, level], ...], release } -- the channel's own envelope (chan_setenvelope, stored in the
//        sequence), replacing the instrument's; release (chan_setdecayrelease) alone also works
//   vib: [extent, rate] (chan_setvibratoextent / rate) -- a slow vibrato for held notes
//   bend: a fixed detune of the whole channel (chan_pitchbend, US: 2^(bend/127), so 1 = +9.4 cents) -- a second
//        organ a few cents off the first beats against it
//   song.tempos: optional [[step, bpm], ...] -- tempo changes (accelerandos) on the sequence's own script; the
//        loop starts at the tempo in force at loopStep. The channels count ticks, so they stay in step whatever
//        the tempo does.
//   encodeSong(song) -> Uint8Array
export const TICKS_PER_BEAT = 48;   // the sequence player's resolution
const STEP = TICKS_PER_BEAT / 4;    // a 16th
const MAX_VOICES = 4;               // layers per channel

const varLen = (n) => {
  n = Math.max(0, Math.min(0x7fff, Math.round(n)));
  return n >= 0x80 ? [0x80 | (n >> 8), n & 0xff] : [n];
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// a track's notes in voices that never overlap (one layer each)
function voicesOf(notes) {
  const voices = [];
  for (const n of [...notes].sort((a, b) => a.t - b.t || b.p - a.p)) {
    const v = voices.find((vv) => vv.end <= n.t);
    if (v) { v.notes.push(n); v.end = n.t + n.d; } else voices.push({ notes: [n], end: n.t + n.d });
  }
  return voices.map((v) => v.notes);
}

export function encodeSong(song) {
  const loopT = song.loopStep * STEP, endT = song.endStep * STEP;
  const out = [], fix = [], at = {};
  const emit = (...b) => { for (const x of b) out.push(x & 0xff); };
  const ref = (label) => { fix.push({ pos: out.length, label }); out.push(0, 0); };
  // per track: the intro's voices and the loop's voices (times from their part's start)
  const parts = song.tracks.filter((t) => t.notes.length).map((t) => {
    for (const n of t.notes) {
      if (n.t < song.loopStep && n.t + n.d > song.loopStep) throw new Error(`a note crosses the loop point: ${JSON.stringify(n)}`);
      if (n.t + n.d > song.endStep) throw new Error(`a note past the end: ${JSON.stringify(n)}`);
    }
    const intro = voicesOf(t.notes.filter((n) => n.t < song.loopStep));
    const loop = voicesOf(t.notes.filter((n) => n.t >= song.loopStep).map((n) => ({ ...n, t: n.t - song.loopStep })));
    if (intro.length > MAX_VOICES || loop.length > MAX_VOICES) throw new Error(`track ${t.name}: more than ${MAX_VOICES} notes at once`);
    return { t, intro, loop };
  });
  if (parts.length > 16) throw new Error('more than 16 channels');

  const mask = parts.reduce((m, _, i) => m | (1 << i), 0);
  emit(0xd3, 0x80);                    // seq_setmutebhv
  emit(0xd7, mask >> 8, mask);         // seq_initchannels
  parts.forEach((_, i) => { emit(0x90 + i); ref(`ch${i}`); });
  emit(0xdd, clamp(Math.round(song.tempo), 20, 255)); // seq_settempo
  emit(0xdb, clamp(song.volume ?? 100, 0, 127));      // seq_setvol
  const tempos = (song.tempos || []).map(([st, bpm]) => [st * STEP, clamp(Math.round(bpm), 20, 255)]).sort((a, b) => a[0] - b[0]);
  if (!tempos.length) {
    at.wait = out.length;
    emit(0xfd, ...varLen(0x7fff)); emit(0xfb); ref('wait'); // the channels run themselves
  } else {
    // the sequence script keeps time with the channels: the intro's tempo changes, then the loop's, and round again
    const waitTo = (from, to) => { for (let left = to - from; left > 0; left -= 0x7fff) emit(0xfd, ...varLen(Math.min(left, 0x7fff))); };
    let now = 0;
    for (const [t, bpm] of tempos) if (t > 0 && t < loopT) { waitTo(now, t); emit(0xdd, bpm); now = t; }
    waitTo(now, loopT);
    const atLoop = [song.tempo, ...tempos.filter(([t]) => t <= loopT).map(([, b]) => b)].pop();
    at.wait = out.length;
    emit(0xdd, clamp(Math.round(atLoop), 20, 255));
    now = loopT;
    for (const [t, bpm] of tempos) if (t > loopT && t < endT) { waitTo(now, t); emit(0xdd, bpm); now = t; }
    waitTo(now, endT);
    emit(0xfb); ref('wait');
  }

  parts.forEach(({ t, intro, loop }, i) => {
    at[`ch${i}`] = out.length;
    emit(0xc4);                                            // chan_largenoteson
    if (t.bank) emit(0xc6, t.bank);                        // chan_setbank (an index in the sequence's bank list)
    emit(0xc1, t.kind === 'drums' ? 0x7f : t.program);     // chan_setinstr (0x7f: the drum kit)
    if (t.env?.points) { emit(0xda); ref(`env${i}`); }     // chan_setenvelope (after setinstr, which sets the instrument's)
    if (t.env?.release) emit(0xd9, clamp(t.env.release, 1, 255)); // chan_setdecayrelease
    if (t.vib) { emit(0xd8, clamp(t.vib[0], 0, 255)); emit(0xd7, clamp(t.vib[1], 0, 255)); }
    if (t.bend) emit(0xd3, clamp(t.bend, -127, 127));      // chan_pitchbend (s8)
    emit(0xdf, clamp(t.volume ?? 100, 0, 127));            // chan_setvol
    emit(0xdd, clamp(t.pan ?? 64, 0, 127));                // chan_setpan
    emit(0xd4, clamp(t.reverb ?? 20, 0, 127));             // chan_setreverb
    if (loopT > 0) {
      intro.forEach((_, k) => { emit(0x90 + k); ref(`in${i}_${k}`); });
      // (the delay a varLen of at most 0x7fff ticks: long intros in pieces)
      for (let left = loopT; left > 0; left -= 0x7fff) emit(0xfd, ...varLen(Math.min(left, 0x7fff)));
    }
    at[`loop${i}`] = out.length;
    loop.forEach((_, k) => { emit(0x90 + k); ref(`ly${i}_${k}`); }); // chan_setlayer
    for (let left = endT - loopT; left > 0; left -= 0x7fff) emit(0xfd, ...varLen(Math.min(left, 0x7fff)));
    emit(0xfb); ref(`loop${i}`);
  });

  // ---- the layers. Each voice becomes commands (layer_note1: key | 0x40, length, velocity -- it sounds to its end;
  // layer_delay; layer_transpose), cut into bar-long chunks where a command starts on a bar line. Identical chunks in
  // a row become a layer_loop; a chunk used again anywhere in the song becomes a subroutine (layer_call), so drum
  // patterns and repeated bars cost a few bytes each.
  const BAR_T = (song.barSteps ?? 16) * STEP;
  const chunksOf = (t, voice) => {
    const oneShot = t.kind === 'drums' || t.kind === 'raw';
    const chunks = [];
    let cur = { bytes: [], trans: 0 }, time = 0, trans = 0;
    const cut = () => { if (cur.bytes.length) chunks.push(cur); cur = { bytes: [], trans }; };
    const delay = (to) => {
      while (time < to) {                       // (a rest is split on the bar lines)
        const next = Math.min(to, (Math.floor(time / BAR_T) + 1) * BAR_T);
        if (time % BAR_T === 0) cut();
        cur.bytes.push(0xc0, ...varLen(next - time));
        time = next;
      }
    };
    voice.forEach((n, k) => {
      const start = n.t * STEP;
      let dur = Math.max(1, Math.round(n.d * STEP));
      if (oneShot) {                            // (a drum's sample ends by itself: fill the gap up to the next note or bar line)
        const nextT = k + 1 < voice.length ? voice[k + 1].t * STEP : Infinity;
        dur = Math.max(dur, Math.min(nextT, (Math.floor(start / BAR_T) + 1) * BAR_T) - start);
      }
      delay(start);
      if (time % BAR_T === 0) cut();
      const idx = t.kind === 'drums' ? clamp(n.p, 0, 63) : t.kind === 'raw' ? n.p : n.p - 21; // (39 = middle C)
      let tr = trans;
      if (idx - tr < 0 || idx - tr > 63) tr = idx < 0 ? -12 * Math.ceil(-idx / 12) : idx > 63 ? 12 * Math.ceil((idx - 63) / 12) : 0;
      if (tr !== trans) { cur.bytes.push(0xc2, tr & 0xff); trans = tr; }  // layer_transpose
      cur.bytes.push(0x40 | clamp(idx - trans, 0, 63), ...varLen(dur), clamp(n.v ?? 100, 1, 127)); // layer_note1
      time = start + dur;
    });
    cut();
    return chunks.map((c) => ({ ...c, key: `${c.trans}:${c.bytes.join(',')}` }));
  };
  const layers = [];
  parts.forEach(({ t, intro, loop }, i) => {
    intro.forEach((v, k) => layers.push({ label: `in${i}_${k}`, t, chunks: chunksOf(t, v) }));
    loop.forEach((v, k) => layers.push({ label: `ly${i}_${k}`, t, chunks: chunksOf(t, v) }));
  });
  // runs of the same chunk, then how often each chunk is used (a run counts once)
  const uses = new Map();
  for (const L of layers) {
    L.items = [];
    for (const c of L.chunks) {
      const last = L.items[L.items.length - 1];
      if (last && last.c.key === c.key && last.n < 255) last.n++;
      else L.items.push({ c, n: 1 });
    }
    for (const it of L.items) uses.set(it.c.key, (uses.get(it.c.key) || 0) + 1);
  }
  const subs = new Map();
  for (const L of layers) {
    at[L.label] = out.length;
    if (L.t.legato) emit(0xc4);
    for (const { c, n } of L.items) {
      const shared = uses.get(c.key) > 1 && c.bytes.length > 4;
      const body = () => {
        if (shared) {
          if (!subs.has(c.key)) subs.set(c.key, { label: `sub${subs.size}`, bytes: c.bytes });
          emit(0xfc); ref(subs.get(c.key).label);        // layer_call
        } else emit(...c.bytes);
      };
      if (n > 1 && (shared || c.bytes.length * n > c.bytes.length + 3)) {
        emit(0xf8, n); body(); emit(0xf7);               // layer_loop n ... layer_loopend
      } else for (let k = 0; k < n; k++) body();
    }
    emit(0xff); // layer_end
  }
  for (const sub of subs.values()) { at[sub.label] = out.length; emit(...sub.bytes, 0xff); }
  // the channels' envelopes: s16 (delay, level) pairs ending in "hang" (-1, 0), 2-byte aligned (read as s16)
  parts.forEach(({ t }, i) => {
    if (!t.env?.points) return;
    if (out.length & 1) out.push(0);
    at[`env${i}`] = out.length;
    for (const [d, l] of [...t.env.points, [-1, 0]]) emit((d >> 8) & 0xff, d & 0xff, (l >> 8) & 0xff, l & 0xff);
  });
  for (const f of fix) {
    const a = at[f.label];
    if (a === undefined) throw new Error(`no label ${f.label}`);
    out[f.pos] = a >> 8; out[f.pos + 1] = a & 0xff;
  }
  return new Uint8Array(out);
}

// ---- a check: play the sequence's channel and layer scripts back (one pass: the intro, then the loop once) and
// compare every note with the song's. Throws on any difference. (lib.mjs runs it on every song it writes.)
export function verifySong(song, bytes) {
  const rd = (p) => bytes[p];
  const varAt = (p) => (bytes[p] & 0x80 ? [((bytes[p] & 0x7f) << 8) | bytes[p + 1], p + 2] : [bytes[p], p + 1]);
  const u16 = (p) => (bytes[p] << 8) | bytes[p + 1];
  // the sequence header: the channels' scripts
  let p = 0;
  const chans = [];
  for (;;) {
    const c = rd(p);
    if (c === 0xd3) p += 2;
    else if (c === 0xd7) p += 3;
    else if ((c & 0xf0) === 0x90) { chans[c & 0xf] = u16(p + 1); p += 3; }
    else if (c === 0xdd || c === 0xdb) p += 2;
    else break;
  }
  const got = chans.map(() => []);
  const playLayer = (ch, addr, t0) => {
    let pc = addr, t = t0, trans = 0;
    const stack = [];
    for (let guard = 0; guard < 200000; guard++) {
      const c = rd(pc++);
      if (c === 0xff) { if (!stack.length) return; const f = stack.pop(); pc = f.ret; continue; }
      if (c === 0xfc) { stack.push({ ret: pc + 2 }); pc = u16(pc); continue; }
      if (c === 0xf8) { stack.push({ loop: pc + 1, n: rd(pc) }); pc += 1; continue; }
      if (c === 0xf7) { const f = stack[stack.length - 1]; if (--f.n > 0) pc = f.loop; else stack.pop(); continue; }
      if (c === 0xc4 || c === 0xc5) continue;
      if (c === 0xc2) { trans = (rd(pc++) << 24) >> 24; continue; }
      if (c === 0xc0) { const [d, q] = varAt(pc); pc = q; t += d; continue; }
      if ((c & 0xc0) === 0x40) { const [d, q] = varAt(pc); const v = rd(q); pc = q + 1; got[ch].push({ t, k: (c & 0x3f) + trans, v, d }); t += d; continue; }
      throw new Error(`verify: layer opcode 0x${c.toString(16)} at ${pc - 1}`);
    }
    throw new Error('verify: a layer never ends');
  };
  chans.forEach((addr, ch) => {
    let pc = addr, t = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const c = rd(pc++);
      if (c === 0xfb) return;  // the loop's jump: one pass is enough
      if (c === 0xc4) continue;
      if (c === 0xc6 || c === 0xc1 || c === 0xd9 || c === 0xd8 || c === 0xd7 || c === 0xdf || c === 0xdd || c === 0xd4 || c === 0xd3) { pc++; continue; }
      if (c === 0xda) { pc += 2; continue; }
      if ((c & 0xf0) === 0x90) { playLayer(ch, u16(pc), t); pc += 2; continue; }
      if (c === 0xfd) { const [d, q] = varAt(pc); pc = q; t += d; continue; }
      throw new Error(`verify: channel opcode 0x${c.toString(16)} at ${pc - 1}`);
    }
  });
  const tracks = song.tracks.filter((t) => t.notes.length);
  tracks.forEach((tr, ch) => {
    const oneShot = tr.kind === 'drums' || tr.kind === 'raw';
    const want = tr.notes.map((n) => ({ t: Math.round(n.t * STEP), k: tr.kind === 'drums' ? clamp(n.p, 0, 63) : tr.kind === 'raw' ? n.p : n.p - 21, v: clamp(n.v ?? 100, 1, 127), d: Math.max(1, Math.round(n.d * STEP)) }));
    const key = (n) => `${n.t}/${n.k}/${n.v}` + (oneShot ? '' : `/${n.d}`);
    const a = want.map(key).sort(), b = got[ch].map(key).sort();
    if (a.length !== b.length || a.some((x, i) => x !== b[i])) {
      const missing = a.filter((x) => !b.includes(x)).slice(0, 5), extra = b.filter((x) => !a.includes(x)).slice(0, 5);
      throw new Error(`verify: track ${tr.name}: ${a.length} notes wanted, ${b.length} played; missing ${missing}; extra ${extra}`);
    }
  });
  return true;
}
