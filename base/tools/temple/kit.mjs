// The temple easter egg's modelling kit (docs/knowledge/engineering/temple.md): rooms and objects are modelled in
// metres with the landmark builder's Model (tools/landmarks/lib: shapes, procedural textures), lit by baking
// (ambient from above / below, point lights, local AO) into the vertex colours, and written out as C for the base:
// textures, Vtx, F3DEX2 display lists per layer and SM64 collision. 1 m = 100 units (SM64 scale: Mario ~1.6 m).
import { Model, v3, norm } from '../../../tools/landmarks/lib/mesh.mjs';
import { pack } from '../../../tools/landmarks/lib/tex.mjs';
import { makeVoxels, aoAt } from '../../../tools/landmarks/lib/ao.mjs';
import { unpack } from '../../../web/js/n64/texture.js';

export const U = 100;           // units per metre
const LAYER_NUM = { opaque: 1, decal: 2, alpha: 4, xlu: 5, xludecal: 6 };

export class Room extends Model {
  constructor(name, opts = {}) {
    super({ id: name, maxEdge: { near: 0 } }, 'near');
    this.name = name;
    this.lights = [];
    this.ambTop = opts.ambTop || [0.35, 0.35, 0.4];
    this.ambBottom = opts.ambBottom || [0.2, 0.18, 0.16];
    this.aoDist = opts.aoDist ?? 1.6;
    this.aoMin = opts.aoMin ?? 0.35;
    this.fog = opts.fog || null;         // { color: [r, g, b], near: 0..1000, far }
    this.anchors = {};
    this.colTypes = { lava: 0x01, death: 0x0A, slip: 0x14, hard: 0x30, nocam: 0x76, ...(opts.colTypes || {}) };
    this.curPart = null;
    this.parts = [];
    this.neutral = !!opts.neutral;       // objects: a studio light instead of the room's
  }
  // a material, with defaults for the temple: { tex, texM, color, layer, cull, emit (unlit), alpha (vertex alpha),
  // dyn (a prim colour group: emissive colour x PRIM), ao (false: no AO), lum (light gain) }
  mat(name, def = {}) { return super.mat(name, { ao: true, ...def }); }
  // (Model has rotateY; these too: +deg tips +y towards +z (X), +x towards +y (Z))
  rotateX(deg) { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return this.mulBy([1, 0, 0, 0, c, -s, 0, s, c, 0, 0, 0]); }
  rotateZ(deg) { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return this.mulBy([c, -s, 0, s, c, 0, 0, 0, 1, 0, 0, 0]); }
  mulBy(B) {
    const A = this.M, r = new Array(12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
    for (let i = 0; i < 3; i++) r[9 + i] = A[i * 3] * B[9] + A[i * 3 + 1] * B[10] + A[i * 3 + 2] * B[11] + A[9 + i];
    this.M = r; return this;
  }
  part(name) { this.curPart = name; if (!this.parts.includes(name)) this.parts.push(name); return this; }
  tri(mat, a, b, c, o) { const n0 = this.tris.length; super.tri(mat, a, b, c, o); for (let i = n0; i < this.tris.length; i++) this.tris[i].part = this.curPart; }
  light(p, c, r, { spec = 1 } = {}) { this.lights.push({ p: this.P(p), c, r, spec }); return this; }
  anchor(name, p, yaw = 0) { this.anchors[name] = { p: this.P(p), yaw }; return this; }

  // a planar quad split nu x nv (for baked light pools); p0 p1 p2 p3 CCW from the front; uv metres along the edges
  gquad(mat, p0, p1, p2, p3, nu = 1, nv = 1, { c = null, uv0 = [0, 0] } = {}) {
    const L = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const W = L(p0, p1), H = L(p0, p3);
    const at = (u, v) => {
      const a = v3.lerp(p0, p1, u), b = v3.lerp(p3, p2, u);
      return v3.lerp(a, b, v);
    };
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u0 = i / nu, u1 = (i + 1) / nu, w0 = j / nv, w1 = (j + 1) / nv;
      const P = [at(u0, w0), at(u1, w0), at(u1, w1), at(u0, w1)];
      const UV = [[u0, w0], [u1, w0], [u1, w1], [u0, w1]].map(([u, w]) => [uv0[0] + u * W, uv0[1] + (1 - w) * H]);
      this.quad(mat, P[0], P[1], P[2], P[3], { uv: UV, c });
    }
  }
  // a floor rectangle (faces up) x0..x1, z0..z1 at y, split by cell metres; uv = (x, z)
  floorRect(mat, x0, z0, x1, z1, y, cell = 1.0, { c = null, col = 'floor' } = {}) {
    const nu = Math.max(1, Math.round((x1 - x0) / cell)), nv = Math.max(1, Math.round((z1 - z0) / cell));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const xa = x0 + ((x1 - x0) * i) / nu, xb = x0 + ((x1 - x0) * (i + 1)) / nu, za = z0 + ((z1 - z0) * j) / nv, zb = z0 + ((z1 - z0) * (j + 1)) / nv;
      this.quad(mat, [xa, y, zb], [xb, y, zb], [xb, y, za], [xa, y, za], { uv: [[xa, zb], [xb, zb], [xb, za], [xa, za]], c });
    }
    if (col) this.colQuad(col, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]);
  }
  // a ceiling rectangle (faces down)
  ceilRect(mat, x0, z0, x1, z1, y, cell = 1.5, { c = null, col = 'ceil' } = {}) {
    const nu = Math.max(1, Math.round((x1 - x0) / cell)), nv = Math.max(1, Math.round((z1 - z0) / cell));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const xa = x0 + ((x1 - x0) * i) / nu, xb = x0 + ((x1 - x0) * (i + 1)) / nu, za = z0 + ((z1 - z0) * j) / nv, zb = z0 + ((z1 - z0) * (j + 1)) / nv;
      this.quad(mat, [xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb], { uv: [[xa, za], [xb, za], [xb, zb], [xa, zb]], c });
    }
    if (col) this.colQuad(col, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]);
  }
  // a wall seen from inside: from (xa, za) to (xb, zb) walking with the room on the LEFT (CCW room ring), y0..y1;
  // split by cell; uv u along, v from the top
  wall(mat, xa, za, xb, zb, y0, y1, cell = 1.2, { c = null, col = 'wall', vTop = 0 } = {}) {
    const len = Math.hypot(xb - xa, zb - za), nu = Math.max(1, Math.round(len / cell)), nv = Math.max(1, Math.round((y1 - y0) / cell));
    // facing: the room on the left of a -> b means the inside normal = (-dz, dx) ... seen from the room the quad runs a->b
    // left to right? For a viewer inside, a is on the right. The quad must be CCW from the inside:
    this.gquad(mat, [xb, y0, zb], [xa, y0, za], [xa, y1, za], [xb, y1, zb], nu, nv, { c, uv0: [0, vTop] });
    if (col) {
      // collision split into <= 10 m pieces
      const pieces = Math.max(1, Math.ceil(len / 10));
      for (let k = 0; k < pieces; k++) {
        const t0 = k / pieces, t1 = (k + 1) / pieces;
        const p = (t) => [xa + (xb - xa) * t, za + (zb - za) * t];
        const [ax, az] = p(t0), [bx, bz] = p(t1);
        this.colQuad(col, [bx, y0, bz], [ax, y0, az], [ax, y1, az], [bx, y1, bz]);
      }
    }
  }
  // a wall's collision only (the room on the left of a -> b), in <= 10 m pieces
  colWall(xa, za, xb, zb, y0, y1, kind = 'wall') {
    const len = Math.hypot(xb - xa, zb - za), pieces = Math.max(1, Math.ceil(len / 10));
    for (let k = 0; k < pieces; k++) {
      const t0 = k / pieces, t1 = (k + 1) / pieces;
      const ax = xa + (xb - xa) * t0, az = za + (zb - za) * t0, bx = xa + (xb - xa) * t1, bz = za + (zb - za) * t1;
      this.colQuad(kind, [bx, y0, bz], [ax, y0, az], [ax, y1, az], [bx, y1, bz]);
    }
  }
  // a solid block's collision (walls out, a floor on top)
  colSolid(x0, y0, z0, x1, y1, z1, { top = true } = {}) {
    this.colPrism([[x0, z0], [x0, z1], [x1, z1], [x1, z0]], y0, y1, { top, topKind: 'floor' });
  }
}

