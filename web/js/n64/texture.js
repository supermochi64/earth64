// Textures: sampling the orthophoto, packing N64 formats (RGBA16, CI8 with its own palette, I8/IA),
// and the procedural textures (facades, trees).

export const rgba5551 = (r, g, b, a = 255) => ((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | (a >= 128 ? 1 : 0);
export const from5551 = (c) => [((c >> 11) & 31) * 255 / 31, ((c >> 6) & 31) * 255 / 31, ((c >> 1) & 31) * 255 / 31, (c & 1) ? 255 : 0];

// An RGBA8 image -> a sampler in image pixel coordinates (box filter of size `fp` pixels when
// shrinking, bilinear when enlarging). Returns [r, g, b] floats.
export function makeSampler(img) {
  const { width: W, height: H, data } = img;
  // summed-area table per channel for box filtering
  const sat = new Float64Array((W + 1) * (H + 1) * 3);
  for (let y = 0; y < H; y++) {
    let r = 0, g = 0, b = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2];
      const o = ((y + 1) * (W + 1) + x + 1) * 3, u = (y * (W + 1) + x + 1) * 3;
      sat[o] = sat[u] + r; sat[o + 1] = sat[u + 1] + g; sat[o + 2] = sat[u + 2] + b;
    }
  }
  const px = (x, y, k) => data[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4 + k];
  const bilinear = (x, y) => {
    x -= 0.5; y -= 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      out[k] = (px(x0, y0, k) * (1 - fx) + px(x0 + 1, y0, k) * fx) * (1 - fy) + (px(x0, y0 + 1, k) * (1 - fx) + px(x0 + 1, y0 + 1, k) * fx) * fy;
    }
    return out;
  };
  const box = (x, y, fp) => {
    // area average over [x - fp/2, x + fp/2] (integer pixel rectangle, clamped)
    let ax = Math.round(x - fp / 2), bx = Math.round(x + fp / 2), ay = Math.round(y - fp / 2), by = Math.round(y + fp / 2);
    ax = Math.max(0, Math.min(W - 1, ax)); ay = Math.max(0, Math.min(H - 1, ay));
    bx = Math.max(ax + 1, Math.min(W, bx)); by = Math.max(ay + 1, Math.min(H, by));
    const n = (bx - ax) * (by - ay);
    const S = (xx, yy, k) => sat[(yy * (W + 1) + xx) * 3 + k];
    return [0, 1, 2].map((k) => (S(bx, by, k) - S(ax, by, k) - S(bx, ay, k) + S(ax, ay, k)) / n);
  };
  return { W, H, sample: (x, y, fp = 1) => (fp > 1.5 ? box(x, y, fp) : bilinear(x, y)) };
}

// ---- palette quantization (median cut + k-means refinement in RGB555) -------------------------

