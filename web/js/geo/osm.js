// OpenStreetMap via Overpass: query, fetch (with endpoint fallbacks), and parse into raw features
// (lon/lat rings and lines with tags). Geometry clean-up happens in features.js.

import { normBBox } from './proj.js';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export function buildQuery(bbox, { pad = 0.0002 } = {}) {
  const b = normBBox(bbox);
  const bb = `${(b.south - pad).toFixed(7)},${(b.west - pad).toFixed(7)},${(b.north + pad).toFixed(7)},${(b.east + pad).toFixed(7)}`;
  return `[out:json][timeout:90];
(
  way["building"](${bb});
  relation["building"](${bb});
  way["building:part"](${bb});
  relation["building:part"](${bb});
  way["highway"](${bb});
  way["area:highway"](${bb});
  way["natural"="water"](${bb});
  relation["natural"="water"](${bb});
  way["waterway"~"^(riverbank|river|canal|stream|dock|ditch|drain|brook|weir|dam)$"](${bb});
  node["waterway"~"^(waterfall|weir|dam|lock_gate|rapids)$"](${bb});
  node["natural"="waterfall"](${bb});
  relation["waterway"="riverbank"](${bb});
  way["landuse"~"^(basin|reservoir|harbour)$"]["water"](${bb});
  way["natural"="coastline"](${bb});
  node["natural"="tree"](${bb});
  way["natural"="tree_row"](${bb});
  way["barrier"="hedge"](${bb});
  way["aeroway"~"^(runway|taxiway|apron)$"](${bb});
  way["natural"="wood"](${bb});
  way["landuse"="forest"](${bb});
  relation["natural"="wood"](${bb});
  relation["landuse"="forest"](${bb});
  way["leisure"~"^(park|garden|pitch)$"](${bb});
  way["place"="square"](${bb});
  way["amenity"="parking"](${bb});
  way["landuse"](${bb});
  way["natural"~"^(beach|sand|bare_rock|scree|shingle|glacier|wetland|scrub|heath|grassland)$"](${bb});
  node["shop"]["name"](${bb});
  node["amenity"]["name"](${bb});
  node["tourism"]["name"](${bb});
  node["craft"]["name"](${bb});
  node["addr:housenumber"](${bb});
);
out body;
>;
out skel qt;`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST the query to Overpass. The mirrors are raced with staggered starts (the next one starts when the
 * previous one is slow or fails), the first valid answer wins and the others are cancelled.
 * opts: { deadlineMs (give up after; default 150 s), staggerMs (default 2.5 s), timeoutMs per request }.
 */
export async function fetchOverpass(platform, query, onProgress = () => {}, opts = {}) {
  const body = 'data=' + encodeURIComponent(query);
  const deadline = Date.now() + (opts.deadlineMs ?? 150000);
  const stagger = opts.staggerMs ?? 2500;
  const ctl = new AbortController();
  const errors = [];
  const attempt = async (ep, delay) => {
    if (delay) await sleep(delay);
    while (!ctl.signal.aborted && Date.now() < deadline) {
      try {
        onProgress(0, `OpenStreetMap: asking ${new URL(ep).host}`);
        const bytes = await platform.fetchBytes(ep, {
          method: 'POST', body, retries: 0, signal: ctl.signal,
          timeoutMs: Math.max(1000, Math.min(opts.timeoutMs ?? 90000, deadline - Date.now())),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        });
        const text = new TextDecoder().decode(bytes);
        if (text.trimStart()[0] !== '{') throw new Error('Overpass returned non-JSON (busy?)');
        const json = JSON.parse(text);
        if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark) && !(json.elements || []).length) throw new Error('Overpass: ' + json.remark);
        return json;
      } catch (e) {
        if (ctl.signal.aborted) throw e;
        errors.push(`${new URL(ep).host}: ${e.message}`);
        // a busy (429/504) mirror is asked again a little later, a refusing one (4xx) is not
        if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
        await sleep(e.status === 429 ? 5000 : 2000);
      }
    }
    throw new Error('deadline');
  };
  try {
    const json = await Promise.any(OVERPASS_ENDPOINTS.map((ep, i) => attempt(ep, i * stagger)));
    return json;
  } catch {
    throw new Error('All Overpass servers failed: ' + (errors.slice(-4).join('; ') || 'no answer in time'));
  } finally {
    ctl.abort();
  }
}

