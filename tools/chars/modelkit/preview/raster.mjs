// A small software rasteriser for the character previews, close to how the N64 draws Mario: back faces culled,
// z-buffer, Gouraud shading from one directional light fixed to the camera (SM64's 0x28,0x28,0x28 light: ambient
// half the material colour + full diffuse), textures blended over the shade by their alpha (G_CC_BLENDRGBFADEA),
// bilinear filtering. Supersampled for clean edges. qa: back faces paint magenta (holes / flipped triangles show).

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function makeCamera({ eye, target, up = [0, 1, 0], fov = 30, ortho = 0, w, h }) {
  const f = norm(sub(target, eye)), r = norm(cross(f, up)), u = cross(r, f);
  const k = 1 / Math.tan((fov * Math.PI) / 360);
  return {
    w, h, eye, r, u, f,
    toView: (p) => { const d = sub(p, eye); return [dot(d, r), dot(d, u), dot(d, f)]; },
    dirView: (n) => [dot(n, r), dot(n, u), dot(n, f)],
    project: (v) => {
      // v: view space (x right, y up, z forward); returns screen x, y, depth
      const s = Math.min(w, h) / 2;
      if (ortho) return [w / 2 + (v[0] / ortho) * s, h / 2 - (v[1] / ortho) * s, v[2]];
      return [w / 2 + (v[0] * k / v[2]) * s, h / 2 - (v[1] * k / v[2]) * s, v[2]];
    },
  };
}

const LIGHT = norm([1, 1, -1]);   // view space: from the camera's upper right, towards the scene (+z = into the screen)

