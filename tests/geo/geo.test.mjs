// Geodata unit tests (node --test tests/geo/). No network: uses a saved Overpass response and the
// fixture scenes in out/scenes/ (scene invariant tests are skipped for scenes that don't exist).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';

import { makeFrame, lonLatToPixel, pixelToLonLat, chooseMetersPerUnit, isWorld, tileRange, metersPerPixel } from '../../web/js/geo/proj.js';
import {
  signedArea, makeOuter, makeHole, clipRingToRect, clipPolylineToRect, cleanRing, isSelfIntersecting, repairPolygon,
  pointInPolygon, area, convexHull, polylineLength,
} from '../../web/js/geo/polygon.js';
import { parseOverpass, joinRings, parseLength, parseColour } from '../../web/js/geo/osm.js';
import { buildFeatures, buildingHeights } from '../../web/js/geo/features.js';
import { HeightGrid, cleanHeights } from '../../web/js/geo/elevation.js';
import { shapeBuildings, shapeRoads } from '../../web/js/geo/terrain.js';
import { sceneToFiles, sceneFromFiles } from '../../web/js/geo/scene_io.js';
import { encodePng, decodePng, loadScene } from '../../web/js/platform_node.js';
import { toZ64, sha1Hex, SM64_US_SHA1 } from '../../web/js/rom.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b} (eps ${eps})`);

// ------------------------------------------------------------------ projection
test('local frame round trip and bbox mapping', () => {
  for (const bb of [[48.2073, 16.37, 48.2096, 16.3743], [40.7571, -73.981, 40.7603, -73.9768], [-33.87, 151.2, -33.84, 151.23], [64.1, -21.95, 64.16, -21.85]]) {
    const f = makeFrame(bb);
    for (const [lon, lat] of [[bb[1], bb[0]], [bb[3], bb[2]], [(bb[1] + bb[3]) / 2, bb[0]], [bb[1] + 0.0007, bb[2] - 0.0003]]) {
      const [x, z] = f.toLocal(lon, lat);
      const [lon2, lat2] = f.toLonLat(x, z);
      near(lon2, lon, 1e-12); near(lat2, lat, 1e-12);
    }
    const [xw, zn] = f.toLocal(bb[1], bb[2]);  // north-west corner
    near(xw, -f.width / 2, 1e-6, 'west edge'); near(zn, -f.height / 2, 1e-6, 'north edge (z = south, so north is negative)');
    const [xe, zs] = f.toLocal(bb[3], bb[0]);
    near(xe, f.width / 2, 1e-6); near(zs, f.height / 2, 1e-6);
  }
  // metric sanity: 0.01 deg of latitude at 48 N is ~1112 m
  const f = makeFrame([48.0, 16.0, 48.01, 16.01]);
  near(f.height, 1112.2, 1.5, 'lat metres');
  near(f.width, 746.2, 1.5, 'lon metres at 48N (WGS84 prime vertical radius)');
});

test('web mercator round trip, tile range, resolution', () => {
  for (const z of [0, 10, 17, 20]) for (const [lon, lat] of [[16.37, 48.2], [-73.98, 40.75], [151.2, -33.86], [0, 0]]) {
    const [px, py] = lonLatToPixel(lon, lat, z);
    const [lon2, lat2] = pixelToLonLat(px, py, z);
    near(lon2, lon, 1e-9); near(lat2, lat, 1e-9);
  }
  const r = tileRange([48.2073, 16.37, 48.2096, 16.3743], 17);
  assert.ok(r.x1 >= r.x0 && r.y1 >= r.y0 && r.x1 - r.x0 < 5);
  near(metersPerPixel(0, 0), 156543.03, 0.1);
});

