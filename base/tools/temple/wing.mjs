// Area 3, THE SURVEILLANCE WING: a long clinical corridor under the club (mood and palette after a reference picture:
// mint-green glazed brick, pale green paint, cold fluorescent light). Three plain bedrooms off its north side (a
// neatly made bed, a night table, a clock), the south wall lined with CCTV monitor banks, VHS shelves and filing
// cabinets; the far east end: the hollow bookcase (an object, props.mjs) in front of an opening, a dark passage
// behind it (the way on). Metres; x east, z south, the floor at y 0. Mario drops in from above at the west end.
// Animated (e64t_props.c t_props_dyn): dyn 'screen' (the monitors' flicker), dyn 'tube' (the fluorescent tubes),
// scroll 'scan' (the monitors' picture rolls).
import { Room } from './kit.mjs';
import { Canvas, hex, mix, scale, noise2, rng } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, beam } from '../../../tools/landmarks/lib/shapes.mjs';

export const WING = { x0: -20, x1: 20, z0: -3, z1: 3, H: 4, tileH: 2.2, rooms: [-11, 0, 11], roomD: 4.2, roomW: 5.2, roomH: 3.4, door: 1.5, doorH: 3.0, pass: 3.2, passW: 1.5, passH: 3.0 };

const MINT = hex('#8fd8c0'), MINT_D = hex('#5aa890'), PAINT = hex('#c8e6d8'), FLOOR = hex('#7e948a'), STEEL = hex('#9aa8a4');
const WHITE = hex('#eef2ee'), GREEN = hex('#4a7a5a'), WOOD = hex('#7a5a3a'), DARK = hex('#20282a');

// a vertical quad from p to q (x, z) between y0 and y1, facing the side n points to
function vq(R, mat, p, q, y0, y1, n, o = {}) {
  const dx = q[0] - p[0], dz = q[1] - p[1];
  if (-dz * n[0] + dx * n[1] < 0) [p, q] = [q, p];
  R.quad(mat, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], o);
}