// texels: Float32Array of n*3 (0..255). -> { palette: Uint16Array(256) rgba5551, index: Uint8Array(n) }
export function quantize(texels, n, colors = 256) {
  // unique 15-bit colours with counts
  const counts = new Map();
  const q = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const c = (Math.min(31, Math.round(texels[i * 3] * 31 / 255)) << 10) | (Math.min(31, Math.round(texels[i * 3 + 1] * 31 / 255)) << 5) | Math.min(31, Math.round(texels[i * 3 + 2] * 31 / 255));
    q[i] = c;
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  let centers;
  if (counts.size <= colors) {
    centers = [...counts.keys()].map((c) => [(c >> 10) & 31, (c >> 5) & 31, c & 31]);
  } else {
    const items = [...counts.entries()].map(([c, w]) => ({ r: (c >> 10) & 31, g: (c >> 5) & 31, b: c & 31, w }));
    const mk = (bx) => {
      let tw = 0, best = -1, ch = 'r';
      for (const it of bx) tw += it.w;
      if (bx.length >= 2) {
        for (const c of ['r', 'g', 'b']) {
          let lo = 99, hi = -1;
          for (const it of bx) { if (it[c] < lo) lo = it[c]; if (it[c] > hi) hi = it[c]; }
          const score = (hi - lo) * Math.sqrt(tw);
          if (score > best) { best = score; ch = c; }
        }
      }
      return { bx, tw, score: bx.length >= 2 ? best : -1, ch };
    };
    let boxes = [mk(items)];
    while (boxes.length < colors) {
      let bi = -1, bs = 0;
      for (let i = 0; i < boxes.length; i++) if (boxes[i].score > bs) { bs = boxes[i].score; bi = i; }
      if (bi < 0) break;
      const { bx, tw, ch } = boxes[bi];
      bx.sort((a, b) => a[ch] - b[ch]);
      let acc = 0, cut = 1;
      for (let i = 0; i < bx.length - 1; i++) { acc += bx[i].w; if (acc >= tw / 2) { cut = i + 1; break; } }
      boxes.splice(bi, 1, mk(bx.slice(0, cut)), mk(bx.slice(cut)));
    }
    boxes = boxes.map((b) => b.bx);
    centers = boxes.map((bx) => {
      let r = 0, g = 0, b = 0, w = 0;
      for (const it of bx) { r += it.r * it.w; g += it.g * it.w; b += it.b * it.w; w += it.w; }
      return [r / w, g / w, b / w];
    });
    // two k-means passes over the unique colours
    const uniq = [...counts.entries()];
    for (let pass = 0; pass < 2; pass++) {
      const acc = centers.map(() => [0, 0, 0, 0]);
      for (const [c, w] of uniq) {
        const r = (c >> 10) & 31, g = (c >> 5) & 31, b = c & 31;
        let bi = 0, bd = Infinity;
        for (let k = 0; k < centers.length; k++) {
          const d = (centers[k][0] - r) ** 2 + (centers[k][1] - g) ** 2 + (centers[k][2] - b) ** 2;
          if (d < bd) { bd = d; bi = k; }
        }
        const a = acc[bi]; a[0] += r * w; a[1] += g * w; a[2] += b * w; a[3] += w;
      }
      centers = centers.map((c, k) => (acc[k][3] ? [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]] : c));
    }
    centers = centers.map((c) => c.map((v) => Math.max(0, Math.min(31, Math.round(v)))));
  }
  const palette = new Uint16Array(256);
  centers.forEach(([r, g, b], k) => { palette[k] = (r << 11) | (g << 6) | (b << 1) | 1; });
  const cache = new Map();
  const index = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = q[i];
    let k = cache.get(c);
    if (k === undefined) {
      const r = (c >> 10) & 31, g = (c >> 5) & 31, b = c & 31;
      let bd = Infinity;
      for (let j = 0; j < centers.length; j++) {
        const d = (centers[j][0] - r) ** 2 + (centers[j][1] - g) ** 2 + (centers[j][2] - b) ** 2;
        if (d < bd) { bd = d; k = j; }
      }
      cache.set(c, k);
    }
    index[i] = k;
  }
  return { palette, index, colors: centers.length };
}