test('scale choice', () => {
  assert.equal(chooseMetersPerUnit({ w: 250, h: 200 }), 0.01);
  near(chooseMetersPerUnit({ w: 600, h: 300 }), 0.02, 1e-12);
  near(chooseMetersPerUnit({ w: 150, h: 100 }, 'fit'), 0.005, 1e-12);
  // real size: a level up to 300 m, a seamless world (isWorld) up to 1.6 km, shrunk beyond
  assert.equal(chooseMetersPerUnit({ w: 250, h: 200 }, 'real'), 0.01);
  assert.equal(isWorld({ w: 250, h: 200 }, 'real'), false);
  assert.equal(chooseMetersPerUnit({ w: 1200, h: 900 }, 'real'), 0.01);
  assert.equal(isWorld({ w: 1200, h: 900 }, 'real'), true);
  assert.equal(isWorld({ w: 1200, h: 900 }, 'auto'), false);
  near(chooseMetersPerUnit({ w: 1200, h: 900 }), 0.04, 1e-12);
  assert.equal(isWorld({ w: 2000, h: 900 }, 'real'), false);
  near(chooseMetersPerUnit({ w: 2000, h: 900 }, 'real'), 2000 / 30000, 1e-12);
});

// ------------------------------------------------------------------ polygons
test('winding convention: outer rings are CCW seen from above (signed area < 0)', () => {
  // east, then north (= -z), then west: counter-clockwise on a north-up map
  const sq = [[0, 0], [10, 0], [10, -10], [0, -10]];
  assert.ok(signedArea(sq) < 0);
  assert.ok(signedArea(makeOuter(sq.slice().reverse())) < 0);
  assert.ok(signedArea(makeHole(sq)) > 0);
  // outward normal of edge a->b is (-dz, dx): the first edge runs east along the south side, so its
  // outward normal must point south (+z); the second runs north along the east side -> east (+x)
  const nrm = (a, b) => [-(b[1] - a[1]), b[0] - a[0]];
  assert.deepEqual(nrm(sq[0], sq[1]).map((v) => Math.sign(v) || 0), [0, 1]);
  assert.deepEqual(nrm(sq[1], sq[2]).map((v) => Math.sign(v) || 0), [1, 0]);
});

test('clip ring and polyline to a rect', () => {
  const rect = { x0: -5, z0: -5, x1: 5, z1: 5 };
  const r = clipRingToRect([[0, 0], [10, 0], [10, 10], [0, 10]], rect);
  near(area(r), 25, 1e-9);
  const pieces = clipPolylineToRect([[-10, 0], [10, 0], [10, 3], [-10, 3]], rect);
  assert.equal(pieces.length, 2);
  near(polylineLength(pieces[0]), 10, 1e-9);
  assert.equal(clipPolylineToRect([[-10, -10], [-10, 10]], rect).length, 0);
});

test('cleanRing removes duplicates, collinear points and spikes', () => {
  const r = cleanRing([[0, 0], [0.1, 0], [5, 0], [10, 0], [10, 10], [10, 15], [10, 10.0001], [0, 10], [0, 0]]);
  assert.equal(r.length, 4, JSON.stringify(r));
});

test('self-intersection detection and repair', () => {
  const bow = [[0, 0], [10, 10], [10, 0], [0, 10]];
  assert.ok(isSelfIntersecting(bow));
  assert.ok(!isSelfIntersecting([[0, 0], [10, 0], [10, 10], [0, 10]]));
  // a bow-tie is far from its hull: dropped
  assert.equal(repairPolygon(bow, [], null), null);
  // a slightly crossed quad (digitising error) is repaired to its hull
  const nearlyOk = [[0, 0], [10, 0], [10, 10], [5.2, 9.9], [5.4, 10.1], [0, 10]];
  const fixed = repairPolygon(nearlyOk, [], null);
  assert.ok(fixed && signedArea(fixed.outline) < 0);
  assert.ok(signedArea(convexHull(nearlyOk)) < 0);
});

test('point in polygon with holes', () => {
  const o = [[0, 0], [10, 0], [10, -10], [0, -10]], h = [[3, -3], [7, -3], [7, -7], [3, -7]];
  assert.ok(pointInPolygon(1, -1, o, [h]));
  assert.ok(!pointInPolygon(5, -5, o, [h]));
  assert.ok(!pointInPolygon(11, -5, o, [h]));
});

