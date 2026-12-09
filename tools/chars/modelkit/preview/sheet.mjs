#!/usr/bin/env node
// Contact sheets for the character models, without the ROM build: front / 3-4 / side / back / face close-ups,
// the eye and hand states, and Mario's real animations (walk, run, jump, punch, swim, triple jump, long jump, ground
// pound, ledge grab) next to Mario at the same scale. Also a joint-gap check: every frame of the extreme animations
// rendered with back faces in magenta (a hole or a flipped triangle shows as magenta pixels).
//
//   node tools/chars/modelkit/preview/sheet.mjs dario [trump elon] [--lineup] [--qa]
// Needs a local decomp tree for Mario's animations and his reference mesh ($E64_DECOMP); writes out/chars/models/.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writePNG } from '../png.mjs';
import { charModel, countTris, marioFor, poseOf, poseModel, renderTris } from './render.mjs';
import { animByName, frameCount } from './anims.mjs';
import { offsetTris } from './pose.mjs';
import { SHOWN_EYES } from '../body.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const OUT = path.join(ROOT, 'out/chars/models');
const PY = process.env.PY || 'python3';

const args = process.argv.slice(2);
const ids = args.filter((a) => !a.startsWith('--'));
const flag = (f) => args.includes(f);

const T = 256;
const STAND = ['FIRST_PERSON', 5];
const cam = (az, el, dist, ty, tx = 0, fov = 30) => {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return { eye: [tx + Math.sin(a) * Math.cos(e) * dist, ty + Math.sin(e) * dist, Math.cos(a) * Math.cos(e) * dist], target: [tx, ty, 0], fov };
};

async function load(id) { return (await import(path.join(ROOT, 'tools/chars/models', id + '.mjs'))).character(); }

function tile(dir, name, tris, c, o = {}) {
  const R = renderTris(tris, c, o.w || T, o.h || T, o);
  writePNG(path.join(dir, name + '.png'), o.w || T, o.h || T, R.rgba());
  return { file: name + '.png', back: R.backPixels() };
}

const POSES = [
  ['walk', 'WALKING', 10], ['run', 'RUNNING', 4], ['jump', 'SINGLE_JUMP', 6], ['punch', 'FIRST_PUNCH', 3],
  ['swim', 'SWIM_PART1', 6, { hands: 'open' }], ['triple jump', 'TRIPLE_JUMP', 14], ['long jump', 'FAST_LONGJUMP', 6],
  ['ground pound', 'GROUND_POUND', 0], ['ledge grab', 'IDLE_ON_LEDGE', 0, { hands: 'open' }], ['star dance', 'STAR_DANCE', 40, { peace: true }],
];
const handOver = (o = {}) => ({
  ...(o.hands === 'open' ? { l_hand: 'mario_left_hand_open', r_hand: 'mario_right_hand_open' } : {}),
  ...(o.peace ? { r_hand: 'mario_right_hand_peace' } : {}),
});

async function sheet(id) {
  const ch = await load(id);
  const dir = path.join(OUT, id); fs.mkdirSync(dir, { recursive: true });
  const tiles = [];
  const stand = poseOf(...STAND);
  const base = poseModel(charModel(ch), stand);
  // row 1: turnaround + face
  const turn = [['front', 0], ['3/4', 35], ['side', 90], ['back', 180], ['3/4 back', -140]];
  tiles.push(turn.map(([lab, az], i) => ({ ...tile(dir, `turn${i}`, base, cam(az, 8, 1700, 300)), label: lab })));
  const face = [['face', 0], ['face 3/4', 30], ['face side', 80]].map(([lab, az], i) => ({ ...tile(dir, `face${i}`, base, cam(az, 4, 620, 455), { ground: false }), label: lab }));
  tiles[0].push(...face.slice(0, 1));
  tiles.push(face.slice(1));
  // eye states (face crops)
  const eyes = SHOWN_EYES.map((e) => {
    const t = poseModel(charModel(ch, { head: `mario_cap_on_eyes_${e}` }), stand);
    return { ...tile(dir, `eye_${e}`, t, cam(0, 2, 480, 465), { ground: false }), label: 'eyes ' + e.replace('_', ' ') };
  });
  tiles[1].push(...eyes);
  // hands
  const hv = [['fists', {}], ['open hands', { hands: 'open' }], ['peace', { peace: true }]].map(([lab, o], i) => {
    const t = poseModel(charModel(ch, handOver(o)), stand);
    return { ...tile(dir, `hand${i}`, t, cam(-60, 10, 760, 260, -150), { ground: false }), label: lab };
  });
  tiles[1].push(...hv);
  // poses next to Mario
  const prow = [];
  for (const [lab, anim, fr, o] of POSES) {
    const pose = poseOf(anim, fr);
    const me = offsetTris(poseModel(charModel(ch, handOver(o)), pose), [170, 0, 0]);
    const mario = offsetTris(poseModel(marioFor(handOver(o)), pose), [-170, 0, 0]);
    prow.push({ ...tile(dir, `pose_${lab.replace(/ /g, '_')}`, [...me, ...mario], cam(25, 10, 2000, 300, 0), { w: T * 1.25 | 0 }), label: lab });
  }
  tiles.push(prow.slice(0, 5), prow.slice(5));
  const tris = countTris(ch);
  const all = Object.entries(ch.slots).map(([s]) => [s, ch.tris(s)]);
  const meta = { id, name: ch.name, tris, slots: Object.fromEntries(all) };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, rows: tiles }, null, 1));
  compose(path.join(dir, 'meta.json'), path.join(OUT, `${id}_sheet.png`), `${ch.name} - ${tris} triangles (default look)`);
  console.log(`${id}: ${tris} tris; sheet ${path.relative(ROOT, path.join(OUT, id + '_sheet.png'))}`);
  return { ch, meta };
}