// Indices for a palette by error diffusion (Floyd-Steinberg, serpentine): any patch keeps the texels' own mean colour,
// so textures with their own few colours (the near ground's 16-colour sub-tiles) meet their neighbours without a step
// and gradients don't band (A-004: plain nearest colours posterised the photo and showed every sub-tile's edge).
export function ditherIndex(texels, w, h, palette, colors, ERR = 8) {
  const P = [];
  for (let k = 0; k < colors; k++) { const v = palette[k]; P.push([((v >> 11) & 31) * 255 / 31, ((v >> 6) & 31) * 255 / 31, ((v >> 1) & 31) * 255 / 31]); }
  const e = Float32Array.from(texels.subarray(0, w * h * 3));
  const index = new Uint8Array(w * h);
  const add = (i, j, r, g, b, f) => {
    if (i < 0 || i >= w || j >= h) return;
    const o = (j * w + i) * 3;
    e[o] = Math.max(-40, Math.min(295, e[o] + r * f)); e[o + 1] = Math.max(-40, Math.min(295, e[o + 1] + g * f)); e[o + 2] = Math.max(-40, Math.min(295, e[o + 2] + b * f));
  };
  for (let j = 0; j < h; j++) {
    const dir = j & 1 ? -1 : 1;
    for (let n = 0; n < w; n++) {
      const i = dir > 0 ? n : w - 1 - n, o = (j * w + i) * 3;
      let k = 0, bd = Infinity;
      for (let q = 0; q < colors; q++) {
        const d = (P[q][0] - e[o]) ** 2 + (P[q][1] - e[o + 1]) ** 2 + (P[q][2] - e[o + 2]) ** 2;
        if (d < bd) { bd = d; k = q; }
      }
      index[j * w + i] = k;
      // (only small errors spread: bridging a wide gap between two palette colours put dark specks into roads)
      const cl = (v) => Math.max(-ERR, Math.min(ERR, v));
      const r = cl(e[o] - P[k][0]), g = cl(e[o + 1] - P[k][1]), b = cl(e[o + 2] - P[k][2]);
      add(i + dir, j, r, g, b, 7 / 16); add(i - dir, j + 1, r, g, b, 3 / 16); add(i, j + 1, r, g, b, 5 / 16); add(i + dir, j + 1, r, g, b, 1 / 16);
    }
  }
  return index;
}

export function u16be(arr) {
  const out = new Uint8Array(arr.length * 2);
  for (let i = 0; i < arr.length; i++) { out[i * 2] = arr[i] >> 8; out[i * 2 + 1] = arr[i] & 0xFF; }
  return out;
}

// ---- ground tiles -------------------------------------------------------------------------------

// The texture of one ground tile: texel (i, j) samples the photo at image position (u0 + i*du,
// v0 + j*dv) -- texel centres on the tile corners, so neighbouring tiles share their border texels
// (no bilinear seams). fmt 'ci8' (w*h <= 2048) or 'rgba16' (w*h <= 2048).
export function groundTile(sampler, fmt, w, h, u0, v0, du, dv, grade = null) {
  const n = w * h;
  const texels = new Float32Array(n * 3);
  const fp = Math.max(du, dv);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let c = sampler.sample(u0 + i * du, v0 + j * dv, fp);
      if (grade) c = grade(c);
      texels.set(c, (j * w + i) * 3);
    }
  }
  return packTexels(texels, w, h, fmt);
}

export function gradeFn({ saturation = 1.12, contrast = 1.06, gamma = 0.97 } = {}) {
  return ([r, g, b]) => {
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const out = [r, g, b].map((v) => {
      let x = l + (v - l) * saturation;
      x = 128 + (x - 128) * contrast;
      x = 255 * Math.pow(Math.max(0, Math.min(255, x)) / 255, gamma);
      return Math.max(0, Math.min(255, x));
    });
    return out;
  };
}

export function packTexels(texels, w, h, fmt, { dither = false } = {}) {
  const n = w * h;
  if (fmt === 'ci4' && dither) {
    // (error-diffused: see ditherIndex)
    const { palette, colors } = quantize(texels, n, 16);
    const index = ditherIndex(texels, w, h, palette, colors);
    const bytes = new Uint8Array((n + 1) >> 1);
    for (let i = 0; i < n; i++) bytes[i >> 1] |= (index[i] & 15) << ((i & 1) ? 0 : 4);
    return { fmt, w, h, bytes, palette: u16be(palette.subarray(0, 16)) };
  }
  if (fmt === 'ci8') {
    const { palette, index } = quantize(texels, n, 256);
    return { fmt, w, h, bytes: index, palette: u16be(palette) };
  }
  if (fmt === 'ci4') {
    // 16 colours, two texels per byte (the even texel in the high nibble), a 16-entry palette
    const { palette, index } = quantize(texels, n, 16);
    const bytes = new Uint8Array((n + 1) >> 1);
    for (let i = 0; i < n; i++) bytes[i >> 1] |= (index[i] & 15) << ((i & 1) ? 0 : 4);
    return { fmt, w, h, bytes, palette: u16be(palette.subarray(0, 16)) };
  }
  const v = new Uint16Array(n);
  for (let i = 0; i < n; i++) v[i] = rgba5551(texels[i * 3], texels[i * 3 + 1], texels[i * 3 + 2], 255);
  return { fmt: 'rgba16', w, h, bytes: u16be(v) };
}