// ---------------------------------------------------------------- parsing
/** Join member ways (arrays of node ids) into closed rings. */
export function joinRings(ways) {
  const segs = ways.filter((w) => w && w.length >= 2).map((w) => w.slice());
  const rings = [];
  while (segs.length) {
    let cur = segs.shift();
    let guard = 0;
    while (cur[0] !== cur[cur.length - 1] && guard++ < 10000) {
      const last = cur[cur.length - 1];
      let found = -1, rev = false;
      for (let i = 0; i < segs.length; i++) {
        if (segs[i][0] === last) { found = i; break; }
        if (segs[i][segs[i].length - 1] === last) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      const s = segs.splice(found, 1)[0];
      cur = cur.concat((rev ? s.reverse() : s).slice(1));
    }
    if (cur.length >= 4 && cur[0] === cur[cur.length - 1]) rings.push(cur);
  }
  return rings;
}

/**
 * Parse an Overpass JSON response into raw features in lon/lat:
 *  { areas: [{id, tags, outer: [[lon,lat],...], inner: [[...]]}], lines: [{id, tags, pts}], nodes: [{id, tags, lon, lat}] }
 * Multipolygon relations become one area per outer ring (holes assigned by containment later).
 */
export function parseOverpass(json) {
  const nodes = new Map(), ways = new Map(), rels = [];
  for (const e of json.elements || []) {
    if (e.type === 'node') nodes.set(e.id, e);
    else if (e.type === 'way') ways.set(e.id, e);
    else if (e.type === 'relation') rels.push(e);
  }
  const ll = (ids) => {
    const out = [];
    for (const id of ids) { const n = nodes.get(id); if (!n) return null; out.push([n.lon, n.lat]); }
    return out;
  };
  const areas = [], lines = [], pts = [];
  const usedAsMember = new Set();
  for (const r of rels) {
    const t = r.tags || {};
    if (t.type !== 'multipolygon' && t.type !== 'building') continue;
    const outerW = [], innerW = [];
    for (const m of r.members || []) {
      if (m.type !== 'way') continue;
      const w = ways.get(m.ref);
      if (!w || !w.nodes) continue;
      if (m.role === 'inner') innerW.push(w.nodes); else if (m.role === 'outer' || m.role === '' || m.role === 'outline') outerW.push(w.nodes);
      // a member way without its own tags is only geometry for the relation
      if (!w.tags || Object.keys(w.tags).length === 0 || (w.tags && !isFeatureTagged(w.tags))) usedAsMember.add(w.id);
    }
    const outers = joinRings(outerW).map(ll).filter(Boolean);
    const inners = joinRings(innerW).map(ll).filter(Boolean);
    for (let i = 0; i < outers.length; i++) {
      areas.push({ id: `r${r.id}${outers.length > 1 ? '_' + i : ''}`, tags: t, outer: outers[i], inner: inners });
    }
  }
  for (const w of ways.values()) {
    const t = w.tags;
    if (!t || !isFeatureTagged(t)) continue;
    const p = ll(w.nodes || []);
    if (!p || p.length < 2) continue;
    const closed = w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    const isLine = t.highway && !(t.area === 'yes') ||
      t.waterway && t.waterway !== 'riverbank' && t.waterway !== 'dock' ||
      t.natural === 'tree_row' || t.natural === 'coastline' || t.barrier === 'hedge';
    if (isLine || !closed) lines.push({ id: `w${w.id}`, tags: t, pts: p, closed });
    else areas.push({ id: `w${w.id}`, tags: t, outer: p, inner: [] });
  }
  for (const n of nodes.values()) if (n.tags && n.tags.natural === 'tree') pts.push({ id: `n${n.id}`, tags: n.tags, lon: n.lon, lat: n.lat });
  // waterfalls, weirs, dams, lock gates (points on the waterways: n64/rivers.js)
  const waterPts = [];
  for (const n of nodes.values()) if (n.tags && (/^(waterfall|weir|dam|lock_gate|rapids)$/.test(n.tags.waterway || '') || n.tags.natural === 'waterfall')) waterPts.push({ id: `n${n.id}`, tags: n.tags, lon: n.lon, lat: n.lat });
  // shops / amenities with names and house numbers (signs: pois.js)
  const pois = [], housenumbers = [];
  for (const n of nodes.values()) {
    const t = n.tags;
    if (!t) continue;
    if ((t.shop || t.amenity || t.tourism || t.craft) && t.name) pois.push({ lon: n.lon, lat: n.lat, tags: t });
    if (t['addr:housenumber']) housenumbers.push({ lon: n.lon, lat: n.lat, n: t['addr:housenumber'] });
  }
  // named streets: the highway ways' own names (nameLines like the vector tiles' transportation_name layer)
  const nameLines = lines.filter((l) => l.tags.highway && l.tags.name).map((l) => ({ tags: l.tags, pts: l.pts }));
  return { areas, lines, nodes: pts, pois, housenumbers, nameLines, waterPts };
}

function isFeatureTagged(t) {
  return !!(t.building || t['building:part'] || t.highway || t['area:highway'] || t.natural || t.waterway || t.landuse || t.leisure || t.place || t.amenity || t.water || t.barrier === 'hedge');
}

// ---------------------------------------------------------------- tag helpers
/** Parse an OSM length ("12", "12 m", "40'", "12'6\"", "3,5") to metres, or null. */
export function parseLength(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(',', '.');
  let m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|meters?|metres?)?$/i);
  if (m) return parseFloat(m[1]);
  m = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in))?$/i);
  if (m) return parseFloat(m[1]) * 0.3048 + (m[2] ? parseFloat(m[2]) * 0.0254 : 0);
  m = s.match(/^(\d+(?:\.\d+)?)\s*km$/i);
  if (m) return parseFloat(m[1]) * 1000;
  return null;
}

