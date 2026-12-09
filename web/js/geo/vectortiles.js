// OpenStreetMap from vector tiles (OpenFreeMap, OpenMapTiles schema): a CDN answers in well under a
// second, where an Overpass query can take minutes. The tiles' features are turned into the same raw
// features parseOverpass() returns ({areas, lines, nodes} in lon/lat with OSM-style tags), so
// features.js works on either source.
//
// What the tiles don't carry (single trees, tree rows, roof shapes) comes from a small Overpass query
// that runs alongside with a short deadline (see scene.js).

import { normBBox } from './proj.js';
import { clipRingToRect, clipPolylineToRect } from './polygon.js';

export const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const TILE_ZOOM = 14; // the OpenMapTiles schema's most detailed zoom

// ------------------------------------------------------------------ protobuf / MVT decoding
class Pbf {
  constructor(buf) { this.buf = buf; this.pos = 0; this.len = buf.length; }
  varint() {
    let val = 0, mul = 1, b;
    do { b = this.buf[this.pos++]; val += (b & 0x7f) * mul; mul *= 128; } while (b & 0x80);
    return val;
  }
  svarint() { const v = this.varint(); return v % 2 === 1 ? (v + 1) / -2 : v / 2; }
  bytes() { const n = this.varint(); const s = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return s; }
  string() { return new TextDecoder().decode(this.bytes()); }
  skip(wt) {
    if (wt === 0) this.varint();
    else if (wt === 1) this.pos += 8;
    else if (wt === 2) this.pos += this.varint();
    else if (wt === 5) this.pos += 4;
    else throw new Error('bad protobuf wire type ' + wt);
  }
  packed() { const end = this.varint() + this.pos; const out = []; while (this.pos < end) out.push(this.varint()); return out; }
}

function readValue(p) {
  const end = p.varint() + p.pos;
  let v = null;
  while (p.pos < end) {
    const tag = p.varint(), f = tag >> 3, wt = tag & 7;
    if (f === 1) v = p.string();
    else if (f === 2) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 4).getFloat32(0, true); p.pos += 4; }
    else if (f === 3) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 8).getFloat64(0, true); p.pos += 8; }
    else if (f === 4 || f === 5) v = p.varint();
    else if (f === 6) v = p.svarint();
    else if (f === 7) v = !!p.varint();
    else p.skip(wt);
  }
  return v;
}

/** Decode a Mapbox Vector Tile: { layerName: { extent, features: [{ id, type, props, geom: [[[x,y],...]...] }] } } */
export function decodeMVT(buf, wanted = null) {
  const p = new Pbf(buf);
  const layers = {};
  while (p.pos < p.len) {
    const tag = p.varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) { p.skip(tag & 7); continue; }
    const end = p.varint() + p.pos;
    let name = '', extent = 4096;
    const keys = [], values = [], rawFeatures = [];
    while (p.pos < end) {
      const t = p.varint(), f = t >> 3;
      if (f === 1) name = p.string();
      else if (f === 2) { const n = p.varint(); rawFeatures.push([p.pos, p.pos + n]); p.pos += n; }
      else if (f === 3) keys.push(p.string());
      else if (f === 4) values.push(readValue(p));
      else if (f === 5) extent = p.varint();
      else p.skip(t & 7);
    }
    if (wanted && !wanted.has(name)) continue;
    const features = [];
    for (const [s, e] of rawFeatures) {
      const fp = new Pbf(buf); fp.pos = s;
      let id = null, type = 0, tags = [], geom = [];
      while (fp.pos < e) {
        const t = fp.varint(), f = t >> 3;
        if (f === 1) id = fp.varint();
        else if (f === 2) tags = fp.packed();
        else if (f === 3) type = fp.varint();
        else if (f === 4) geom = fp.packed();
        else fp.skip(t & 7);
      }
      const props = {};
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      features.push({ id, type, props, geom: decodeGeometry(geom) });
    }
    layers[name] = { extent, features };
  }
  return layers;
}