// decodes a packed texture back to RGBA8 (for tests and previews)
export function unpack(t) {
  const out = new Uint8ClampedArray(t.w * t.h * 4);
  for (let i = 0; i < t.w * t.h; i++) {
    let c;
    if (t.fmt === 'ci8') { const k = t.bytes[i]; c = (t.palette[k * 2] << 8) | t.palette[k * 2 + 1]; }
    else if (t.fmt === 'ci4') { const k = (t.bytes[i >> 1] >> ((i & 1) ? 0 : 4)) & 15; c = (t.palette[k * 2] << 8) | t.palette[k * 2 + 1]; }
    else if (t.fmt === 'rgba16') c = (t.bytes[i * 2] << 8) | t.bytes[i * 2 + 1];
    else if (t.fmt === 'i8') { out.set([t.bytes[i], t.bytes[i], t.bytes[i], 255], i * 4); continue; }
    else if (t.fmt === 'ia16') { out.set([t.bytes[i * 2], t.bytes[i * 2], t.bytes[i * 2], t.bytes[i * 2 + 1]], i * 4); continue; }
    out.set(from5551(c), i * 4);
  }
  return out;
}

// ---- procedural textures ------------------------------------------------------------------------

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// Facade: one floor tall, two window bays wide (w x h texels, RGBA16, near-white so the vertex colour
// tints it). Styles: 0 office (glass grid), 1 residential (small windows), 2 old town (tall framed
// windows), 3 stone (church: ashlar blocks, one tall arched window), 4 warehouse (brick courses, small
// paired windows), 5 blank (garages, sheds: plaster and a plinth line).
export const FACADE_STYLES = 6;
export function facadeTexture(style, w = 32, h = 32, seed = 1) {
  const r = rng(seed * 7919 + style * 104729);
  const tex = new Float32Array(w * h * 3);
  const set = (x, y, c) => { if (x >= 0 && y >= 0 && x < w && y < h) tex.set(c, (y * w + x) * 3); };
  const wall = style === 3 ? [226, 222, 214] : style === 4 ? [236, 226, 218] : [238, 234, 226];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = (r() - 0.5) * 10;
    if (style === 3 && (y % 8 === 7 || (x + (Math.floor(y / 8) % 2) * 6) % 12 === 0)) n -= 34; // ashlar joints
    if (style === 4 && (y % 4 === 3 || (x + (Math.floor(y / 4) % 2) * 4) % 8 === 0)) n -= 26;  // brick courses
    set(x, y, wall.map((v) => v + n));
  }
  const glassAt = (x, y, x0, y0, y1, dark = 1) => {
    const t = (y - y0) / Math.max(1, y1 - y0);
    let g = [60 + 34 * t, 76 + 34 * t, 98 + 34 * t].map((v) => v * dark);
    if ((x + y) % 9 === 0) g = g.map((v) => v + 22);
    return g;
  };
  const bays = 2, bw = w / bays;
  if (style <= 2) {
    const win = style === 0 ? { x0: 2, x1: bw - 2, y0: 5, y1: h - 4 } : style === 1 ? { x0: 4, x1: bw - 4, y0: 9, y1: h - 8 } : { x0: 5, x1: bw - 5, y0: 6, y1: h - 5 };
    for (let b = 0; b < bays; b++) {
      for (let y = win.y0; y < win.y1; y++) for (let x = win.x0; x < win.x1; x++) {
        const frame = style !== 0 && (x === win.x0 || x === win.x1 - 1 || y === win.y0 || y === win.y1 - 1 || (style === 2 && x === Math.floor((win.x0 + win.x1) / 2)));
        set(b * bw + x, y, frame ? [250, 248, 240] : glassAt(x, y, win.x0, win.y0, win.y1, style === 0 ? 1.15 : 0.95));
      }
      for (let x = win.x0 - 1; x <= win.x1; x++) set(b * bw + x, Math.min(h - 1, win.y1), [200, 196, 188]);
      if (style === 2) for (let x = win.x0 - 1; x <= win.x1; x++) set(b * bw + x, win.y0 - 2, [212, 208, 198]); // lintel
    }
    for (let x = 0; x < w; x++) { set(x, h - 1, [196, 192, 186]); if (style === 0) set(x, h - 2, [210, 206, 200]); }
  } else if (style === 3) {
    // one tall arched window in the middle of the tile
    const cx = w / 2, x0 = cx - 4, x1 = cx + 4, y0 = 5, y1 = h - 3;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const arch = y < y0 + 4 ? Math.hypot(x + 0.5 - cx, y + 0.5 - (y0 + 4)) <= 4 : true;
      if (!arch) continue;
      set(x, y, (x === cx - 1 || x === cx) && y > y0 + 4 ? [170, 166, 158] : [70, 74, 96].map((v) => v + (y - y0) * 1.2));
    }
  } else if (style === 4) {
    for (let b = 0; b < bays; b++) {
      for (let y = 10; y < h - 9; y++) for (let x = 4; x < bw - 4; x++) {
        const frame = x === 4 || x === bw - 5 || y === 10 || y === h - 10 || x === bw / 2;
        set(b * bw + x, y, frame ? [232, 230, 224] : glassAt(x, y, 10, 10, h - 9, 0.85));
      }
      for (let x = 3; x < bw - 3; x++) set(b * bw + x, 9, [190, 180, 170]);
    }
  } else {
    for (let x = 0; x < w; x++) { set(x, h - 1, [180, 176, 170]); set(x, h - 2, [196, 192, 186]); }
  }
  return packTexels(tex, w, h, 'rgba16');
}