const NAMED_COLOURS = {
  white: [245, 245, 240], black: [30, 30, 30], grey: [128, 128, 128], gray: [128, 128, 128], silver: [192, 192, 192],
  red: [170, 50, 40], darkred: [120, 30, 25], maroon: [110, 30, 30], brown: [130, 85, 55], orange: [215, 125, 50],
  yellow: [225, 200, 90], beige: [225, 210, 175], tan: [210, 180, 140], cream: [240, 230, 200], ivory: [240, 238, 220],
  green: [70, 120, 60], darkgreen: [40, 80, 40], olive: [128, 128, 50], blue: [60, 90, 150], lightblue: [150, 185, 215],
  navy: [30, 40, 90], teal: [40, 120, 120], pink: [225, 160, 170], purple: [110, 60, 120], gold: [200, 165, 60],
  lightgrey: [200, 200, 200], lightgray: [200, 200, 200], darkgrey: [80, 80, 80], darkgray: [80, 80, 80],
  sandstone: [210, 185, 140], salmon: [230, 140, 120], terracotta: [190, 95, 60], copper: [90, 150, 130],
};

/** Parse an OSM colour ("#rgb", "#rrggbb", or a name) to [r,g,b] or null. */
export function parseColour(v) {
  if (!v) return null;
  let s = String(v).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (NAMED_COLOURS[s]) return NAMED_COLOURS[s].slice();
  if (s[0] !== '#' && /^[0-9a-f]{6}$/.test(s)) s = '#' + s;
  let m = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (m) return [parseInt(m[1] + m[1], 16), parseInt(m[2] + m[2], 16), parseInt(m[3] + m[3], 16)];
  m = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/);
  if (m) return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  return null;
}