function decodeGeometry(cmds) {
  const lines = [];
  let x = 0, y = 0, cur = null;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++], id = c & 7, n = c >> 3;
    if (id === 7) { if (cur && cur.length) cur.push(cur[0].slice()); continue; }
    for (let k = 0; k < n; k++) {
      x += zz(cmds[i++]); y += zz(cmds[i++]);
      if (id === 1) { cur = [[x, y]]; lines.push(cur); } else cur.push([x, y]);
    }
  }
  return lines;
}
const zz = (v) => (v % 2 === 1 ? (v + 1) / -2 : v / 2);

// screen-space signed area (y down): > 0 = exterior ring in MVT v2
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; }

/** Polygon geometry -> [{outer, inner: []}] in tile coordinates. */
function polygonsOf(geom) {
  const polys = [];
  for (const r of geom) {
    if (r.length < 4) continue;
    const a = ringArea(r);
    if (a === 0) continue;
    if (a > 0 || !polys.length) polys.push({ outer: r, inner: [] });
    else polys[polys.length - 1].inner.push(r);
  }
  return polys;
}

// ------------------------------------------------------------------ tiles
function lonToTileX(lon, z) { return ((lon + 180) / 360) * 2 ** z; }
function latToTileY(lat, z) { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; }

/** The tile URL template (the dataset version changes weekly, so it is read from the TileJSON). */
export async function tileTemplate(platform) {
  const json = JSON.parse(new TextDecoder().decode(await platform.fetchBytes(TILEJSON_URL, { cache: false, retries: 2, timeoutMs: 15000 })));
  if (!json.tiles || !json.tiles[0]) throw new Error('vector tiles: no tile URL in the TileJSON');
  return json.tiles[0];
}

const LAYERS = new Set(['building', 'transportation', 'water', 'waterway', 'landcover', 'landuse', 'park', 'poi', 'transportation_name', 'housenumber', 'aeroway']);

// OpenMapTiles transportation class -> OSM highway
const HIGHWAY = {
  motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary',
  minor: 'residential', service: 'service', track: 'track', path: 'footway', raceway: 'raceway', busway: 'busway',
  bus_guideway: 'busway',
};
const MINOR_SUB = new Set(['residential', 'unclassified', 'living_street', 'road']);
const PATH_SUB = new Set(['footway', 'cycleway', 'path', 'steps', 'pedestrian', 'bridleway', 'corridor', 'platform']);

function roadTags(p) {
  const cls = String(p.class || '').replace(/_construction$/, '');
  let hw = HIGHWAY[cls];
  if (!hw) return null; // rail, transit, ferry, aerialway, pier ...
  if (cls === 'minor' && MINOR_SUB.has(p.subclass)) hw = p.subclass;
  if (cls === 'path' && PATH_SUB.has(p.subclass)) hw = p.subclass;
  if (p.ramp === 1 && /^(motorway|trunk|primary|secondary|tertiary)$/.test(hw)) hw += '_link';
  const t = { highway: hw };
  if (p.brunnel === 'bridge') t.bridge = 'yes';
  if (p.brunnel === 'tunnel') t.tunnel = 'yes';
  if (p.layer != null) t.layer = String(p.layer);
  if (p.access === 'no') t.access = 'no';
  if (p.indoor === 1) t.indoor = 'yes';
  if (p.surface) t.surface = String(p.surface); // 'paved' | 'unpaved' (OpenMapTiles)
  return t;
}

/**
 * Fetch the vector tiles covering bbox and convert them to raw OSM-style features.
 * Every tile's geometry is clipped to the tile's own square (tiles overlap by a buffer), so a
 * feature crossing a tile edge becomes abutting pieces, never overlapping duplicates.
 */