export class Raster {
  constructor(w, h, ss = 2, bg = [0.55, 0.7, 0.9]) {
    this.W = w; this.H = h; this.ss = ss; this.w = w * ss; this.h = h * ss;
    this.col = new Float32Array(this.w * this.h * 3); this.z = new Float32Array(this.w * this.h).fill(Infinity);
    this.mask = new Uint8Array(this.w * this.h);   // 1 = front face, 2 = back face (qa)
    for (let i = 0; i < this.w * this.h; i++) this.col.set(bg, i * 3);
  }
  /** tris: { p:[3][3], n:[3][3]|null, c:[3][3], uv:[3][2]|null, tex:{w,h,data}|null } in world space */
  /** spec: { eye, target, up, fov, ortho } */
  draw(tris, spec, { qa = false, lightScale = 1 } = {}) {
    const { w, h } = this;
    const cam = makeCamera({ ...spec, w, h }); cam.ortho = spec.ortho || 0;
    // qa: front faces first, then back faces. A back face paints magenta only where the game (which culls it) would
    // show the background or something more than HOLE units behind it: a real hole, not a fold in front of the skin
    const HOLE = 25;
    for (const pass of qa ? [0, 1] : [0]) for (const t of tris) {
      const V = t.p.map((p) => cam.toView(p));
      if (V.some((v) => !cam.ortho && v[2] < 1)) continue;
      const S = V.map((v) => cam.project(v));
      const area = (S[1][0] - S[0][0]) * (S[2][1] - S[0][1]) - (S[2][0] - S[0][0]) * (S[1][1] - S[0][1]);
      const back = area > 0;   // screen y down: counter-clockwise (front) has negative area
      if (back && !qa) continue;
      if (qa && back !== (pass === 1)) continue;
      if (Math.abs(area) < 1e-9) continue;
      // per-vertex shade
      const sh = [0, 1, 2].map((i) => {
        const c = t.c[i];
        if (back) return [1, 0, 1];
        if (!t.n) return c;
        const n = cam.dirView(t.n[i]);
        const d = Math.max(0, -dot(n, LIGHT)) * lightScale;
        return [Math.min(1, c[0] * (0.5 + d)), Math.min(1, c[1] * (0.5 + d)), Math.min(1, c[2] * (0.5 + d))];
      });
      const minx = Math.max(0, Math.floor(Math.min(S[0][0], S[1][0], S[2][0]))), maxx = Math.min(w - 1, Math.ceil(Math.max(S[0][0], S[1][0], S[2][0])));
      const miny = Math.max(0, Math.floor(Math.min(S[0][1], S[1][1], S[2][1]))), maxy = Math.min(h - 1, Math.ceil(Math.max(S[0][1], S[1][1], S[2][1])));
      const iz = S.map((s) => (cam.ortho ? 1 : 1 / s[2]));
      for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
        const px = x + 0.5, py = y + 0.5;
        let b0 = (S[1][0] - px) * (S[2][1] - py) - (S[2][0] - px) * (S[1][1] - py);
        let b1 = (S[2][0] - px) * (S[0][1] - py) - (S[0][0] - px) * (S[2][1] - py);
        let b2 = (S[0][0] - px) * (S[1][1] - py) - (S[1][0] - px) * (S[0][1] - py);
        if (area < 0) { b0 = -b0; b1 = -b1; b2 = -b2; }
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
        const A = Math.abs(area); b0 /= A; b1 /= A; b2 /= A;
        // perspective-correct weights
        let q0 = b0 * iz[0], q1 = b1 * iz[1], q2 = b2 * iz[2]; const qs = q0 + q1 + q2; q0 /= qs; q1 /= qs; q2 /= qs;
        const z = q0 * S[0][2] + q1 * S[1][2] + q2 * S[2][2];
        const k = y * w + x;
        if (back ? (this.mask[k] === 1 ? z > this.z[k] - HOLE : z >= this.z[k]) : z >= this.z[k]) continue;
        let r = q0 * sh[0][0] + q1 * sh[1][0] + q2 * sh[2][0], g = q0 * sh[0][1] + q1 * sh[1][1] + q2 * sh[2][1], bb = q0 * sh[0][2] + q1 * sh[1][2] + q2 * sh[2][2];
        if (t.tex && t.uv && !back) {
          const u = q0 * t.uv[0][0] + q1 * t.uv[1][0] + q2 * t.uv[2][0], v = q0 * t.uv[0][1] + q1 * t.uv[1][1] + q2 * t.uv[2][1];
          const tx = sampleTex(t.tex, u, v);
          if (t.mod) { r *= tx[0]; g *= tx[1]; bb *= tx[2]; }   // G_CC_MODULATERGB: texel x shade (our faces)
          else { r = tx[0] * tx[3] + r * (1 - tx[3]); g = tx[1] * tx[3] + g * (1 - tx[3]); bb = tx[2] * tx[3] + bb * (1 - tx[3]); }
        }
        this.z[k] = z; this.mask[k] = back ? 2 : 1; if (this.tri) this.tri[k] = t;
        this.col[k * 3] = r; this.col[k * 3 + 1] = g; this.col[k * 3 + 2] = bb;
      }
    }
  }
  /** draw a flat ground disc / shadow helper is left to the caller; returns RGBA8 at the final size */
  rgba() {
    const { W, H, ss, w } = this, out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const k = ((y * ss + j) * w + x * ss + i) * 3; r += this.col[k]; g += this.col[k + 1]; b += this.col[k + 2]; }
      const n = ss * ss, o = (y * W + x) * 4;
      out[o] = Math.min(255, Math.round((r / n) * 255)); out[o + 1] = Math.min(255, Math.round((g / n) * 255)); out[o + 2] = Math.min(255, Math.round((b / n) * 255)); out[o + 3] = 255;
    }
    return out;
  }
  backPixels() { let n = 0; for (const m of this.mask) if (m === 2) n++; return n / (this.ss * this.ss); }
}

function sampleTex(tex, u, v) {
  // texel centres at +0.5; clamp (G_TX_CLAMP)
  const fu = Math.min(tex.w - 1, Math.max(0, u - 0.5)), fv = Math.min(tex.h - 1, Math.max(0, v - 0.5));
  const x0 = Math.floor(fu), y0 = Math.floor(fv), x1 = Math.min(tex.w - 1, x0 + 1), y1 = Math.min(tex.h - 1, y0 + 1), ax = fu - x0, ay = fv - y0;
  const o = [0, 0, 0, 0];
  for (const [x, y, wgt] of [[x0, y0, (1 - ax) * (1 - ay)], [x1, y0, ax * (1 - ay)], [x0, y1, (1 - ax) * ay], [x1, y1, ax * ay]]) {
    const k = (y * tex.w + x) * 4;
    for (let c = 0; c < 4; c++) o[c] += (Math.round((tex.data[k + c] / 255) * 31) / 31) * wgt;   // RGBA16 precision
  }
  return o;
}