// ------------------------------------------------------------------ OSM parsing
test('tag parsing', () => {
  assert.equal(parseLength('12'), 12); assert.equal(parseLength('12.5 m'), 12.5); assert.equal(parseLength('3,5'), 3.5);
  near(parseLength("40'"), 12.192, 1e-9); assert.equal(parseLength('tall'), null);
  assert.deepEqual(parseColour('#fff'), [255, 255, 255]); assert.deepEqual(parseColour('#8b0000'), [139, 0, 0]);
  assert.ok(parseColour('White')); assert.equal(parseColour('nonsense'), null);
  const h = buildingHeights({ building: 'yes', 'building:levels': '4', 'roof:shape': 'gabled', 'roof:height': '3' }, 200);
  near(h.height, 4 * 3.2 + 3, 1e-9); assert.equal(h.roofShape, 'gabled');
  const t = buildingHeights({ 'building:part': 'yes', height: '30', min_height: '10' }, 100);
  assert.equal(t.height, 30); assert.equal(t.minHeight, 10);
});

test('multipolygon ring joining', () => {
  const rings = joinRings([[1, 2, 3], [3, 4, 5], [5, 6, 1], [10, 11, 12, 10]]);
  assert.equal(rings.length, 2);
  assert.deepEqual(rings[0], [1, 2, 3, 4, 5, 6, 1]);
});

/** Synthetic Overpass answer around (48, 16): edge cases in a 100 m box. */
function syntheticOverpass() {
  const f = makeFrame([47.99955, 15.99933, 48.00045, 16.00067]);   // ~100 x 100 m
  const els = []; let nid = 1;
  const node = (x, z, tags) => { const [lon, lat] = f.toLonLat(x, z); els.push({ type: 'node', id: nid, lat, lon, tags }); return nid++; };
  const way = (id, pts, tags) => { const ids = pts.map(([x, z]) => node(x, z)); ids.push(ids[0]); els.push({ type: 'way', id, nodes: ids, tags }); return id; };
  const line = (id, pts, tags) => { els.push({ type: 'way', id, nodes: pts.map(([x, z]) => node(x, z)), tags }); };
  // clockwise-from-above outline (must be re-wound)
  way(1, [[-40, -40], [-40, -20], [-20, -20], [-20, -40]], { building: 'yes', 'building:levels': '3' });
  // exact duplicate of way 1 (mapped twice)
  way(2, [[-40, -40], [-20, -40], [-20, -20], [-40, -20]], { building: 'yes' });
  // building crossing the east edge -> clipped
  way(3, [[40, 0], [70, 0], [70, 10], [40, 10]], { building: 'commercial', height: '20' });
  // bow-tie -> dropped
  way(4, [[0, 30], [10, 40], [10, 30], [0, 40]], { building: 'yes' });
  // outline with parts inside -> outline replaced by the parts
  way(5, [[0, 0], [20, 0], [20, -20], [0, -20]], { building: 'church' });
  way(6, [[0, 0], [20, 0], [20, -10], [0, -10]], { 'building:part': 'yes', height: '12' });
  way(7, [[0, -10], [20, -10], [20, -20], [0, -20]], { 'building:part': 'yes', height: '40', 'roof:shape': 'pyramidal' });
  // courtyard building as a multipolygon relation
  const outer = way(8, [[-45, 10], [-10, 10], [-10, 45], [-45, 45]], undefined);
  const inner = way(9, [[-35, 20], [-20, 20], [-20, 35], [-35, 35]], undefined);
  els.push({ type: 'relation', id: 100, members: [{ type: 'way', ref: outer, role: 'outer' }, { type: 'way', ref: inner, role: 'inner' }], tags: { type: 'multipolygon', building: 'apartments' } });
  // roads: a street through, a tunnel (dropped)
  line(20, [[-60, 0], [60, 0]], { highway: 'residential' });
  line(21, [[0, -60], [0, 60]], { highway: 'primary', tunnel: 'yes' });
  // tree inside a building (dropped) and one outside (kept)
  node(-30, -30, { natural: 'tree' }); node(30, 30, { natural: 'tree', height: '15' });
  return { json: { elements: els }, frame: f };
}