export function buildWing() {
  const { x0, x1, z0, z1, H, tileH, rooms, roomD, roomW, roomH, door, doorH, pass, passW, passH } = WING;
  const R = new Room('wing', { ambTop: [0.5, 0.6, 0.56], ambBottom: [0.22, 0.28, 0.26], aoDist: 1.0, aoMin: 0.5 });

  // ---- textures
  R.tex('tilewall', () => {
    // glazed brick tiles (stretcher bond), white grout, a glossy streak
    const c = new Canvas(32, 32, hex('#d8e8e0')), N = noise2(12), r = rng(3);
    for (let row = 0; row < 4; row++) for (let k = -1; k < 3; k++) {
      const x = k * 16 + (row % 2) * 8, y = row * 8;
      c.rect(x + 1, y + 1, 15, 7, scale(MINT, 0.92 + r() * 0.12));
      c.rect(x + 2, y + 2, 10, 1, mix(MINT, WHITE, 0.45));
    }
    c.map((x, y, p) => scale(p, 0.96 + 0.06 * N(x / 3, y / 3)));
    c.fmt = 'ci8'; return c;
  });
  R.tex('lino', () => {
    // speckled grey-green linoleum squares
    const c = new Canvas(32, 32, FLOOR), r = rng(8);
    for (let k = 0; k < 140; k++) c.set(Math.floor(r() * 32), Math.floor(r() * 32), r() < 0.5 ? scale(FLOOR, 0.8) : scale(FLOOR, 1.18));
    c.rect(0, 0, 32, 1, scale(FLOOR, 0.75)); c.rect(0, 0, 1, 32, scale(FLOOR, 0.75));
    c.fmt = 'ci8'; return c;
  });
  R.tex('ceil', () => {
    // acoustic ceiling tiles: off-white, pinholes, a grid
    const c = new Canvas(32, 32, hex('#e4ece6')), r = rng(2);
    for (let k = 0; k < 90; k++) c.set(Math.floor(r() * 32), Math.floor(r() * 32), hex('#b8c4bc'));
    c.rect(0, 0, 32, 1, hex('#9aa8a0')); c.rect(0, 0, 1, 32, hex('#9aa8a0'));
    c.fmt = 'ci4'; return c;
  });
  R.tex('scan', () => {
    // a CCTV picture: a corridor in perspective, a door, a time stamp, scan lines (it rolls: the scroll)
    const c = new Canvas(32, 32, hex('#0c1a12')), N = noise2(6);
    const G = hex('#7ad89a');
    c.poly([[10, 10], [22, 10], [31, 31], [1, 31]], hex('#1c3a26'));
    c.line(10, 10, 1, 31, 0.8, scale(G, 0.8)); c.line(22, 10, 31, 31, 0.8, scale(G, 0.8));
    c.rect(10, 4, 12, 6, hex('#16301f')); c.rect(13, 4, 5, 6, hex('#2e5a3c'));
    c.rect(2, 2, 9, 2, G); c.rect(23, 2, 6, 2, scale(G, 0.7));
    c.map((x, y, p) => scale(p, (y % 2 ? 0.6 : 1.0) * (0.85 + 0.3 * N(x / 2, y / 8))));
    c.fmt = 'ci8'; return c;
  });
  R.tex('vhs', () => {
    // a shelf of VHS tapes seen end on: black spines, white labels, a few coloured cases
    const c = new Canvas(32, 16, hex('#0c0c0e')), r = rng(17);
    let x = 0;
    while (x < 32) {
      const w = 3 + Math.floor(r() * 2), col = r() < 0.2 ? hex(['#2a3a8a', '#8a2a2a', '#d8d0b0'][Math.floor(r() * 3)]) : hex('#16161a');
      c.rect(x, 1, w - 0.5, 15, col);
      c.rect(x + 0.6, 3 + Math.floor(r() * 3), w - 1.7, 6, hex('#e8e8e0'));
      c.rect(x + 0.8, 5 + Math.floor(r() * 3), w - 2.2, 0.6, hex('#404040'));
      x += w;
    }
    c.fmt = 'ci8'; return c;
  });
  R.tex('drawer', () => {
    // a filing cabinet's front: four drawers, label slots, pulls
    const c = new Canvas(16, 32, STEEL);
    for (let k = 0; k < 4; k++) {
      const y = k * 8;
      c.rect(0, y, 16, 1, scale(STEEL, 0.6)); c.rect(1, y + 1, 14, 6, scale(STEEL, 1.05));
      c.rect(6, y + 2, 4, 1.5, hex('#f0ece0')); c.rect(5, y + 4.5, 6, 1, scale(STEEL, 0.5));
    }
    c.fmt = 'ci4'; return c;
  });

  R.tex('static', () => {
    // CRT snow: grey speckle (it jumps about: the scroll)
    const c = new Canvas(32, 32, hex('#303634')), r = rng(41);
    c.map(() => { const v = r(); return v < 0.33 ? hex('#1a1e1c') : v < 0.66 ? hex('#7a827e') : hex('#d8e0dc'); });
    c.fmt = 'ci4'; return c;
  });
  R.tex('photo', () => {
    // pinned surveillance photos: a grey snapshot (a figure, a car, a doorway), a white border
    const c = new Canvas(16, 16, hex('#f0eee6')), r = rng(9);
    c.rect(1, 1, 14, 10, hex('#5a625e'));
    c.rect(2, 7, 12, 4, hex('#3a403e'));
    c.ellipse(6, 5, 1.6, 1.6, hex('#9aa29e')); c.rect(4.6, 6.4, 2.8, 4, hex('#8a928e'));
    c.rect(9, 6, 5, 3, hex('#2a302e')); c.rect(10, 4.5, 3, 2, hex('#2a302e'));
    for (let k = 0; k < 3; k++) c.rect(2, 12.5 + k * 1.1, 6 + r() * 6, 0.5, hex('#4a4a52'));
    c.fmt = 'ci4'; return c;
  });

  const tileW = R.mat('tilewall', { tex: 'tilewall', texM: [1.2, 0.6], lum: 1.05 });
  const paint = R.mat('paint', { color: PAINT });
  const trim = R.mat('trim', { color: MINT_D });
  const lino = R.mat('lino', { tex: 'lino', texM: [1.0, 1.0] });
  const ceilM = R.mat('ceil', { tex: 'ceil', texM: [1.2, 1.2], ao: false });
  const screen = R.mat('screen', { tex: 'scan', texM: [0.56, 0.44], emit: 1.0, dyn: 'screen', scroll: 'scan', ao: false });
  const vhs = R.mat('vhs', { tex: 'vhs', texM: [0.7, 0.3] });
  const drawer = R.mat('drawer', { tex: 'drawer', texM: [0.8, 1.4], cms: 2, cmt: 2 });
  const tube = R.mat('tube', { color: [255, 255, 255], emit: 1.0, dyn: 'tube', ao: false });
  const steel = R.mat('steel', { color: STEEL, lum: 1.1 });
  const steelD = R.mat('steelD', { color: scale(STEEL, 0.6) });
  const housing = R.mat('housing', { color: hex('#dfe6e0') });
  const crt = R.mat('crt', { color: hex('#3a403e') });
  const desk = R.mat('desk', { color: hex('#6a7a72') });
  const deskTop = R.mat('deskTop', { color: hex('#a8b4ac'), lum: 1.1 });
  const sheet = R.mat('sheet', { color: WHITE, lum: 1.1 });
  const blanket = R.mat('blanket', { color: GREEN });
  const blanketL = R.mat('blanketL', { color: mix(GREEN, WHITE, 0.25) });
  const wood = R.mat('wood', { color: WOOD });
  const black = R.mat('black', { color: hex('#121416') });
  const lampShade = R.mat('lampShade', { color: hex('#f4e8c0'), emit: 0.95, ao: false });
  const clockFace = R.mat('clockFace', { color: hex('#f4f4ee'), lum: 1.2 });
  const red = R.mat('red', { color: hex('#ff3020'), emit: 1.0, ao: false });
  const exitM = R.mat('exit', { color: hex('#40ff80'), emit: 1.0, ao: false });
  const passM = R.mat('passage', { color: hex('#3a3430'), lum: 0.45, ao: false });
  const voidM = R.mat('void', { color: [3, 3, 4], emit: 1.0, ao: false });
  const steelDoor = R.mat('steelDoor', { color: hex('#7a8a84') });
  const rug = R.mat('rug', { color: hex('#6a8a7a'), layer: 'decal' });
  const snow = R.mat('snow', { tex: 'static', texM: [0.5, 0.5], emit: 1.0, dyn: 'screen', scroll: 'static', ao: false });
  const tube2 = R.mat('tube2', { color: [255, 255, 255], emit: 1.0, dyn: 'tube2', ao: false });
  const photo = R.mat('photo', { tex: 'photo', texM: [1, 1], cms: 2, cmt: 2, lum: 1.1 });
  const string = R.mat('string', { color: hex('#e01818'), emit: 0.85, ao: false });
  const silver = R.mat('silver', { color: hex('#c8ccd0'), lum: 1.25 });
  const reelTape = R.mat('reelTape', { color: hex('#4a3020') });
  const ledG = R.mat('ledG', { color: hex('#50ff70'), emit: 1.0, ao: false });
  const manila = R.mat('manila', { color: hex('#e0c890'), lum: 1.1 });
  const folderR = R.mat('folderR', { color: hex('#c03028') });
  const cork = R.mat('cork', { color: hex('#a87a4a') }), paper = R.mat('paper', { color: hex('#f2f0e6'), lum: 1.1 });

  // a wall run: glazed tile to tileH, a dark green trim, pale paint above; collision optional. (a, b): the room on
  // the left of a -> b
  const wallRun = (ax, az, bx, bz, y0, y1, col = true) => {
    if (y0 < tileH) R.wall(tileW, ax, az, bx, bz, y0, Math.min(y1, tileH), 1.2, { col: null });
    if (y1 > tileH) R.wall(paint, ax, az, bx, bz, Math.max(y0, tileH), y1, 2.4, { col: null });
    if (y0 < tileH && y1 > tileH) {
      // (a hair off the wall, into the room: the room is on the left of a -> b)
      const L = Math.hypot(bx - ax, bz - az), nx = (bz - az) / L * 0.02, nz = -(bx - ax) / L * 0.02;
      R.wall(trim, ax + nx, az + nz, bx + nx, bz + nz, tileH - 0.06, tileH + 0.06, 8, { col: null });
    }
    if (col) R.colWall(ax, az, bx, bz, y0, y1);
  };

  // ---- the corridor's floor (collision in 10 m pieces) and ceiling
  for (let x = x0; x < x1 - 0.01; x += 10) {
    R.floorRect(lino, x, z0, x + 10, z1, 0, 2, { col: null });
    R.colQuad('floor', [x, 0, z1], [x + 10, 0, z1], [x + 10, 0, z0], [x, 0, z0]);
    R.ceilRect(ceilM, x, z0, x + 10, z1, H, 2.5, { col: null });
    R.colQuad('ceil', [x, H, z0], [x + 10, H, z0], [x + 10, H, z1], [x, H, z1]);
  }
  // the long walls: north with the three bedroom doorways (a partition 0.2 thick), south plain
  const zN = z0, zNb = z0 - 0.2;
  let xa = x0;
  for (const xc of rooms) {
    wallRun(xc - door, zN, xa, zN, 0, H);        // (corridor side: travelling west keeps the corridor on the left)
    wallRun(xc + door, zN, xc - door, zN, doorH, H);
    // the jambs and the lintel
    vq(R, trim, [xc - door, zN], [xc - door, zNb], 0, doorH, [1, 0]);
    vq(R, trim, [xc + door, zN], [xc + door, zNb], 0, doorH, [-1, 0]);
    R.quad(trim, [xc - door, doorH, zNb], [xc + door, doorH, zNb], [xc + door, doorH, zN], [xc - door, doorH, zN]);
    R.colWall(xc - door, zNb, xc - door, zN, 0, H, 'wall');
    R.colWall(xc + door, zN, xc + door, zNb, 0, H, 'wall');
    xa = xc + door;
  }
  wallRun(x1, zN, xa, zN, 0, H);
  wallRun(x0, z1, x1, z1, 0, H);
  // the west end: a heavy steel door (shut), an exit light over it
  wallRun(x0, z0, x0, z1, 0, H);
  R.with(() => {
    R.translate(x0 + 0.02, 0, 0);
    box(R, steelD, 0, 0, -1.0, 0.06, 2.6, 1.0, { skip: { w: true, bottom: true } });
    box(R, steelDoor, 0.06, 0.05, -0.92, 0.1, 2.5, 0.92, { skip: { w: true, bottom: true } });
    box(R, steel, 0.1, 1.05, -0.8, 0.16, 1.12, 0.6, { skip: { w: true } });
    box(R, black, 0, 2.85, -0.35, 0.12, 3.15, 0.35, { skip: { w: true } });
    box(R, exitM, 0.12, 2.9, -0.28, 0.125, 3.1, 0.28, { skip: { w: true, bottom: true, top: true } });
  });
  // the east end: an opening the bookcase stands in front of, a dark passage behind it
  wallRun(x1, z1, x1, passW, 0, H);
  wallRun(x1, -passW, x1, z0, 0, H);
  wallRun(x1, passW, x1, -passW, passH, H);
  {
    const px1 = x1 + pass;
    R.floorRect(passM, x1, -passW, px1, passW, 0, 1.6, { col: null });
    R.colQuad('floor', [x1 - 0.2, 0, passW], [px1, 0, passW], [px1, 0, -passW], [x1 - 0.2, 0, -passW]);
    R.ceilRect(passM, x1, -passW, px1, passW, passH, 1.6);
    R.wall(passM, px1, -passW, x1, -passW, 0, passH, 1.2);
    R.wall(passM, x1, passW, px1, passW, 0, passH, 1.2);
    R.wall(voidM, px1, passW, px1, -passW, 0, passH, 3);
    // the opening's reveal (the corridor wall's thickness, 0.2)
    R.quad(trim, [x1, passH, -passW], [x1 + 0.2, passH, -passW], [x1 + 0.2, passH, passW], [x1, passH, passW]);
    R.light([x1 + 1.2, 1.5, 0], [-0.25, -0.3, -0.28], 3.5);
  }
  R.anchor('wall', [19.9, 0, 0], -90);

  // ---- the bedrooms (north): plain, tidy, each with a made bed, a night table and lamp, a clock, a chair, a rug
  for (const xc of rooms) {
    const rx0 = xc - roomW / 2, rx1 = xc + roomW / 2, rz0 = zNb - roomD, rz1 = zNb;
    R.floorRect(lino, rx0, rz0, rx1, rz1, 0, 1.5, { col: null });
    R.colQuad('floor', [rx0, 0, rz1 + 0.21], [rx1, 0, rz1 + 0.21], [rx1, 0, rz0], [rx0, 0, rz0]);
    R.ceilRect(ceilM, rx0, rz0, rx1, rz1, roomH, 1.5);
    wallRun(rx0, rz0, rx0, rz1, 0, roomH);       // west (travel +z: the room on the left = east)
    wallRun(rx1, rz1, rx1, rz0, 0, roomH);       // east
    wallRun(rx1, rz0, rx0, rz0, 0, roomH);       // north
    wallRun(rx0, rz1, xc - door, rz1, 0, roomH); // the partition's room side
    wallRun(xc + door, rz1, rx1, rz1, 0, roomH);
    wallRun(xc - door, rz1, xc + door, rz1, doorH, roomH, false);
    // the corridor's ceiling over the partition top (H) vs the room's (roomH): the wall above the room's ceiling is
    // hidden; the room's light
    R.light([xc, roomH - 0.4, rz0 + roomD / 2], [0.55, 0.62, 0.55], 5.2);
    // the fixture
    R.with(() => { R.translate(xc, roomH, rz0 + roomD / 2); box(R, housing, -0.7, -0.1, -0.16, 0.7, 0, 0.16, { skip: { top: true } }); R.quad(tube, [-0.62, -0.101, 0.1], [0.62, -0.101, 0.1], [0.62, -0.101, -0.1], [-0.62, -0.101, -0.1], { flip: true }); });
    // the bed: head at the north wall, a steel tube frame, a white sheet, a green blanket folded back, a pillow
    const bx = xc - 0.9, bw = 0.55, bz0 = rz0 + 0.05, bz1 = rz0 + 2.15;
    R.with(() => {
      R.translate(bx, 0, 0);
      for (const [z, h] of [[bz0 + 0.04, 1.05], [bz1 - 0.04, 0.75]]) {
        for (const sx of [-1, 1]) beam(R, steel, [sx * bw, 0, z], [sx * bw, h, z], 0.03);
        beam(R, steel, [-bw, h, z], [bw, h, z], 0.03);
        beam(R, steel, [-bw, h - 0.25, z], [bw, h - 0.25, z], 0.02);
      }
      box(R, steelD, -bw, 0.3, bz0, bw, 0.38, bz1, { skip: { top: true } });
      box(R, sheet, -bw + 0.03, 0.38, bz0 + 0.06, bw - 0.03, 0.56, bz1 - 0.06, { skip: { bottom: true } });
      box(R, blanket, -bw + 0.01, 0.42, bz0 + 0.75, bw - 0.01, 0.59, bz1 - 0.04, { skip: { bottom: true } });
      box(R, blanketL, -bw + 0.01, 0.59, bz0 + 0.75, bw - 0.01, 0.62, bz0 + 1.0, { skip: { bottom: true } });
      box(R, sheet, -bw + 0.1, 0.56, bz0 + 0.12, bw - 0.1, 0.68, bz0 + 0.55, { skip: { bottom: true } });
    });
    R.colSolid(bx - bw, 0, bz0, bx + bw, 0.6, bz1);
    // the night table with a lamp
    R.with(() => {
      R.translate(xc + 0.2, 0, rz0 + 0.35);
      box(R, wood, -0.25, 0, -0.22, 0.25, 0.6, 0.22, { skip: { bottom: true } });
      box(R, black, -0.18, 0.4, 0.221, 0.18, 0.42, 0.222, { skip: { bottom: true, n: true } });
      prism(R, steel, 4, 0.08, 0.6, 0.62, { a0: 45, top: steel });
      prism(R, steel, 4, 0.015, 0.62, 0.9, { a0: 45 });
      prism(R, lampShade, 6, 0.16, 0.9, 1.08, { r1: 0.09, top: lampShade });
    });
    R.colSolid(xc - 0.05, 0, rz0 + 0.13, xc + 0.45, 0.6, rz0 + 0.57);
    R.light([xc + 0.2, 1.1, rz0 + 0.45], [0.45, 0.38, 0.2], 2.2);
    // a chair by the east wall, a rug, the clock over the bed
    R.with(() => {
      R.translate(rx1 - 0.6, 0, rz0 + 2.4); R.rotateY(-90);
      for (const [lx, lz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) beam(R, steel, [lx, 0, lz], [lx, 0.45, lz], 0.02);
      box(R, wood, -0.23, 0.45, -0.23, 0.23, 0.5, 0.23);
      box(R, wood, -0.23, 0.5, -0.23, 0.23, 0.95, -0.19, { skip: { bottom: true } });
    });
    R.colSolid(rx1 - 0.85, 0, rz0 + 2.15, rx1 - 0.35, 0.5, rz0 + 2.65);
    R.floorRect(rug, xc - 0.2, rz0 + 2.3, xc + 1.4, rz0 + 3.5, 0.005, 2, { col: null });
    R.with(() => {
      R.translate(bx, 2.1, rz0 + 0.01); R.rotateX(90);
      prism(R, black, 10, 0.2, 0, 0.04, { top: clockFace });
      R.translate(0, 0.041, 0);
      box(R, black, -0.006, 0, -0.14, 0.006, 0.005, 0.01); box(R, black, -0.006, 0, -0.01, 0.1, 0.005, 0.01);
    });
    // a low desk against the east wall with a TV on a camera feed (or snow) and a VCR; the case board over it
    R.with(() => {
      R.translate(rx1, 0, rz0 + 0.8); R.rotateY(90);
      box(R, wood, -0.6, 0, 0.02, 0.6, 0.66, 0.55, { skip: { n: true, bottom: true } });
      R.translate(0, 0.66, 0.06);
      vcr(R, 0);
      R.translate(0, 0.09, 0);
      crtSet(R, 0.5, 0.42, 0.4, xc === 0, Math.round(xc * 5 + 400));
    });
    R.colSolid(rx1 - 0.55, 0, rz0 + 0.2, rx1, 1.2, rz0 + 1.4);
    R.with(() => { R.translate(rx1 - 0.01, 1.4, rz0 + 0.8); R.rotateY(90); corkBoard(R, Math.round(xc * 3 + 500), 0.55, 0.8, true); });
    // a small black camera dome in the room's south-east corner (watched, like the rest)
    R.with(() => { R.translate(rx1 - 0.3, roomH, rz1 - 0.3); prism(R, black, 6, 0.12, -0.12, 0, { r1: 0.12, bottom: black }); box(R, red, -0.02, -0.14, 0.08, 0.02, -0.12, 0.1); });
  }

  // ---- the south wall's furniture: monitor banks, VHS shelves, filing cabinets (all within 0.8 m of the wall)
  const monitorBank = (xa0, xa1) => {
    const dz0 = z1 - 0.8;
    // the console desk
    box(R, desk, xa0, 0, dz0, xa1, 0.82, z1, { skip: { bottom: true, s: true } });
    box(R, deskTop, xa0 - 0.03, 0.82, dz0 - 0.05, xa1 + 0.03, 0.86, z1, { skip: { s: true } });
    R.colSolid(xa0 - 0.03, 0, dz0 - 0.05, xa1 + 0.03, 0.86, z1);
    // keyboards and a joystick panel
    for (let x = xa0 + 0.5; x < xa1 - 0.4; x += 1.3) box(R, crt, x - 0.25, 0.86, dz0 + 0.05, x + 0.25, 0.89, dz0 + 0.25, { skip: { bottom: true } });
    // three rows of monitors on a rack
    const mw = 0.62, n = Math.floor((xa1 - xa0) / mw), off = (xa1 - xa0 - n * mw) / 2;
    const r = rng(Math.round(xa0 * 7 + 100));
    for (let row = 0; row < 3; row++) for (let k = 0; k < n; k++) {
      const mx0 = xa0 + off + k * mw + 0.02, mx1 = mx0 + mw - 0.04, my0 = 0.92 + row * 0.56, my1 = my0 + 0.52, mz0 = z1 - 0.55;
      box(R, crt, mx0, my0, mz0, mx1, my1, z1 - 0.02, { skip: { s: true, ...(row ? { bottom: true } : {}) } });
      const u0 = Math.floor(r() * 4) * 0.14, v0 = Math.floor(r() * 4) * 0.11;
      R.quad(screen, [mx1 - 0.05, my0 + 0.05, mz0 - 0.005], [mx0 + 0.05, my0 + 0.05, mz0 - 0.005], [mx0 + 0.05, my1 - 0.05, mz0 - 0.005], [mx1 - 0.05, my1 - 0.05, mz0 - 0.005], { uv: [[u0, v0 + 0.44], [u0 + 0.56, v0 + 0.44], [u0 + 0.56, v0], [u0, v0]] });
    }
    R.colSolid(xa0, 0.86, z1 - 0.57, xa1, 2.6, z1);
    R.light([(xa0 + xa1) / 2, 1.6, z1 - 1.4], [0.15, 0.4, 0.22], 3.2);
  };
  const vhsShelf = (xa0, xa1) => {
    const sz0 = z1 - 0.42, h = 2.5;
    box(R, wood, xa0, 0, sz0, xa0 + 0.05, h, z1, { skip: { s: true, bottom: true } });
    box(R, wood, xa1 - 0.05, 0, sz0, xa1, h, z1, { skip: { s: true, bottom: true } });
    vq(R, wood, [xa0, z1 - 0.01], [xa1, z1 - 0.01], 0, h, [0, -1]);
    for (let k = 0; k < 6; k++) {
      const y = 0.08 + k * 0.42;
      box(R, wood, xa0 + 0.05, y - 0.03, sz0, xa1 - 0.05, y, z1, { skip: { s: true, ...(k ? {} : { bottom: true }) } });
      if (k < 5) R.quad(vhs, [xa1 - 0.05, y, z1 - 0.12], [xa0 + 0.05, y, z1 - 0.12], [xa0 + 0.05, y + 0.3, z1 - 0.12], [xa1 - 0.05, y + 0.3, z1 - 0.12], { uv: [[(xa1 - xa0) + k * 0.37, 0.3], [k * 0.37, 0.3], [k * 0.37, 0], [(xa1 - xa0) + k * 0.37, 0]] });
    }
    box(R, wood, xa0, h - 0.04, sz0, xa1, h, z1, { skip: { s: true } });
    R.colSolid(xa0, 0, sz0, xa1, h, z1);
  };
  const cabinets = (xa0, n) => {
    for (let k = 0; k < n; k++) {
      const cx0 = xa0 + k * 0.84, cz0 = z1 - 0.7;
      box(R, steelD, cx0, 0, cz0, cx0 + 0.8, 1.38, z1, { skip: { s: true, bottom: true, n: true } });
      R.quad(drawer, [cx0 + 0.8, 0, cz0], [cx0, 0, cz0], [cx0, 1.38, cz0], [cx0 + 0.8, 1.38, cz0], { uv: [[0.8, 1.4], [0, 1.4], [0, 0], [0.8, 0]] });
      // (a box of tapes or files on some)
      if (k % 2 === 0) box(R, k % 4 ? hexMat('#c8b890') : hexMat('#3a3a40'), cx0 + 0.15, 1.38, cz0 + 0.15, cx0 + 0.6, 1.62, z1 - 0.1, { skip: { bottom: true } });
    }
    R.colSolid(xa0, 0, z1 - 0.7, xa0 + n * 0.84, 1.38, z1);
  };
  const hexMats = new Map();
  function hexMat(h) { if (!hexMats.has(h)) hexMats.set(h, R.mat(`c${h.slice(1)}`, { color: hex(h) })); return hexMats.get(h); }

  // ---- the dressing's pieces (local frames: the front faces +z, the back against z = 0)
  // a cork board's contents (it hangs at the current origin, its face at z 0.05; half-width hw, height ht): pinned
  // photos and notes, red pins, red string from pin to pin
  function corkBoard(R, seed, hw, ht, withFrame) {
    const r = rng(seed), pins = [];
    if (withFrame) {
      box(R, wood, -hw - 0.07, 0, 0, hw + 0.07, ht + 0.07, 0.04, { skip: { n: true } });
      box(R, cork, -hw, 0.07, 0.04, hw, ht, 0.05, { skip: { n: true, bottom: true } });
    }
    const n = Math.max(5, Math.round(hw * 8));
    for (let k = 0; k < n; k++) {
      const w = 0.13 + r() * 0.07, px = -hw + 0.06 + (k + r() * 0.5) * (2 * hw - 0.25) / n, py = 0.14 + r() * (ht - 0.28 - w);
      const isPhoto = k % 3 !== 2;
      R.quad(isPhoto ? photo : paper, [px, py, 0.052], [px + w, py, 0.052], [px + w, py + w * (isPhoto ? 1.0 : 1.3), 0.052], [px, py + w * (isPhoto ? 1.0 : 1.3), 0.052], isPhoto ? { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] } : {});
      const pin = [px + w / 2, py + w * (isPhoto ? 1.0 : 1.3) - 0.02];
      box(R, red, pin[0] - 0.012, pin[1] - 0.012, 0.052, pin[0] + 0.012, pin[1] + 0.012, 0.065, { skip: { n: true } });
      pins.push(pin);
    }
    // the string: each pin to the next, and a few across
    const links = pins.slice(1).map((p, i) => [pins[i], p]);
    for (let k = 0; k + 3 < pins.length; k += 3) links.push([pins[k], pins[k + 3]]);
    for (const [a, b] of links) {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx2 = -dy / L * 0.007, ny2 = dx / L * 0.007;
      R.quad(string, [a[0] - nx2, a[1] - ny2, 0.068], [b[0] - nx2, b[1] - ny2, 0.068], [b[0] + nx2, b[1] + ny2, 0.068], [a[0] + nx2, a[1] + ny2, 0.068]);
    }
  }
  // a CRT on its own (w wide, h high, d deep), its screen on the front; static or a camera feed
  function crtSet(R, w, h, d, snowy, seed) {
    box(R, crt, -w / 2, 0, 0, w / 2, h, d, { skip: { n: true, bottom: true } });
    const m = 0.05, r = rng(seed), u0 = Math.floor(r() * 4) * 0.14, v0 = Math.floor(r() * 4) * 0.11;
    R.quad(snowy ? snow : screen, [-w / 2 + m, m, d + 0.005], [w / 2 - m, m, d + 0.005], [w / 2 - m, h - m, d + 0.005], [-w / 2 + m, h - m, d + 0.005],
      { uv: snowy ? [[0, 0.5], [0.5, 0.5], [0.5, 0], [0, 0]] : [[u0, v0 + 0.44], [u0 + 0.56, v0 + 0.44], [u0 + 0.56, v0], [u0, v0]] });
    box(R, black, w / 2 - 0.09, 0.03, d, w / 2 - 0.05, 0.07, d + 0.01, { skip: { n: true } });
  }
  // a VHS recorder: a black slab, the tape slot, a green clock
  function vcr(R, y) {
    box(R, black, -0.24, y, 0, 0.24, y + 0.09, 0.32, { skip: { n: true } });
    box(R, crt, -0.18, y + 0.035, 0.32, 0.06, y + 0.06, 0.322, { skip: { n: true } });
    R.quad(ledG, [0.1, y + 0.03, 0.323], [0.2, y + 0.03, 0.323], [0.2, y + 0.06, 0.323], [0.1, y + 0.06, 0.323]);
  }
  // a reel-to-reel tape deck standing upright: two reels of brown tape, the heads between them, a VU meter
  function reelDeck(R, y) {
    box(R, steelD, -0.3, y, 0, 0.3, y + 0.62, 0.16, { skip: { n: true } });
    box(R, silver, -0.28, y + 0.02, 0.16, 0.28, y + 0.6, 0.165, { skip: { n: true, bottom: true } });
    for (const sx of [-0.14, 0.14]) R.with(() => {
      R.translate(sx, y + 0.42, 0.165); R.rotateX(90);
      prism(R, silver, 10, 0.12, 0, 0.02, { top: silver });
      prism(R, reelTape, 10, 0.08, 0.02, 0.03, { top: reelTape });
      prism(R, black, 5, 0.025, 0.03, 0.045, { top: black });
    });
    box(R, black, -0.06, y + 0.2, 0.165, 0.06, y + 0.28, 0.2, { skip: { n: true } });
    R.quad(ledG, [-0.22, y + 0.07, 0.167], [-0.06, y + 0.07, 0.167], [-0.06, y + 0.13, 0.167], [-0.22, y + 0.13, 0.167]);
    for (let k = 0; k < 4; k++) box(R, black, 0.04 + k * 0.05, y + 0.07, 0.165, 0.07 + k * 0.05, y + 0.1, 0.18, { skip: { n: true } });
  }
  // a surveillance desk (w wide, 0.6 deep): grey steel, a reel deck, a stack of VCRs, a CRT with a feed, papers
  function spyDesk(R, w, seed) {
    const h = 0.78;
    box(R, desk, -w / 2, 0, 0.05, w / 2, h - 0.04, 0.6, { skip: { n: true, bottom: true } });
    box(R, deskTop, -w / 2 - 0.02, h - 0.04, 0, w / 2 + 0.02, h, 0.63, { skip: { n: true } });
    R.with(() => { R.translate(-w / 2 + 0.38, h, 0.08); reelDeck(R, 0); });
    R.with(() => { R.translate(0.05, h, 0.12); vcr(R, 0); vcr(R, 0.1); vcr(R, 0.2); });
    R.with(() => { R.translate(w / 2 - 0.36, h, 0.06); crtSet(R, 0.5, 0.44, 0.44, false, seed); });
    R.quad(paper, [-0.25, h + 0.002, 0.45], [0.05, h + 0.002, 0.52], [0.03, h + 0.002, 0.3], [-0.27, h + 0.002, 0.24]);
  }
  // a pair of filing cabinets, one drawer pulled open with folders standing up in it
  function openCabinets(R, seed) {
    const r = rng(seed);
    for (let k = 0; k < 2; k++) {
      const cx0 = -0.82 + k * 0.84;
      box(R, steelD, cx0, 0, 0, cx0 + 0.8, 1.38, 0.62, { skip: { n: true, bottom: true, s: true } });
      R.quad(drawer, [cx0, 0, 0.62], [cx0 + 0.8, 0, 0.62], [cx0 + 0.8, 1.38, 0.62], [cx0, 1.38, 0.62], { uv: [[0, 1.4], [0.8, 1.4], [0.8, 0], [0, 0]] });
      if (k === 1) {
        // the open drawer (the third from the bottom), 0.4 out, folders and their tabs in it
        const y0 = 0.72, y1 = 1.0, ox0 = cx0 + 0.06, ox1 = cx0 + 0.74;
        box(R, steel, ox0, y0, 0.62, ox1, y1, 1.02, { skip: { n: true, top: true } });
        for (let f = 0; f < 7; f++) {
          const fx = ox0 + 0.06 + f * 0.088, tall = 0.12 + r() * 0.1;
          box(R, f % 3 === 1 ? folderR : manila, fx, y0 + 0.02, 0.66, fx + 0.06, y1 + tall, 0.98, { skip: { bottom: true, n: true } });
        }
      }
      if (k === 0) R.quad(paper, [cx0 + 0.15, 1.381, 0.15], [cx0 + 0.55, 1.381, 0.2], [cx0 + 0.52, 1.381, 0.5], [cx0 + 0.12, 1.381, 0.45]);
    }
  }
  // a wall of CRTs on a steel rack (w wide): rows of monitors, some on camera feeds, some on snow, a console
  function crtWall(R, w, rows, seed) {
    const r = rng(seed), mw = 0.58, n = Math.floor(w / mw), off = (w - n * mw) / 2;
    box(R, steelD, -w / 2, 0, 0, w / 2, 0.8, 0.62, { skip: { n: true, bottom: true } });
    box(R, deskTop, -w / 2 - 0.02, 0.8, 0, w / 2 + 0.02, 0.84, 0.66, { skip: { n: true } });
    for (let x = -w / 2 + 0.5; x < w / 2 - 0.4; x += 1.2) box(R, crt, x - 0.22, 0.84, 0.38, x + 0.22, 0.87, 0.58, { skip: { bottom: true, n: true } });
    for (let row = 0; row < rows; row++) for (let k = 0; k < n; k++) R.with(() => {
      R.translate(-w / 2 + off + k * mw + mw / 2, 0.9 + row * 0.52, 0.02);
      crtSet(R, mw - 0.04, 0.48, 0.4, r() < 0.3, seed * 31 + row * 7 + k);
    });
  }
  // the north wall's pieces (x spans; the hand rail breaks there)
  const NORTH = [[-7.35, -4.85], [3.65, 6.15], [7.15, 8.85], [13.4, 18.6]];
  cabinets(-19.2, 3);
  monitorBank(-14.2, -8.6);
  vhsShelf(-7.6, -3.4);
  monitorBank(-1.8, 3.8);
  cabinets(4.8, 3);
  vhsShelf(8.2, 11.6);
  monitorBank(12.6, 17.4);
  // the north wall: two surveillance desks under the cork boards, a pair of cabinets with a drawer pulled open,
  // a wall of CRTs by the hall's end (all within 0.65 m of the wall: the corridor stays 4.5 m clear)
  for (const [xa0, xa1, kind] of [[NORTH[0][0], NORTH[0][1], 'desk'], [NORTH[1][0], NORTH[1][1], 'desk'], [NORTH[2][0], NORTH[2][1], 'cab'], [NORTH[3][0], NORTH[3][1], 'crt']]) {
    const xc = (xa0 + xa1) / 2;
    R.with(() => {
      R.translate(xc, 0, zN);
      if (kind === 'desk') spyDesk(R, xa1 - xa0, Math.round(xc * 13 + 50));
      else if (kind === 'cab') openCabinets(R, 77);
      else crtWall(R, xa1 - xa0, 3, 23);
    });
    if (kind === 'desk') { R.colSolid(xa0, 0, zN, xa1, 0.78, zN + 0.63); R.colSolid(xa0, 0.78, zN, xa1, 1.42, zN + 0.58); }
    else if (kind === 'cab') { R.colSolid(xa0, 0, zN, xa1, 1.38, zN + 0.62); R.colSolid(xc + 0.08, 0.72, zN + 0.62, xc + 0.76, 1.0, zN + 1.02); }
    else { R.colSolid(xa0, 0, zN, xa1, 0.84, zN + 0.66); R.colSolid(xa0, 0.84, zN, xa1, 2.5, zN + 0.44); R.light([xc, 1.6, zN + 1.4], [0.15, 0.4, 0.22], 3.2); }
  }
  // the case board over the cabinets: photos and red string
  R.with(() => { R.translate((NORTH[2][0] + NORTH[2][1]) / 2, 1.55, zN + 0.01); corkBoard(R, 911, 0.8, 0.95, true); });
  // a hand rail along the north wall's runs
  {
    // (broken where furniture stands against the north wall)
    const gaps = [[x0, x0 + 0.3], ...rooms.map((xc) => [xc - door - 0.2, xc + door + 0.2]), ...NORTH, [x1 - 0.3, x1]].sort((a, b) => a[0] - b[0]);
    let xs = x0;
    for (const [g0, g1] of gaps) { if (g0 - xs > 0.3) beam(R, steel, [xs, 0.95, zN + 0.08], [g0, 0.95, zN + 0.08], 0.025); xs = Math.max(xs, g1); }
  }
  // notice boards between the doorways (papers pinned on cork), a bench, a water cooler by the west door
  for (const nx of [-16.5, -5.5, 5.5]) {
    R.with(() => {
      R.translate(nx, 1.4, zN + 0.01);
      box(R, wood, -0.85, 0, 0, 0.85, 1.0, 0.04, { skip: { n: true } });
      box(R, cork, -0.78, 0.07, 0.04, 0.78, 0.93, 0.05, { skip: { n: true, bottom: true } });
      corkBoard(R, Math.round(nx * 10 + 300), 0.78, 0.93, false);
    });
  }
  R.with(() => {
    R.translate(-14, 0, zN + 0.3);
    for (const bx2 of [-0.8, 0.8]) box(R, steel, bx2 - 0.03, 0, -0.15, bx2 + 0.03, 0.42, 0.15, { skip: { bottom: true } });
    box(R, wood, -1.0, 0.42, -0.18, 1.0, 0.47, 0.18);
  });
  R.colSolid(-15, 0, zN, -13, 0.47, zN + 0.48);
  R.with(() => {
    R.translate(-18.9, 0, zN + 0.35);
    box(R, housing, -0.2, 0, -0.2, 0.2, 1.0, 0.2, { skip: { bottom: true } });
    prism(R, R.mat('water', { color: hex('#7ac0e8'), lum: 1.2 }), 8, 0.16, 1.0, 1.45, { top: housing });
  });
  R.colSolid(-19.1, 0, zN + 0.15, -18.7, 1.45, zN + 0.55);
  // CCTV cameras mount on the south wall over the banks (objects at these anchors)
  [-15, -5, 5, 15].forEach((x, i) => R.anchor(`cam${i + 1}`, [x, 3.3, 2.9], 180));
  // ... and on the north wall, facing south (cam5..7), all following Mario (e64t_props.c)
  [-8, 2, 19].forEach((x, i) => R.anchor(`cam${i + 5}`, [x, 3.3, -2.9], 0));

  // ---- the fluorescent fixtures along the corridor (every 4 m) and their light
  for (let x = x0 + 2; x < x1; x += 4) {
    const faulty = x === x0 + 10 || x === x0 + 26;   // (two tubes on the blink: dyn 'tube2')
    R.with(() => {
      R.translate(x, H, 0);
      box(R, housing, -0.75, -0.12, -0.2, 0.75, 0, 0.2, { skip: { top: true } });
      R.quad(faulty ? tube2 : tube, [-0.68, -0.121, 0.14], [0.68, -0.121, 0.14], [0.68, -0.121, -0.14], [-0.68, -0.121, -0.14], { flip: true });
    });
    R.light([x, H - 0.4, 0], [0.42, 0.55, 0.48], 5.5);
  }

  // ---- anchors: the way in (Mario falls in at the west end), the foes, the bookcase
  R.anchor('entry', [-14, 3.2, 0], 90);
  [[-10, 1], [-6, -1.5], [-2, 1.5], [3, -1], [8, 1.5], [13, -1]].forEach(([x, z], i) => R.anchor(`foe${i + 1}`, [x, 0, z], -90));
  void noise2; void DARK;
  return R;
}