// ---------------------------------------------------------------------------------------------------- baking
function clamp255(v) { return Math.max(0, Math.min(255, Math.round(v))); }
const GLOSS_H = [[norm([0.35, 0.6, 1.5]), 1.1], [norm([-0.6, 0.8, 1.6]), 0.6], [norm([-0.2, 0.5, -1.6]), 0.6], [norm([0.9, 0.6, 0.4]), 0.35]];

export function bake(R) {
  const solid = (m) => { const d = R.mats.get(m); return d && d.ao !== false && d.layer !== 'xlu' && d.layer !== 'xludecal' ? 2 : 0; };
  const V = R.tris.length ? makeVoxels(R.tris, { solidOf: solid, voxel: R.voxel || 0.12 }) : null;
  const cache = new Map();
  for (const t of R.tris) {
    const m = R.mats.get(t.mat);
    for (const v of t.v) {
      const alb = v.c || m.color || [255, 255, 255];
      if (m.emit) { const e = m.emit === true ? 1 : m.emit; v.out = [alb[0] * e, alb[1] * e, alb[2] * e].map(clamp255); continue; }
      const n = v.n, p = v.p;
      const key = `${p.map((x) => x.toFixed(3)).join(',')}|${n.map((x) => x.toFixed(2)).join(',')}|${t.mat}`;
      let L = cache.get(key);
      if (!L) {
        let ao = 1;
        if (V && m.ao !== false && !R.neutral) ao = aoAt(V, [p[0] + n[0] * 0.02, p[1] + n[1] * 0.02, p[2] + n[2] * 0.02], n, { maxDist: R.aoDist, groundY: -1e9 });
        const k = n[1] * 0.5 + 0.5, aoK = R.aoMin + (1 - R.aoMin) * ao;
        L = [0, 1, 2].map((i) => (R.ambBottom[i] + (R.ambTop[i] - R.ambBottom[i]) * k) * aoK);
        if (R.neutral) {
          const key2 = norm([0.4, 0.8, 0.45]), d = Math.max(0, v3.dot(n, key2)), rim = Math.max(0, v3.dot(n, norm([-0.5, 0.2, -0.6])));
          for (let i = 0; i < 3; i++) L[i] += 0.62 * d + 0.18 * rim;
        }
        for (const l of R.lights) {
          const d = v3.sub(l.p, p), dist = Math.hypot(...d);
          if (dist > l.r) continue;
          const dir = v3.mul(d, 1 / (dist || 1));
          const ndl = Math.max(0, v3.dot(n, dir));
          const x = dist / l.r, fall = (1 - x * x) ** 2;
          // (a little wrap so the light reaches round corners a bit; contact AO dims it in creases)
          const w = (ndl * 0.85 + 0.15) * fall * (0.55 + 0.45 * aoK);
          for (let i = 0; i < 3; i++) L[i] += l.c[i] * w;
        }
        const gain = m.lum || 1;
        L = L.map((x) => x * gain);
        cache.set(key, L);
      }
      // gloss: a baked sheen (latex, rubber, polished metal): highlights from the studio's key and rim lights as seen
      // from the front and from behind, added white (a `grad` tint maps them to the costume's highlight colour)
      const sp = m.gloss ? m.gloss * 255 * GLOSS_H.reduce((a, [h, k]) => a + k * Math.max(0, v3.dot(v.n, h)) ** (m.glossExp || 14), 0) : 0;
      v.out = [clamp255(alb[0] * L[0] + sp), clamp255(alb[1] * L[1] + sp), clamp255(alb[2] * L[2] + sp)];
    }
  }
}