test('buildings from a synthetic Overpass answer: winding, dedupe, clip, parts, relations, drops', () => {
  const { json, frame } = syntheticOverpass();
  const feats = buildFeatures(frame, parseOverpass(json));
  const half = { x: frame.width / 2, z: frame.height / 2 };
  for (const b of feats.buildings) {
    assert.ok(signedArea(b.outline) < 0, 'outer CCW from above: ' + b.id);
    for (const h of b.holes) assert.ok(signedArea(h) > 0, 'hole CW: ' + b.id);
    for (const [x, z] of b.outline) assert.ok(Math.abs(x) <= half.x + 1e-6 && Math.abs(z) <= half.z + 1e-6, 'inside bbox');
  }
  const ids = feats.buildings.map((b) => b.id).sort();
  assert.deepEqual(ids, ['r100', 'w1', 'w3', 'w6', 'w7'], ids.join(','));   // w2 dup, w4 bow-tie, w5 replaced by parts
  assert.equal(feats.stats.buildingDuplicates, 1);
  const court = feats.buildings.find((b) => b.id === 'r100');
  assert.equal(court.holes.length, 1);
  near(area(court.outline) - area(court.holes[0]), 35 * 35 - 15 * 15, 1);
  const clipped = feats.buildings.find((b) => b.id === 'w3');
  near(Math.max(...clipped.outline.map((p) => p[0])), half.x, 1e-6, 'clipped at the east edge');
  assert.equal(feats.buildings.find((b) => b.id === 'w7').height, 40);
  assert.equal(feats.roads.length, 1, 'tunnel dropped');
  assert.equal(feats.trees.length, 1, 'tree inside building dropped');
});

test('buildings from a saved real Overpass response (Vienna, Stephansplatz)', () => {
  const json = JSON.parse(readFileSync(path.join(ROOT, 'tests/geo/fixtures/overpass_stephansplatz_small.json'), 'utf8'));
  const frame = makeFrame(json.bbox);
  const feats = buildFeatures(frame, parseOverpass(json));
  assert.ok(feats.buildings.length >= 5, 'found buildings: ' + feats.buildings.length);
  assert.ok(feats.roads.length >= 1);
  for (const b of feats.buildings) {
    assert.ok(signedArea(b.outline) < 0);
    assert.ok(!isSelfIntersecting(b.outline), 'no self intersections ' + b.id);
    assert.ok(b.height >= 2 && b.height < 200, 'height ' + b.height);
    assert.ok(b.outline.every(([x, z]) => Math.abs(x) <= frame.width / 2 + 1e-6 && Math.abs(z) <= frame.height / 2 + 1e-6));
    for (let i = 0; i < b.outline.length; i++) {
      const p = b.outline[i], q = b.outline[(i + 1) % b.outline.length];
      assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) >= 0.5 - 1e-9, 'vertices >= 0.5 m apart');
    }
  }
});

