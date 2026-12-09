// Street life placement (life.js): townsfolk only in built-up places, only on the ground, their spots apart.
//   node tests/n64/life_test.mjs          (also run by tests/n64/run_tests.mjs)
// - townMask: buildings + public streets make a town (a high-rise counts as several buildings); service lanes and
//   paths alone (an island villa) do not
// - floorIndex: a floor over the ground (a roof, a terrace, a landmark's platform) is found, the ground is not
// - buildLife on a small scene: a town with footways and a plaza, a footway out in the country, a footway and a
//   plaza on a raised terrace (the Little St. James temple bug): ways only in the town, none on the terrace; the
//   result passes checkLife; and checkLife does catch a way on the terrace, out of town and two spots on each other
import assert from 'node:assert/strict';
import { buildLife, checkLife, townMask, floorIndex, WAY, SPOT } from '../../web/js/n64/life.js';

const U = 100;   // units a metre (a Real 1:1 world)

// a little town round (0, 0): 12 houses along a residential street, a footway and a plaza between them; a footway
// out in the fields at x 400; a terrace (a 1.5 m platform, 40 x 40 m) at x -300 with a footway and a plaza on it
function scene({ streets = true } = {}) {
  const buildings = [];
  for (let k = 0; k < 12; k++) {
    const x = -60 + (k % 6) * 24, z = k < 6 ? -22 : 22;
    buildings.push({ id: `h${k}`, outline: [[x - 6, z - 5], [x + 6, z - 5], [x + 6, z + 5], [x - 6, z + 5]], holes: [] });
  }
  const roads = [
    { id: 'st', kind: streets ? 'residential' : 'service', drivable: true, width: 6, points: [[-120, 0], [120, 0]] },
    { id: 'f1', kind: 'footway', width: 2, points: [[-50, 8], [50, 8]] },
    { id: 'f2', kind: 'footway', width: 2, points: [[360, 50], [460, 50]] },
    { id: 'f3', kind: 'footway', width: 2, points: [[-315, -10], [-285, -10]] },
  ];
  const sq = (cx, cz, r) => [[cx - r, cz - r], [cx + r, cz - r], [cx + r, cz + r], [cx - r, cz + r]];
  const plazas = [{ id: 'p1', outline: sq(40, 45, 9), holes: [] }, { id: 'p2', outline: sq(-300, 5, 12), holes: [] }];
  return { buildings, roads, plazas, bbox: { south: 48, north: 48.01, west: 16, east: 16.01 } };
}
// the collision: flat ground at y 0 (two big triangles) and the terrace's top at 1.5 m
const TERRACE = [-320 * U, -20 * U, -280 * U, 20 * U];
const TERRACE2 = [20 * U, 3 * U, 36 * U, 14 * U];   // (in the town, over a piece of its footway: a raised platform)
function collision() {
  const g = 600 * U;
  const tri = (a, b, c, kind) => ({ tri: [a, b, c], type: 0, kind });
  const [x0, z0, x1, z1] = TERRACE, h = 1.5 * U;
  return [
    tri([-g, 0, -g], [-g, 0, g], [g, 0, g], 'ground'), tri([-g, 0, -g], [g, 0, g], [g, 0, -g], 'ground'),
    tri([x0, h, z0], [x0, h, z1], [x1, h, z1], 'lm_temple'), tri([x0, h, z0], [x1, h, z1], [x1, h, z0], 'lm_temple'),
    ...(() => { const [a, b, c, d] = TERRACE2; return [tri([a, h, b], [a, h, d], [c, h, d], 'lm_x'), tri([a, h, b], [c, h, d], [c, h, b], 'lm_x')]; })(),
  ];
}
const groundY = () => 0;
const inBuilding = (S) => (x, z) => S.buildings.some((b) => { const o = b.outline; return x / U > o[0][0] && x / U < o[1][0] && z / U > o[0][1] && z / U < o[2][1]; });
const P = { U, lakes: [] };