// A tree crown sprite (RGBA16 with 1-bit alpha), w x h, trunk at the bottom centre.
export function treeTexture(w = 32, h = 64, seed = 3, conifer = false) {
  const r = rng(seed);
  const n = w * h;
  const v = new Uint16Array(n);
  const blobs = [];
  if (conifer) {
    for (let k = 0; k < 40; k++) {
      const t = r();
      const y = h * 0.08 + t * h * 0.72;
      const halfw = (w * 0.45) * (y - h * 0.05) / (h * 0.8);
      blobs.push([w / 2 + (r() - 0.5) * 2 * halfw, y, 2.5 + r() * 3]);
    }
  } else {
    for (let k = 0; k < 60; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * w * 0.38;
      blobs.push([w / 2 + Math.cos(a) * d, h * 0.38 + Math.sin(a) * d * 1.15, 3 + r() * 4]);
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let inside = false, shade = 0;
    for (const [bx, by, br] of blobs) {
      const d = Math.hypot(x + 0.5 - bx, y + 0.5 - by);
      if (d < br) { inside = true; shade = Math.max(shade, 1 - d / br + (by < h * 0.35 ? 0.15 : 0)); }
    }
    const trunk = Math.abs(x + 0.5 - w / 2) < w * 0.06 && y > h * (conifer ? 0.75 : 0.6);
    let c = [0, 0, 0, 0];
    if (inside) {
      const l = 0.55 + 0.45 * shade + (r() - 0.5) * 0.12 - (y / h) * 0.2;
      c = conifer ? [40 * l, 92 * l, 48 * l, 255] : [62 * l, 128 * l, 44 * l, 255];
    } else if (trunk) c = [96, 70, 48, 255];
    v[y * w + x] = rgba5551(...c.map((q) => Math.max(0, Math.min(255, q))));
  }
  return { fmt: 'rgba16', w, h, bytes: u16be(v) };
}