// ------------------------------------------------------------------ terrain shaping
test('heights grid sampling, cleaning, flat building base and flat road cross-section', () => {
  const g = new HeightGrid(50, 50, 100, 100);
  for (let r = 0; r <= 50; r++) for (let c = 0; c <= 50; c++) g.h[g.idx(c, r)] = 100 + c * 0.2 + (r === 25 && c === 25 ? 30 : 0); // slope + spike
  cleanHeights(g, { bumpMeters: 6, smoothMeters: 2 });
  near(g.min(), 0, 1e-6, 'relative heights');
  assert.ok(g.get(25, 25) < g.get(24, 25) + 2, 'spike removed');
  near(g.sample(g.vx(10), g.vz(10)), g.get(10, 10), 1e-5, 'sample hits vertices');
  const b = { outline: makeOuter([[-10, -10], [10, -10], [10, 10], [-10, 10]]), holes: [], height: 10, minHeight: 0 };
  shapeBuildings(g, [b]);
  const inside = [g.get(22, 22), g.get(25, 25), g.get(28, 28)];
  assert.ok(Math.max(...inside) - Math.min(...inside) < 1e-5, 'flat base under the footprint');
  assert.ok(b.base <= Math.min(g.sample(-10, 0), g.sample(10, 0)) + 1e-6, 'base at or below the lowest edge');
  near(b.base + b.height, b.groundMean + 10, 1e-6, 'roof stays at ground + tagged height');
  const road = { points: [[-50, 30], [50, 30]], width: 8, bridge: false };
  shapeRoads(g, [road]);
  near(g.sample(0, 28), g.sample(0, 32), 0.05, 'road is flat across its width');
});

// ------------------------------------------------------------------ files
test('PNG codec round trip', () => {
  const img = { width: 7, height: 5, data: new Uint8ClampedArray(7 * 5 * 4).map((_, i) => (i * 37) & 255) };
  const back = decodePng(encodePng(img));
  assert.equal(back.width, 7); assert.equal(back.height, 5);
  assert.deepEqual(Array.from(back.data), Array.from(img.data));
});

test('scene files round trip (in memory)', () => {
  const heights = new Float32Array(3 * 3).map((_, i) => i * 0.5);
  const scene = { version: 1, name: 'T', bbox: { south: 1.1234567, west: 2, north: 1.2, east: 2.1 }, sizeMeters: { w: 10, h: 10 }, metersPerUnit: 0.01,
    ground: { gw: 2, gh: 2, heights, image: { width: 1, height: 1, data: new Uint8ClampedArray(4) } }, buildings: [], roads: [], water: [], trees: [],
    spawn: { x: 0, z: 0, yaw: 0 }, carSpots: [], meta: {} };
  const { json, heights: hb } = sceneToFiles(scene);
  const back = sceneFromFiles(JSON.parse(JSON.stringify(json)), hb, scene.ground.image);
  assert.deepEqual(Array.from(back.ground.heights), Array.from(heights));
  assert.equal(back.bbox.south, 1.1234567);
});

// ------------------------------------------------------------------ ROM helpers
test('ROM byte order conversion and sha1', async () => {
  const z = new Uint8Array([0x80, 0x37, 0x12, 0x40, 1, 2, 3, 4]);
  const v = new Uint8Array([0x37, 0x80, 0x40, 0x12, 2, 1, 4, 3]);
  const n = new Uint8Array([0x40, 0x12, 0x37, 0x80, 4, 3, 2, 1]);
  assert.deepEqual(Array.from(toZ64(v).bytes), Array.from(z)); assert.equal(toZ64(v).format, 'v64');
  assert.deepEqual(Array.from(toZ64(n).bytes), Array.from(z)); assert.equal(toZ64(n).format, 'n64');
  assert.equal(toZ64(z).format, 'z64');
  const data = new Uint8Array(100000).map((_, i) => (i * 7919) & 255);
  const ref = Buffer.from(await webcrypto.subtle.digest('SHA-1', data)).toString('hex');
  assert.equal(await sha1Hex(data), ref);
  // the pure-JS fallback
  const saved = globalThis.crypto.subtle;
  Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
  try { assert.equal(await sha1Hex(data), ref); } finally { Object.defineProperty(globalThis.crypto, 'subtle', { value: saved, configurable: true }); }
  const rom = path.resolve(ROOT, '..', 'Super Mario 64 (USA).z64');
  if (process.env.EARTH64_ROM || existsSync(rom)) assert.equal(await sha1Hex(new Uint8Array(readFileSync(process.env.EARTH64_ROM || rom))), SM64_US_SHA1);
});

