#!/usr/bin/env node
// Software previews of a character on Mario's skeleton (dev tool; the in-game sheets come from the emulator).
//
//   node tools/chars/preview.mjs <id> [out.png] [--views apose,idle,side,back,walk,run,jump,punch,face,eyes,hands]
//
// id "mario" draws vanilla Mario from the decomp ($E64_DECOMP) for a side-by-side comparison: local use only, never
// commit or publish that picture. Poses other than the A-pose read Mario's animations from the decomp too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTS, PART_INDEX, A_POSE_ANIM, pose, xform, xdir } from './rig.mjs';
import { loadModel, localModel } from './convert.mjs';
import { encodePng } from '../../web/js/platform_node.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

// ---------------------------------------------------------------------------------------------- the rasteriser
export class Canvas {
  constructor(w, h, bg = [40, 48, 64]) {
    this.w = w; this.h = h;
    this.rgba = new Uint8ClampedArray(w * h * 4);
    this.z = new Float32Array(w * h).fill(Infinity);
    for (let i = 0; i < w * h; i++) { this.rgba[i * 4] = bg[0]; this.rgba[i * 4 + 1] = bg[1]; this.rgba[i * 4 + 2] = bg[2]; this.rgba[i * 4 + 3] = 255; }
  }
  /** screen-space triangle: v = [x, y, z, r, g, b, u, v]; tex = { width, height, rgba } or null */
  tri(a, b, c, tex) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (area >= 0) return; // back face (screen y down: CCW in the world = negative here)
    const minx = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), maxx = Math.min(this.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const miny = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), maxy = Math.min(this.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
      const i = y * this.w + x;
      if (z >= this.z[i]) continue;
      this.z[i] = z;
      let r = w0 * a[3] + w1 * b[3] + w2 * c[3], g = w0 * a[4] + w1 * b[4] + w2 * c[4], bl = w0 * a[5] + w1 * b[5] + w2 * c[5];
      if (tex) {
        const u = w0 * a[6] + w1 * b[6] + w2 * c[6], v = w0 * a[7] + w1 * b[7] + w2 * c[7];
        const tx = ((Math.floor(u * tex.width) % tex.width) + tex.width) % tex.width, ty = ((Math.floor(v * tex.height) % tex.height) + tex.height) % tex.height;
        const k = (ty * tex.width + tx) * 4;
        if (tex.combine === 'decal') {   // texel over the lit material by its alpha (the converter's decal combiner)
          const al = tex.rgba[k + 3] / 255, sh = [r, g, bl];
          [r, g, bl] = [0, 1, 2].map((ch) => tex.rgba[k + ch] * al + sh[ch] * (1 - al));
        } else { r = (r * tex.rgba[k]) / 255; g = (g * tex.rgba[k + 1]) / 255; bl = (bl * tex.rgba[k + 2]) / 255; }
      }
      this.rgba[i * 4] = r; this.rgba[i * 4 + 1] = g; this.rgba[i * 4 + 2] = bl;
    }
  }
  blit(src, ox, oy) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const tx = ox + x, ty = oy + y;
      if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue;
      const s = (y * src.w + x) * 4, d = (ty * this.w + tx) * 4;
      for (let k = 0; k < 4; k++) this.rgba[d + k] = src.rgba[s + k];
    }
  }
  png() { return encodePng({ width: this.w, height: this.h, data: this.rgba }); }
}

// ---------------------------------------------------------------------------------------------- posing
/** the keys drawn for a state: { eyes: 'front', cap: 'on', lhand: 'closed', rhand: 'closed' } */
export function activeKeys(st = {}) {
  const eyes = st.eyes || 'front', cap = st.cap || 'on';
  return {
    butt: ['mario_butt'], torso: ['mario_torso'], head: [`mario_cap_${cap}_eyes_${eyes}`],
    l_arm: ['mario_left_arm'], l_forearm: ['mario_left_forearm_shared_dl'], l_hand: [`mario_left_hand_${st.lhand || 'closed'}`],
    r_arm: ['mario_right_arm'], r_forearm: ['mario_right_forearm_shared_dl'], r_hand: [`mario_right_hand_${st.rhand || 'closed'}`],
    l_thigh: ['mario_left_thigh'], l_leg: ['mario_left_leg_shared_dl'], l_foot: ['mario_left_foot'],
    r_thigh: ['mario_right_thigh'], r_leg: ['mario_right_leg_shared_dl'], r_foot: ['mario_right_foot'],
  };
}

/** posed triangles in character space (game units): [{ p: [3][3], n: [3][3], c, uv, tex }] */
export function posedTris(local, anim, frame, st) {
  const M = pose(anim, frame);
  const keys = activeKeys(st);
  const out = [];
  for (const [part, list] of Object.entries(keys)) {
    const m = M[PART_INDEX[part]];
    for (const key of list) for (const lm of local[key] || []) for (const t of lm.tris) {
      out.push({ p: t.p.map((p) => xform(m, p).map((v) => v / 4)), n: t.n.map((n) => xdir(m, n)), c: t.c, uv: t.uv, tex: lm.texture });
    }
  }
  return out;
}

