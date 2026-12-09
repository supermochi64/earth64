#!/usr/bin/env node
// Hand close-ups of the characters next to vanilla Mario (dev tool, software render on Mario's skeleton): one row per
// character, one column per pose -- idle fists from the front, the side and the back, running (open hands), the
// punch, open hands, the peace sign (star dance), the cap in the hand.
//   node tools/chars/hands_sheet.mjs [out.png] [ids...]     (default: mario dario trump elon)
// Reads Mario's lists and animations from the decomp ($E64_DECOMP): local use only, never commit or publish it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { posedTris, render, Canvas, marioLocal } from './preview.mjs';
import { loadModel, localModel } from './convert.mjs';
import { loadAnim, A_POSE_ANIM, pose, PART_INDEX } from './mario_ref.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const out = args[0] && args[0].endsWith('.png') ? args.shift() : path.resolve(HERE, '../../out/chars/hands_sheet.png');
const ids = args.length ? args : ['mario', 'dario', 'trump', 'elon'];
// at: the hands' height; yaw 0 = in front of the character
const POSES = [
  { label: 'idle', anim: 'IDLE_HEAD_LEFT' },
  { label: 'run', anim: 'RUNNING', frame: 4, st: { lhand: 'open', rhand: 'open' } },
  { label: 'punch', anim: 'FIRST_PUNCH', frame: 4 },
  { label: 'open', anim: 'A_POSE', st: { lhand: 'open', rhand: 'open' } },
  { label: 'peace', anim: 'STAR_DANCE', frame: 60, st: { rhand: 'peace' }, only: 'r' },
  { label: 'cap', anim: 'IDLE_HEAD_LEFT', st: { rhand: 'cap', cap: 'off' }, only: 'r' },
];
// every pose: each hand from the front (yaw 0) and from its outer side (+-90), the camera on the hand
const HAND_TILES = POSES.flatMap((P) => ['l', 'r'].filter((h) => !P.only || P.only === h).flatMap((h) => [0, h === 'l' ? 90 : -90, 180].map((yaw) => ({ ...P, hand: h, yaw }))));
// FEET=1: the shoes instead -- the left foot from the side, the front, the back and low, idle, running and jumping
const FEET = process.env.FEET === '1';
const FOOT_TILES = [['idle', 'IDLE_HEAD_LEFT', 0], ['run', 'RUNNING', 4], ['jump', 'SINGLE_JUMP', 6]].flatMap(([label, anim, frame]) =>
  [[90, 8], [0, 8], [180, 8], [60, -12], [120, 30]].map(([yaw, pitch]) => ({ label, anim, frame, hand: 'l', part: 'l_foot', yaw, pitch, out: 20, dist: 110 })));
const TILES = FEET ? FOOT_TILES : HAND_TILES;
const W = 160, H = 160;
const sheet = new Canvas(W * TILES.length, H * ids.length, [20, 24, 32]);
const anims = {};
for (const [r, id] of ids.entries()) {
  const local = id === 'mario' ? await marioLocal() : localModel(await loadModel(id));
  TILES.forEach((P, c) => {
    const anim = P.anim === 'A_POSE' ? A_POSE_ANIM : (anims[P.anim] ||= loadAnim(P.anim));
    const f = Math.min(P.frame || 0, anim.frames - 1);
    const M = pose(anim, f)[PART_INDEX[P.part || P.hand + '_hand']];
    const at = [0, 1, 2].map((k) => (M[3][k] + (P.out ?? 50) * M[0][k]) / 4);   // (the middle of the hand: 50 units out of the wrist)
    const tris = posedTris(local, anim, f, P.st);
    sheet.blit(render(tris, { w: W, h: H, yaw: P.yaw, pitch: P.pitch ?? 10, at, dist: P.dist ?? 95, fov: 30 }), c * W, r * H);
  });
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, sheet.png());
console.log(out, 'rows', ids.join(' '), 'columns', TILES.map((p) => `${p.label} ${p.hand} ${p.yaw}`).join(' | '));