export async function fetchVectorFeatures(bbox, platform, onProgress = () => {}) {
  const b = normBBox(bbox);
  const z = TILE_ZOOM;
  const tpl = await tileTemplate(platform);
  const x0 = Math.floor(lonToTileX(b.west, z)), x1 = Math.floor(lonToTileX(b.east, z));
  const y0 = Math.floor(latToTileY(b.north, z)), y1 = Math.floor(latToTileY(b.south, z));
  const jobs = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push({ tx, ty });
  if (jobs.length > 16) throw new Error('vector tiles: area too big');
  let done = 0;
  const tiles = await Promise.all(jobs.map(async (j) => {
    const url = tpl.replace('{z}', z).replace('{x}', ((j.tx % 2 ** z) + 2 ** z) % 2 ** z).replace('{y}', j.ty);
    let bytes;
    try { bytes = await platform.fetchBytes(url, { retries: 2, timeoutMs: 20000 }); }
    catch (e) { if (e.status === 404) bytes = new Uint8Array(0); else throw e; } // 404 = empty (open sea)
    onProgress(++done / jobs.length, `map data tiles ${done}/${jobs.length}`);
    return { ...j, layers: bytes.length ? decodeMVT(await maybeGunzip(bytes), LAYERS) : {} };
  }));

  const areas = [], lines = [], nodes = [];
  const pois = [], nameLines = [], housenumbers = []; // signs (pois.js): POIs, street-name lines, house numbers
  let seq = 0;
  for (const t of tiles) {
    for (const [name, layer] of Object.entries(t.layers)) {
      const ext = layer.extent;
      const sq = { x0: 0, z0: 0, x1: ext, z1: ext };
      const toLL = ([x, y]) => {
        const lon = ((t.tx + x / ext) / 2 ** z) * 360 - 180;
        const n = Math.PI * (1 - (2 * (t.ty + y / ext)) / 2 ** z);
        return [lon, (Math.atan(Math.sinh(n)) * 180) / Math.PI];
      };
      const ring = (r) => {
        const c = clipRingToRect(r.slice(0, -1), sq);
        if (!c || c.length < 3) return null;
        const ll = c.map(toLL); ll.push(ll[0].slice());
        return ll;
      };
      const inSq = ([x, y]) => x >= 0 && x < ext && y >= 0 && y < ext;
      if (name === 'poi' || name === 'housenumber') {
        for (const f of layer.features) {
          if (f.type !== 1) continue;
          for (const g of f.geom) for (const pt of g) {
            if (!inSq(pt)) continue; // (the tile buffer: the neighbour tile has it)
            const [lon, lat] = toLL(pt);
            if (name === 'housenumber') housenumbers.push({ lon, lat, n: String(f.props.housenumber ?? '') });
            else pois.push({ lon, lat, tags: f.props });
          }
        }
        continue;
      }
      if (name === 'transportation_name') {
        for (const f of layer.features) {
          if (f.type !== 2 || !f.props.name) continue;
          for (const l of f.geom) for (const piece of clipPolylineToRect(l, sq)) if (piece.length >= 2) nameLines.push({ tags: f.props, pts: piece.map(toLL) });
        }
        continue;
      }
      for (const f of layer.features) {
        const p = f.props;
        let tags = null;
        if (name === 'building') {
          if (p.hide_3d) continue; // an outline whose building:parts are drawn instead
          tags = { building: 'yes' };
          // render_height 5 without min height is the schema's default for "unknown": let features.js estimate
          if (p.render_height != null && !(p.render_height === 5 && !p.render_min_height)) tags.height = String(p.render_height);
          if (p.render_min_height) tags.min_height = String(p.render_min_height);
          if (p.colour) tags['building:colour'] = p.colour;
        } else if (name === 'water') {
          if (p.brunnel === 'tunnel' || p.intermittent === 1) continue;
          tags = { natural: 'water', water: p.class || 'water' };
        } else if (name === 'landcover') {
          // wood stays a wood (trees); every class also becomes a landcover area (ground materials)
          tags = p.class === 'wood' ? { natural: 'wood', landcover: 'wood', 'landcover:sub': p.subclass || '' } : { landcover: p.class || '', 'landcover:sub': p.subclass || '' };
        } else if (name === 'landuse') {
          if (!p.class) continue;
          tags = { landuse: p.class, 'landuse:tile': 'yes' };
        } else if (name === 'park') {
          tags = { leisure: 'park' };
        } else if (name === 'waterway') {
          // rivers, canals, streams, ditches as lines (drawn downstream): the channels and the flow (n64/rivers.js)
          if (f.type !== 2 || !p.class) continue;
          const wt = { waterway: String(p.class) };
          if (p.brunnel === 'tunnel') wt.tunnel = 'culvert';
          if (p.brunnel === 'bridge') wt.bridge = 'yes';
          if (p.intermittent === 1) wt.intermittent = 'yes';
          if (p.name) wt.name = String(p.name);
          for (const l of f.geom) for (const piece of clipPolylineToRect(l, sq)) {
            if (piece.length >= 2) lines.push({ id: `ww${t.tx}_${t.ty}_${seq++}`, tags: wt, pts: piece.map(toLL), closed: false });
          }
          continue;
        } else if (name === 'aeroway') {
          // runways, taxiways (lines and areas) and aprons: where the planes stand (n64/planes.js)
          if (!['runway', 'taxiway', 'apron', 'helipad'].includes(p.class)) continue;
          tags = { aeroway: String(p.class) };
          if (f.type === 2) {
            for (const l of f.geom) for (const piece of clipPolylineToRect(l, sq)) {
              if (piece.length >= 2) lines.push({ id: `ae${t.tx}_${t.ty}_${seq++}`, tags, pts: piece.map(toLL), closed: false });
            }
            continue;
          }
        } else if (name === 'transportation') {
          if (f.type === 3) {
            if (p.class === 'path' && (p.subclass === 'pedestrian' || p.subclass === 'footway')) tags = { highway: 'pedestrian', area: 'yes' };
            else continue;
          } else {
            tags = roadTags(p);
            if (!tags) continue;
            for (const l of f.geom) for (const piece of clipPolylineToRect(l, sq)) {
              if (piece.length >= 2) lines.push({ id: `t${t.tx}_${t.ty}_${seq++}`, tags, pts: piece.map(toLL), closed: false });
            }
            continue;
          }
        }
        if (!tags || f.type !== 3) continue;
        for (const poly of polygonsOf(f.geom)) {
          const outer = ring(poly.outer);
          if (!outer) continue;
          const inner = poly.inner.map(ring).filter(Boolean);
          areas.push({ id: `t${f.id ?? 'x'}_${seq++}`, tags, outer, inner });
        }
      }
    }
  }
  return { areas, lines, nodes, pois, nameLines, housenumbers, waterPts: [], tiles: jobs.length };
}

async function maybeGunzip(bytes) {
  if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes;
  const ds = new DecompressionStream('gzip');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** Overpass query for what the tiles lack: single trees and tree rows. Small, so it answers fast. */
export function treeQuery(bbox, { pad = 0.0002 } = {}) {
  const b = normBBox(bbox);
  const bb = `${(b.south - pad).toFixed(7)},${(b.west - pad).toFixed(7)},${(b.north + pad).toFixed(7)},${(b.east + pad).toFixed(7)}`;
  return `[out:json][timeout:15];
(
  node["natural"="tree"](${bb});
  way["natural"="tree_row"](${bb});
  way["barrier"="hedge"](${bb});
  way["landuse"="flowerbed"](${bb});
  way["leisure"="garden"](${bb});
  way["waterway"~"^(river|stream|canal|ditch|drain|brook|weir|dam)$"](${bb});
  node["waterway"~"^(waterfall|weir|dam|lock_gate|rapids)$"](${bb});
  node["natural"="waterfall"](${bb});
);
out body;
>;
out skel qt;`;
}