/** draws posed triangles: camera yaw (degrees, 0 = looking at the face), pitch, looking at `at` from `dist` */
export function render(tris, { w = 256, h = 320, yaw = 0, pitch = 8, at = [0, 80, 0], dist = 420, fov = 30, bg, light = [1, 1, 1] } = {}) {
  const cv = new Canvas(w, h, bg);
  const ya = (yaw * Math.PI) / 180, pa = (pitch * Math.PI) / 180;
  // camera position on a sphere around `at`; view axes
  const eye = [at[0] + Math.sin(ya) * Math.cos(pa) * dist, at[1] + Math.sin(pa) * dist, at[2] + Math.cos(ya) * Math.cos(pa) * dist];
  const fwd = norm([at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]);
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  const L = norm(light);
  const f = h / 2 / Math.tan(((fov / 2) * Math.PI) / 180);
  for (const t of tris) {
    const vs = t.p.map((p, k) => {
      const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      const x = dot(d, right), y = dot(d, up), z = dot(d, fwd);
      const n = t.n[k];
      const nv = [dot(n, right), dot(n, up), -dot(n, fwd)];   // view space: x right, y up, z to the viewer
      const lit = 0.5 + Math.max(0, dot(nv, L));
      const c = t.c.map((v) => Math.min(255, v * lit));
      return [w / 2 + (x * f) / z, h / 2 - (y * f) / z, z, c[0], c[1], c[2], t.uv ? t.uv[k][0] : 0, t.uv ? t.uv[k][1] : 0];
    });
    cv.tri(vs[0], vs[1], vs[2], t.tex);
  }
  return cv;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------------------------------------- vanilla Mario (dev only)
export async function marioLocal() {
  const { marioModel } = await import('./mario_ref.mjs');
  const M = marioModel();
  const { ALL_KEYS } = await import('./convert.mjs');
  const out = {};
  for (const key of ALL_KEYS) {
    if (!M.names.includes(key)) { out[key] = []; continue; }
    const m = M.meshOf(key);
    const tris = [];
    for (let i = 0; i < m.indices.length; i += 3) {
      const ids = [i, i + 1, i + 2];
      tris.push({ p: ids.map((k) => m.positions.slice(k * 3, k * 3 + 3)), n: ids.map((k) => m.normals.slice(k * 3, k * 3 + 3)), c: m.colors.slice(i * 3, i * 3 + 3), uv: null });
    }
    out[key] = [{ tris, texture: null }];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- views
const VIEWS = {
  apose: { anim: null, label: 'A-pose' },
  idle: { anim: 'IDLE_HEAD_LEFT', frame: 0 },
  side: { anim: 'IDLE_HEAD_LEFT', frame: 0, yaw: 90 },
  back: { anim: 'IDLE_HEAD_LEFT', frame: 0, yaw: 180 },
  q34: { anim: 'IDLE_HEAD_LEFT', frame: 0, yaw: 35, pitch: 12 },
  walk: { anim: 'WALKING', frame: 10, yaw: 60, st: { lhand: 'open', rhand: 'open' } },
  run: { anim: 'RUNNING', frame: 4, yaw: 60, st: { lhand: 'open', rhand: 'open' } },
  jump: { anim: 'SINGLE_JUMP', frame: 6, yaw: 30, st: { lhand: 'open', rhand: 'open' } },
  punch: { anim: 'FIRST_PUNCH', frame: 4, yaw: 50 },
  wave: { anim: 'CREDITS_WAVING', frame: 20, yaw: 20, st: { rhand: 'open', lhand: 'open' } },
  face: { anim: 'IDLE_HEAD_LEFT', frame: 0, at: [0, 116, 0], dist: 280, pitch: 4 },
  faceq: { anim: 'IDLE_HEAD_LEFT', frame: 0, at: [0, 116, 0], dist: 280, yaw: 40, pitch: 4 },
  blink: { anim: 'IDLE_HEAD_LEFT', frame: 0, at: [0, 116, 0], dist: 280, st: { eyes: 'closed' } },
  dead: { anim: 'IDLE_HEAD_LEFT', frame: 0, at: [0, 116, 0], dist: 280, st: { eyes: 'dead' } },
  hands: { anim: 'A_POSE', frame: 0, at: [0, 60, 0], dist: 260, yaw: 0, st: { lhand: 'open', rhand: 'peace' } },
};

async function main() {
  const args = process.argv.slice(2);
  const id = args[0];
  if (!id) { console.error('usage: preview.mjs <id> [out.png] [--views a,b,c]'); process.exit(1); }
  const out = args[1] && !args[1].startsWith('--') ? args[1] : path.join(ROOT, 'out/chars', `preview_${id}.png`);
  const vi = args.indexOf('--views');
  const views = vi >= 0 ? args[vi + 1].split(',') : ['apose', 'idle', 'side', 'back', 'q34', 'walk', 'run', 'jump', 'punch', 'wave', 'face', 'faceq', 'blink', 'dead', 'hands'];
  const local = id === 'mario' ? await marioLocal() : localModel(await loadModel(id), (w) => console.warn('warn:', w));
  const needAnims = views.some((v) => VIEWS[v].anim && VIEWS[v].anim !== 'A_POSE');
  const ref = needAnims ? await import('./mario_ref.mjs') : null;
  const W = 200, H = 260, cols = Math.min(5, views.length), rows = Math.ceil(views.length / cols);
  const sheet = new Canvas(W * cols, H * rows, [20, 24, 32]);
  views.forEach((v, i) => {
    const V = VIEWS[v];
    const anim = !V.anim || V.anim === 'A_POSE' ? A_POSE_ANIM : ref.loadAnim(V.anim);
    const tris = posedTris(local, anim, Math.min(V.frame || 0, anim.frames - 1), V.st);
    const cv = render(tris, { w: W, h: H, yaw: V.yaw || 0, pitch: V.pitch ?? 8, at: V.at || [0, 80, 0], dist: V.dist || 430 });
    sheet.blit(cv, (i % cols) * W, Math.floor(i / cols) * H);
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, sheet.png());
  console.log(out);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
void PARTS;