export async function lifeTests(test) {
  await test('life: townMask -- houses + a public street are a town, the fields and service lanes are not', () => {
    const t = townMask(scene());
    assert.equal(t(0, 8), true);
    assert.equal(t(400, 50), false);
    assert.equal(t(-300, 0), false);
    const t2 = townMask(scene({ streets: false }));
    assert.equal(t2(0, 8), false, 'service lanes alone (an island villa) make no town');
    // a tower district (Dubai Marina): two far-apart high-rises by a primary road are a town; two low halls are not
    const sq = (cx, cz, r) => [[cx - r, cz - r], [cx + r, cz - r], [cx + r, cz + r], [cx - r, cz + r]];
    const towers = (h) => ({ buildings: [{ id: 't1', outline: sq(-40, -30, 20), holes: [], height: h }, { id: 't2', outline: sq(40, 30, 20), holes: [], height: h }],
      roads: [{ id: 'av', kind: 'primary', drivable: true, width: 12, points: [[-150, 0], [150, 0]] }], plazas: [] });
    assert.equal(townMask(towers(150))(0, 0), true, 'high-rises are a town');
    assert.equal(townMask(towers(12))(0, 0), false, 'two low halls are not');
  });

  await test('life: floorIndex -- a terrace over the ground is raised, the ground is not', () => {
    const f = floorIndex(collision(), U);
    assert.equal(f.raised(-300 * U, 0, 0), true);
    assert.equal(f.raised(0, 0, 0), false);
    assert.equal(f.raised(-300 * U, 0, 1.5 * U), false, '(standing on the terrace itself is on its floor)');
    assert.equal(Math.round(f.under(-300 * U, 0, 1.6 * U)), 150);
  });

  const S = scene();
  const L = buildLife({ G: null, P, scene: S, groundY, collision: collision(), inBuilding: inBuilding(S), border: [550 * U, 550 * U], log: () => {} });
  const walks = L.ways.filter((w) => w.flags & (WAY.WALK_C | WAY.WALK_L | WAY.WALK_R));

  await test('life: buildLife -- walking ways in the town only, none out in the fields or on the terraces', () => {
    assert.ok(walks.length > 0, 'the town has its footway');
    const [a, b, c, d] = TERRACE2;
    for (const w of walks) for (let k = 0; k <= 20; k++) {
      const x = w.x0 + ((w.x1 - w.x0) * k) / 20, z = w.z0 + ((w.z1 - w.z0) * k) / 20;
      assert.ok(!(x > a && x < c && z > b && z < d), `a way runs over the raised platform at ${Math.round(x / U)}, ${Math.round(z / U)} m`);
    }
    assert.ok(walks.some((w) => Math.max(w.x0, w.x1) < a) && walks.some((w) => Math.min(w.x0, w.x1) > c), 'the footway goes on either side of the platform');
    for (const w of walks) {
      for (const x of [w.x0, w.x1]) assert.ok(Math.abs(x) < 130 * U, `a way at x ${x / U} m is out of town`);
    }
    for (const s of L.spots) if (s.kind !== SPOT.WATER) assert.ok(Math.abs(s.x) < 130 * U, `a ${s.kind} spot at x ${s.x / U} m is out of town`);
    assert.ok(L.spots.some((s) => s.kind === SPOT.CHAT || s.kind === SPOT.FLOCK), 'the town plaza has its chat or pigeons');
  });

  await test('life: checkLife passes the result, and catches a way on the terrace, one out of town, spots on each other', () => {
    const ctx = { scene: S, U, groundY, collision: collision(), inBuilding: inBuilding(S) };
    const ok = checkLife(L, ctx);
    assert.deepEqual(ok.problems, []);
    assert.ok(ok.walkWays > 0 && ok.samples > ok.walkWays);
    const w = (x0, z0, x1, z1) => ({ x0: x0 * U, z0: z0 * U, x1: x1 * U, z1: z1 * U, y0: 0, y1: 0, flags: WAY.WALK_C, lane: 0, side: 0, spread: 0 });
    const bad = checkLife({ ways: [w(-310, 0, -290, 0), w(380, 50, 420, 50)], spots: [{ x: 10 * U, z: 8 * U, y: 0, kind: SPOT.CHAT }, { x: 10.5 * U, z: 8 * U, y: 0, kind: SPOT.BENCH }] }, ctx);
    const txt = bad.problems.join('\n');
    assert.match(txt, /walk way at \(-31000, 0\): not in a built-up place/);
    assert.match(txt, /walk way at \(38000, 5000\): not in a built-up place/);
    const onPlatform = checkLife({ ways: [w(10, 8, 30, 8)], spots: [] }, ctx).problems.join('\n');
    assert.match(onPlatform, /a raised floor \(roof, terrace, landmark\)/);
    assert.match(txt, /only 50 apart/);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let pass = 0, fail = 0;
  await lifeTests(async (name, fn) => {
    try { await fn(); pass++; console.log(`ok   ${name}`); } catch (e) { fail++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); }
  });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