// ---------------------------------------------------------------------------------------------------- C output
const hexBytes = (b) => { const o = []; for (let i = 0; i < b.length; i += 16) o.push('    ' + Array.from(b.slice(i, i + 16)).map((x) => '0x' + x.toString(16).padStart(2, '0')).join(', ') + ','); return o.join('\n'); };
const log2 = (n) => Math.round(Math.log2(n));

/* -> { c: C source, stats, preview: tris for tests/n64/preview.mjs } */
export function emitC(R, prefix, { collision = true, exportAll = true } = {}) {
  bake(R);
  const out = [];
  const stats = { tris: 0, verts: 0, texBytes: 0, gfx: 0, col: 0, colVerts: 0 };
  // textures used
  const texIds = new Map();
  const texInfo = new Map();
  for (const [name, d] of R.mats) if (d.tex && !texIds.has(d.tex)) {
    const cv = R.textures.get(d.tex);
    if (!cv) throw new Error(`${prefix}: no texture ${d.tex}`);
    const fmt = cv.fmt || 'ci8';
    const pk = pack(cv, fmt);
    // (TMEM: 4 KB; a palette takes its upper half, so a CI texture gets 2 KB)
    const tmem = fmt === 'rgba16' ? 4096 : 2048;
    if (pk.bytes.length > tmem) throw new Error(`${prefix}: texture ${d.tex} ${cv.w}x${cv.h} ${fmt} is ${pk.bytes.length} bytes, over TMEM's ${tmem}`);
    const id = `${prefix}_tx_${d.tex}`;
    texIds.set(d.tex, id);
    texInfo.set(d.tex, { pk, fmt, w: cv.w, h: cv.h, rgba: unpack(pk) });
    out.push(`static const u8 ${id}[] ALIGNED8 = {\n${hexBytes(pk.bytes)}\n};`);
    stats.texBytes += pk.bytes.length;
    if (pk.palette) { out.push(`static const u8 ${id}_pal[] ALIGNED8 = {\n${hexBytes(pk.palette)}\n};`); stats.texBytes += pk.palette.length; }
    void name;
  }
  // dynamic prim colour groups
  const dyns = new Map();
  for (const [, d] of R.mats) if (d.dyn && !dyns.has(d.dyn)) {
    const c = d.dynInit || [255, 255, 255, 255];
    dyns.set(d.dyn, `${prefix}_dyn_${d.dyn}`);
    out.push(`Gfx ${prefix}_dyn_${d.dyn}[] = {\n    gsDPSetPrimColor(0, 0, ${c[0]}, ${c[1]}, ${c[2]}, ${c[3] ?? 255}),\n    gsSPEndDisplayList(),\n};`);
  }
  // scrolling textures (a monitor's scan lines, a dance floor's light): one gsDPSetTileSize per group, its upper-left
  // corner written each frame by the overlay (only the first word changes)
  const scrolls = new Map();
  for (const [, d] of R.mats) if (d.scroll && d.tex && !scrolls.has(d.scroll)) {
    const ti = texInfo.get(d.tex);
    scrolls.set(d.scroll, `${prefix}_scr_${d.scroll}`);
    out.push(`Gfx ${prefix}_scr_${d.scroll}[] = {\n    gsDPSetTileSize(G_TX_RENDERTILE, 0, 0, ${(ti.w - 1) * 4}, ${(ti.h - 1) * 4}),\n    gsSPEndDisplayList(),\n};`);
  }
  // triangles -> per part, per layer, per material
  const groups = new Map(); // key part|layer -> Map(mat -> tris)
  for (const t of R.tris) {
    const d = R.mats.get(t.mat);
    const layer = d.layer || 'opaque';
    const key = `${t.part || ''}|${layer}`;
    if (!groups.has(key)) groups.set(key, new Map());
    const g = groups.get(key);
    if (!g.has(t.mat)) g.set(t.mat, []);
    g.get(t.mat).push(t);
  }
  const vtx = [];         // all vertices (strings)
  const dls = [];         // { name, cmds }
  const preview = [];
  const samplers = new Map();
  const samplerOf = (tex, cms, cmt) => {
    const k = `${tex}|${cms}|${cmt}`;
    if (samplers.has(k)) return samplers.get(k);
    const ti = texInfo.get(tex), rgba = ti.rgba;
    const wrap = (v, n, m) => { let i = Math.floor(v); if (m === 2) return Math.max(0, Math.min(n - 1, i)); if (m === 1) { const p = ((i % (2 * n)) + 2 * n) % (2 * n); return p < n ? p : 2 * n - 1 - p; } return ((i % n) + n) % n; };
    const s = { sample: (ss, tt) => { const x = wrap(ss, ti.w, cms), y = wrap(tt, ti.h, cmt), o = (y * ti.w + x) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]; } };
    samplers.set(k, s); return s;
  };
  const fog = R.fog;
  for (const [key, g] of groups) {
    const [part, layer] = key.split('|');
    const L = LAYER_NUM[layer];
    const name = `${prefix}${part ? '_' + part : ''}_dl_${L}`;
    const cmds = [];
    cmds.push('gsDPPipeSync()');
    cmds.push('gsSPClearGeometryMode(G_LIGHTING)');
    cmds.push('gsDPSetTextureFilter(G_TF_BILERP)');
    cmds.push('gsDPSetTexturePersp(G_TP_PERSP)');
    if (fog) {
      cmds.push('gsDPSetCycleType(G_CYC_2CYCLE)');
      const rm2 = { 1: 'G_RM_AA_ZB_OPA_SURF2', 2: 'G_RM_AA_ZB_OPA_DECAL2', 4: 'G_RM_AA_ZB_TEX_EDGE2', 5: 'G_RM_AA_ZB_XLU_SURF2', 6: 'G_RM_AA_ZB_XLU_DECAL2' }[L];
      cmds.push(`gsDPSetRenderMode(G_RM_FOG_SHADE_A, ${rm2})`);
      cmds.push(`gsDPSetFogColor(${fog.color[0]}, ${fog.color[1]}, ${fog.color[2]}, 255)`);
      cmds.push(`gsSPFogPosition(${fog.near}, ${fog.far})`);
      cmds.push('gsSPSetGeometryMode(G_FOG)');
    }
    let cullOn = true;
    for (const [mk, tris] of g) {
      const d = R.mats.get(mk);
      const tex = d.tex ? texInfo.get(d.tex) : null;
      cmds.push('gsDPPipeSync()');
      const cyc2 = (a) => (fog ? `${a}, G_CC_PASS2` : `${a}, ${a}`);
      if (d.tint === 'grad') {
        // (a costume colour: the shade's grey maps from ENV (dark) to PRIM (lit), set per object and part group by
        //  e64t_geo_tint: the same mesh is latex, skin or denim)
        cmds.push(fog ? 'gsDPSetCombineLERP(PRIMITIVE, ENVIRONMENT, SHADE, ENVIRONMENT, 0, 0, 0, SHADE, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED)' : 'gsDPSetCombineLERP(PRIMITIVE, ENVIRONMENT, SHADE, ENVIRONMENT, 0, 0, 0, SHADE, PRIMITIVE, ENVIRONMENT, SHADE, ENVIRONMENT, 0, 0, 0, SHADE)');
      } else if (d.tint) {
        // (a per-object colour: the object's geo sets PRIM / ENV before its parts, e64t_geo_tint; lit shade x it)
        const K = d.tint === 'env' ? 'ENVIRONMENT' : 'PRIMITIVE';
        cmds.push(fog ? `gsDPSetCombineLERP(SHADE, 0, ${K}, 0, SHADE, 0, ${K}, 0, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED)` : `gsDPSetCombineLERP(SHADE, 0, ${K}, 0, SHADE, 0, ${K}, 0, SHADE, 0, ${K}, 0, SHADE, 0, ${K}, 0)`);
      } else if (d.dyn) {
        cmds.push(`gsSPDisplayList(${dyns.get(d.dyn)})`);
        if (tex) cmds.push(fog ? 'gsDPSetCombineLERP(TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED)' : 'gsDPSetCombineLERP(TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0, TEXEL0, 0, PRIMITIVE, 0)');
        else cmds.push(fog ? 'gsDPSetCombineLERP(SHADE, 0, PRIMITIVE, 0, SHADE, 0, PRIMITIVE, 0, 0, 0, 0, COMBINED, 0, 0, 0, COMBINED)' : 'gsDPSetCombineLERP(SHADE, 0, PRIMITIVE, 0, SHADE, 0, PRIMITIVE, 0, SHADE, 0, PRIMITIVE, 0, SHADE, 0, PRIMITIVE, 0)');
      } else if (tex) {
        cmds.push(`gsDPSetCombineMode(${cyc2(layer === 'alpha' || d.alpha != null ? 'G_CC_MODULATERGBA' : 'G_CC_MODULATERGB')})`);
      } else {
        cmds.push(`gsDPSetCombineMode(${cyc2('G_CC_SHADE')})`);
      }
      if (tex) {
        const id = texIds.get(d.tex), cms = d.cms || 0, cmt = d.cmt || 0;
        const ms = log2(tex.w), mt = log2(tex.h);
        if (tex.fmt === 'ci4') {
          cmds.push('gsDPSetTextureLUT(G_TT_RGBA16)');
          cmds.push(`gsDPLoadTLUT_pal16(0, ${id}_pal)`);
          cmds.push(`gsDPLoadTextureBlock_4b(${id}, G_IM_FMT_CI, ${tex.w}, ${tex.h}, 0, ${cms}, ${cmt}, ${ms}, ${mt}, G_TX_NOLOD, G_TX_NOLOD)`);
        } else if (tex.fmt === 'ci8') {
          cmds.push('gsDPSetTextureLUT(G_TT_RGBA16)');
          cmds.push(`gsDPLoadTLUT_pal256(${id}_pal)`);
          cmds.push(`gsDPLoadTextureBlock(${id}, G_IM_FMT_CI, G_IM_SIZ_8b, ${tex.w}, ${tex.h}, 0, ${cms}, ${cmt}, ${ms}, ${mt}, G_TX_NOLOD, G_TX_NOLOD)`);
        } else {
          cmds.push('gsDPSetTextureLUT(G_TT_NONE)');
          cmds.push(`gsDPLoadTextureBlock(${id}, G_IM_FMT_RGBA, G_IM_SIZ_16b, ${tex.w}, ${tex.h}, 0, ${cms}, ${cmt}, ${ms}, ${mt}, G_TX_NOLOD, G_TX_NOLOD)`);
        }
        if (d.scroll) cmds.push(`gsSPDisplayList(${scrolls.get(d.scroll)})`);
        cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_ON)');
      } else {
        cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF)');
      }
      const wantCull = d.cull !== false;
      if (wantCull !== cullOn) { cmds.push(wantCull ? 'gsSPSetGeometryMode(G_CULL_BACK)' : 'gsSPClearGeometryMode(G_CULL_BACK)'); cullOn = wantCull; }
      // vertices: texel coordinates; per triangle shifted by whole periods (s10.5 holds +-1024 texels)
      const vlist = tris.map((t) => {
        let st = t.v.map((v) => {
          if (!tex) return [0, 0];
          const uv = v.uv || [0, 0];
          const tm = d.texM || [1, 1];
          return [(uv[0] / tm[0]) * tex.w, (uv[1] / tm[1]) * tex.h];
        });
        if (tex) {
          const ps = (d.cms === 1 ? 2 : 1) * tex.w, pt = (d.cmt === 1 ? 2 : 1) * tex.h;
          // (by the first vertex: a quad's two triangles share it, so they share the shift and their vertices)
          const ms = d.cms === 2 ? 0 : Math.floor(st[0][0] / ps) * ps;
          const mt = d.cmt === 2 ? 0 : Math.floor(st[0][1] / pt) * pt;
          st = st.map(([s, t]) => [s - ms, t - mt]);
        }
        // (vertex alpha: the material's, or a vertex colour's fourth value -- a light shaft fading out upward)
        const a = d.alpha ?? 255;
        return t.v.map((v, k) => ({ x: Math.round(v.p[0] * U), y: Math.round(v.p[1] * U), z: Math.round(v.p[2] * U), s: Math.round(st[k][0] * 32), t: Math.round(st[k][1] * 32), r: v.out[0], g: v.out[1], b: v.out[2], a: v.c && v.c.length > 3 ? v.c[3] : a }));
      });
      // (triangles that rounding to whole units collapsed: dropped)
      for (let k = vlist.length - 1; k >= 0; k--) {
        const [a, b, c] = vlist[k];
        const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, wx = c.x - a.x, wy = c.y - a.y, wz = c.z - a.z;
        if (uy * wz - uz * wy === 0 && uz * wx - ux * wz === 0 && ux * wy - uy * wx === 0) { vlist.splice(k, 1); tris.splice(k, 1); }
      }
      for (const tv of vlist) {
        const tp = d.tint ? (d.tintPreview || [255, 255, 255]) : [255, 255, 255];
        // (a `grad` material keeps its grey shade here: build.mjs colours it per costume, `group`)
        const grad = d.tint === 'grad';
        const col = (q) => (grad ? [q.r, q.g, q.b] : [(q.r * tp[0]) / 255, (q.g * tp[1]) / 255, (q.b * tp[2]) / 255]);
        preview.push({ group: grad ? d.group : null, v: tv.map((q) => { const c3 = col(q); return { x: q.x, y: q.y, z: q.z, s: q.s / 32, t: q.t / 32, r: c3[0], g: c3[1], b: c3[2], a: q.a }; }), tex: tex ? samplerOf(d.tex, d.cms || 0, d.cmt || 0) : null, combine: tex ? (layer === 'alpha' ? 'texA' : 'tex') : undefined, layer: LAYER_NUM[layer] === 5 || LAYER_NUM[layer] === 6 ? 5 : LAYER_NUM[layer], cull: d.cull !== false, part: part || null, prim: d.dyn ? [255, 255, 255, 255] : null });
      }
      // batches of <= 32 vertices (shared within a batch)
      let i = 0;
      while (i < vlist.length) {
        const bv = [], bmap = new Map(), btris = [];
        while (i < vlist.length) {
          const tv = vlist[i];
          const keys = tv.map((q) => `${q.x},${q.y},${q.z},${q.s},${q.t},${q.r},${q.g},${q.b},${q.a}`);
          const need = new Set(keys.filter((k) => !bmap.has(k))).size;
          if (bv.length + need > 32) break;
          const idx = keys.map((k, j) => { if (!bmap.has(k)) { bmap.set(k, bv.length); bv.push(tv[j]); } return bmap.get(k); });
          btris.push(idx); i++;
        }
        const base = vtx.length;
        for (const q of bv) vtx.push(`    {{{${q.x}, ${q.y}, ${q.z}}, 0, {${q.s}, ${q.t}}, {${q.r}, ${q.g}, ${q.b}, ${q.a}}}},`);
        cmds.push(`gsSPVertex(${prefix}_v + ${base}, ${bv.length}, 0)`);
        for (let k = 0; k < btris.length; k += 2) {
          const a = btris[k], b = btris[k + 1];
          if (b) cmds.push(`gsSP2Triangles(${a[0]}, ${a[1]}, ${a[2]}, 0, ${b[0]}, ${b[1]}, ${b[2]}, 0)`);
          else cmds.push(`gsSP1Triangle(${a[0]}, ${a[1]}, ${a[2]}, 0)`);
        }
        stats.tris += btris.length; stats.verts += bv.length;
      }
    }
    // restore what SM64's own lists expect
    cmds.push('gsDPPipeSync()');
    if (!cullOn) cmds.push('gsSPSetGeometryMode(G_CULL_BACK)');
    if (fog) {
      cmds.push('gsSPClearGeometryMode(G_FOG)');
      cmds.push('gsDPSetCycleType(G_CYC_1CYCLE)');
      const rm = { 1: 'G_RM_AA_ZB_OPA_SURF, G_RM_AA_ZB_OPA_SURF2', 2: 'G_RM_AA_ZB_OPA_DECAL, G_RM_AA_ZB_OPA_DECAL2', 4: 'G_RM_AA_ZB_TEX_EDGE, G_RM_AA_ZB_TEX_EDGE2', 5: 'G_RM_AA_ZB_XLU_SURF, G_RM_AA_ZB_XLU_SURF2', 6: 'G_RM_AA_ZB_XLU_DECAL, G_RM_AA_ZB_XLU_DECAL2' }[L];
      cmds.push(`gsDPSetRenderMode(${rm})`);
    }
    cmds.push('gsSPSetGeometryMode(G_LIGHTING)');
    cmds.push('gsDPSetCombineMode(G_CC_SHADE, G_CC_SHADE)');
    cmds.push('gsSPTexture(0xFFFF, 0xFFFF, 0, G_TX_RENDERTILE, G_OFF)');
    cmds.push('gsDPSetTextureLUT(G_TT_NONE)');
    cmds.push('gsSPEndDisplayList()');
    dls.push({ name, cmds });
    stats.gfx += cmds.length;
  }
  out.push(`static const Vtx ${prefix}_v[] = {\n${vtx.join('\n')}\n};`);
  for (const dl of dls) out.push(`Gfx ${dl.name}[] = {\n${dl.cmds.map((c) => '    ' + c + ',').join('\n')}\n};`);
  // collision
  if (collision && R.col.length) {
    const verts = [], vmap = new Map(), byType = new Map();
    const vi = (p) => { const q = p.map((x) => Math.round(x * U)); const k = q.join(','); if (!vmap.has(k)) { vmap.set(k, verts.length); verts.push(q); } return vmap.get(k); };
    for (const c of R.col) {
      const type = R.colTypes[c.kind] ?? 0;
      const ids = c.p.map(vi);
      if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(ids);
    }
    const lines = ['    COL_INIT(),', `    COL_VERTEX_INIT(${verts.length}),`];
    for (const v of verts) lines.push(`    COL_VERTEX(${v[0]}, ${v[1]}, ${v[2]}),`);
    for (const [type, tris] of byType) {
      lines.push(`    COL_TRI_INIT(${type}, ${tris.length}),`);
      for (const t of tris) lines.push(`    COL_TRI(${t[0]}, ${t[1]}, ${t[2]}),`);
      stats.col += tris.length;
    }
    lines.push('    COL_TRI_STOP(),', '    COL_END(),');
    stats.colVerts = verts.length;
    out.push(`const Collision ${prefix}_col[] = {\n${lines.join('\n')}\n};`);
  }
  stats.bytes = stats.verts * 16 + stats.gfx * 8 + stats.texBytes + stats.col * 6 + stats.colVerts * 6;
  void exportAll;
  return { c: out.join('\n\n') + '\n', stats, preview, dls: dls.map((d) => d.name), dyns: [...dyns.keys()], scrolls: [...scrolls.keys()] };
}

export { v3, norm };