// ------------------------------------------------------------------ fixture scene invariants
const SCENES = path.join(ROOT, 'out', 'scenes');
// only scenes made by the geodata pipeline (other parts keep synthetic test scenes in out/scenes too)
const sceneDirs = existsSync(SCENES) ? readdirSync(SCENES).filter((d) => {
  const f = path.join(SCENES, d, 'scene.json');
  if (!existsSync(f)) return false;
  try { return /^earth64-geo/.test(JSON.parse(readFileSync(f, 'utf8')).meta?.generator || ''); } catch { return false; }
}) : [];
for (const d of sceneDirs) {
  test(`scene invariants: ${d}`, async () => {
    const s = await loadScene(path.join(SCENES, d));
    const hx = s.sizeMeters.w / 2, hz = s.sizeMeters.h / 2;
    const f = makeFrame(s.bbox);
    near(f.width, s.sizeMeters.w, 1e-3); near(f.height, s.sizeMeters.h, 1e-3);
    assert.equal(s.ground.heights.length, (s.ground.gw + 1) * (s.ground.gh + 1));
    let mn = Infinity, mx = -Infinity;
    for (const v of s.ground.heights) { assert.ok(Number.isFinite(v)); mn = Math.min(mn, v); mx = Math.max(mx, v); }
    near(mn, 0, 1e-3, 'min height 0');
    assert.ok(s.ground.image.width >= 256 && s.ground.image.height >= 256);
    near(s.ground.image.width / s.ground.image.height, s.sizeMeters.w / s.sizeMeters.h, 0.01, 'image aspect = metric aspect');
    assert.ok(s.metersPerUnit >= 0.01 && s.metersPerUnit * 30000 >= Math.max(s.sizeMeters.w, s.sizeMeters.h) - 1e-6, 'fits +-15000 units');
    const inBox = ([x, z]) => Math.abs(x) <= hx + 1e-3 && Math.abs(z) <= hz + 1e-3;
    for (const b of s.buildings) {
      assert.ok(b.outline.length >= 3 && b.outline.every(inBox), 'building inside bbox ' + b.id);
      assert.ok(signedArea(b.outline) < 0, 'outline CCW ' + b.id);
      for (const h of b.holes || []) assert.ok(signedArea(h) > 0 && h.every(inBox), 'hole CW ' + b.id);
      assert.ok(!isSelfIntersecting(b.outline), 'simple outline ' + b.id);
      assert.ok(b.height > 1 && b.height < 1000 && Number.isFinite(b.base) && b.base > -2 && b.base < mx + 1, 'height/base ' + b.id);
      assert.ok(Array.isArray(b.wallColor) && Array.isArray(b.roofColor) && b.roofColor.length === 3);
    }
    for (const r of s.roads) { assert.ok(r.points.length >= 2 && r.points.every(inBox) && r.width > 0, 'road ' + r.id); }
    for (const w of s.water) { assert.ok(w.outline.every(inBox) && signedArea(w.outline) < 0 && Number.isFinite(w.level), 'water ' + w.id); }
    for (const t of s.trees) assert.ok(inBox([t.x, t.z]) && t.height > 0 && t.radius > 0);
    assert.ok(s.trees.length <= 400);
    const inBuilding = (x, z) => s.buildings.some((b) => pointInPolygon(x, z, b.outline, b.holes));
    const inWater = (x, z) => s.water.some((w) => pointInPolygon(x, z, w.outline, w.holes));
    assert.ok(inBox([s.spawn.x, s.spawn.z]) && !inBuilding(s.spawn.x, s.spawn.z) && !inWater(s.spawn.x, s.spawn.z), 'spawn free');
    assert.ok(Number.isFinite(s.spawn.yaw));
    assert.ok(s.carSpots.length <= 6);
    for (const c of s.carSpots) assert.ok(inBox([c.x, c.z]) && !inBuilding(c.x, c.z) && !inWater(c.x, c.z), 'car spot free');
  });
}