function compose(metaFile, outFile, title) {
  execFileSync(PY, [path.join(HERE, 'compose.py'), metaFile, outFile, title], { stdio: 'inherit' });
}

/** every frame of the hard animations, back faces magenta: a joint that opens shows magenta */
async function qa(id) {
  const ch = await load(id);
  const dir = path.join(OUT, id, 'qa'); fs.mkdirSync(dir, { recursive: true });
  const anims = ['TRIPLE_JUMP', 'FAST_LONGJUMP', 'GROUND_POUND', 'START_GROUND_POUND', 'SWIM_PART1', 'FLUTTERKICK', 'IDLE_ON_LEDGE', 'SLOW_LEDGE_GRAB', 'RUNNING', 'WALKING', 'BACKFLIP', 'SIDEFLIP', 'DIVE', 'FIRST_PUNCH', 'SECOND_PUNCH', 'GROUND_KICK', 'CROUCHING', 'HANG_ON_CEILING', 'SLIDE_KICK', 'BREAKDANCE', 'STAR_DANCE', 'WALL_KICK', 'TWIRL', 'FORWARD_SPINNING_FLIP', 'DYING_ON_BACK'];
  const worst = [];
  for (const name of anims) {
    const a = animByName(name); if (!a) continue;
    const n = frameCount(a), step = Math.max(1, Math.floor(n / 12));
    for (let f = 0; f < n; f += step) {
      const t = poseModel(charModel(ch, name.startsWith('SWIM') || name === 'FLUTTERKICK' || name.includes('LEDGE') ? handOver({ hands: 'open' }) : {}), poseOf(name, f));
      for (const az of [30, 150, 260]) {
        const R = renderTris(t, cam(az, 15, 1400, 250), 160, 160, { qa: true, ground: false, ss: 1 });
        const b = R.backPixels();
        if (b > 0) worst.push({ name, f, az, b, R });
      }
    }
  }
  worst.sort((x, y) => y.b - x.b);
  const top = worst.slice(0, 12).map((w, i) => { writePNG(path.join(dir, `gap${i}.png`), 160, 160, w.R.rgba()); return { file: `gap${i}.png`, label: `${w.name} f${w.f} az${w.az}: ${w.b}px`, back: w.b }; });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ rows: [top.slice(0, 6), top.slice(6)] }, null, 1));
  if (top.length) compose(path.join(dir, 'meta.json'), path.join(OUT, `${id}_gaps.png`), `${id}: worst joint-gap frames (magenta = see-through)`);
  const total = worst.reduce((s, w) => s + w.b, 0);
  console.log(`${id}: gap check ${worst.length} views with magenta, total ${total} px; worst: ${worst.slice(0, 5).map((w) => `${w.name}@${w.f}/${w.az}=${w.b}`).join(', ') || 'none'}`);
}

async function lineup(list) {
  const dir = path.join(OUT, 'lineup'); fs.mkdirSync(dir, { recursive: true });
  const stand = poseOf(...STAND);
  const models = [['Mario', poseModel(marioFor(), stand)]];
  for (const id of list) { const ch = await load(id); models.push([ch.name, poseModel(charModel(ch), stand)]); }
  const n = models.length, gap = 340;
  const all = models.flatMap(([, t], i) => offsetTris(t, [(i - (n - 1) / 2) * gap, 0, 0]));
  const row = [['front', 0], ['3/4', 28], ['back', 180]].map(([lab, az], i) => ({ ...tile(dir, `l${i}`, all, cam(az, 6, 2300, 300, 0, 34), { w: 720, h: 340, groundR: 1000 }), label: lab }));
  const far = { ...tile(dir, 'far', all, cam(25, 14, 3900, 300, 0, 34), { w: 320, h: 120, groundR: 1000 }), label: 'game distance (~30 px tall)' };
  const pose = poseOf('RUNNING', 4);
  const runAll = [['Mario', poseModel(marioFor(), pose)], ...await Promise.all(list.map(async (id) => { const ch = await load(id); return [ch.name, poseModel(charModel(ch), pose)]; }))]
    .flatMap(([, t], i) => offsetTris(t, [(i - (n - 1) / 2) * gap, 0, 0]));
  const run = { ...tile(dir, 'run', runAll, cam(50, 10, 2400, 280, 0, 34), { w: 720, h: 340, groundR: 1000 }), label: 'running' };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ rows: [row.slice(0, 2), [row[2], run], [far]] }, null, 1));
  compose(path.join(dir, 'meta.json'), path.join(OUT, 'lineup.png'), models.map((m) => m[0]).join(' / '));
  console.log('lineup: out/chars/models/lineup.png');
}

for (const id of ids) {
  await sheet(id);
  if (flag('--qa')) await qa(id);
}
if (flag('--lineup')) await lineup(ids.length ? ids : ['dario', 'trump', 'elon']);
