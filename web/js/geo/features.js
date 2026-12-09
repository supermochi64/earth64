// Raw OSM features (lon/lat, tags) -> clean SCENE features in the local metric frame:
// buildings (repaired, wound, clipped, de-duplicated, heights), roads, water, trees, plazas.

import {
  repairPolygon, cleanRing, clipPolylineToRect, simplifyPolyline, samplePolyline, area, centroid,
  pointInRing, pointInPolygon, bounds, overlapRatio, distToPolyline, polylineLength,
} from './polygon.js';
import { parseLength, parseColour } from './osm.js';
import { buildNames } from './pois.js';

export const LEVEL_HEIGHT = 3.2;   // metres per storey

const ROAD_WIDTH = {
  motorway: 14, trunk: 12, primary: 10, secondary: 9, tertiary: 8, unclassified: 6, residential: 6,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6, tertiary_link: 6,
  living_street: 5, service: 4, pedestrian: 6, track: 3, busway: 7, road: 6,
  footway: 2.2, path: 1.6, cycleway: 2, bridleway: 2, steps: 2.5, corridor: 2,
};
export const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'living_street', 'service', 'road', 'busway']);
const SKIP_HIGHWAY = new Set(['proposed', 'construction', 'platform', 'elevator', 'raceway', 'abandoned', 'disused', 'razed', 'bus_stop', 'emergency_bay', 'rest_area', 'services']);

const DEFAULT_LEVELS = {
  house: 2, detached: 2, semidetached_house: 2, terrace: 3, bungalow: 1, residential: 4, apartments: 5,
  garage: 1, garages: 1, shed: 1, carport: 1, hut: 1, cabin: 1, kiosk: 1, toilets: 1, service: 1, roof: 1,
  commercial: 5, office: 6, retail: 2, supermarket: 1, hotel: 6, school: 3, university: 4, hospital: 5,
  industrial: 2, warehouse: 2, farm: 2, farm_auxiliary: 1, barn: 2, greenhouse: 1, train_station: 3,
  church: 5, cathedral: 8, chapel: 3, mosque: 4, synagogue: 4, temple: 3, civic: 4, public: 4, government: 5,
  transportation: 2, parking: 3, stadium: 4, sports_hall: 3, construction: 2, yes: 3,
};

function num(v) { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; }

/** Building heights from tags. Returns {height, minHeight, roofHeight, roofShape, source}. */
export function buildingHeights(tags, footprintArea) {
  let shape = (tags['roof:shape'] || '').toLowerCase();
  const levels = num(tags['building:levels']);
  const roofLevels = num(tags['roof:levels']);
  const minLevel = num(tags['building:min_level']);
  const shortSide = Math.sqrt(Math.max(1, footprintArea)) * 0.7;
  let roofHeight = parseLength(tags['roof:height']);
  if (roofHeight == null && roofLevels != null) roofHeight = roofLevels * 2.8;
  // a roof height without a shape is almost always a pitched roof
  if (!shape) shape = roofHeight > 0.5 ? 'hipped' : 'flat';
  if (roofHeight == null) roofHeight = shape === 'flat' ? 0 : Math.min(8, Math.max(1.5, shortSide * 0.35));
  let height = parseLength(tags.height) ?? parseLength(tags['building:height']);
  let source = 'osm-height';
  if (height == null && levels != null) { height = levels * LEVEL_HEIGHT + roofHeight; source = 'osm-levels'; }
  if (height == null) {
    const kind = tags.building || tags['building:part'] || 'yes';
    const lv = DEFAULT_LEVELS[kind] ?? DEFAULT_LEVELS.yes;
    height = lv * LEVEL_HEIGHT + roofHeight; source = 'default';
  }
  let minHeight = parseLength(tags.min_height) ?? (minLevel != null ? minLevel * LEVEL_HEIGHT : 0);
  if (tags.building === 'roof' && minHeight === 0) minHeight = Math.max(0, height - 1);
  height = Math.max(2, Math.min(height, 900));
  if (roofHeight > height - minHeight - 0.5) roofHeight = Math.max(0, (height - minHeight) * 0.5);
  if (minHeight > height - 0.5) minHeight = Math.max(0, height - 0.5);
  return { height, minHeight, roofHeight, roofShape: shape, source };
}

function toLocalRing(frame, ring) { return ring.map(([lon, lat]) => frame.toLocal(lon, lat)); }

function rectOf(frame) { return { x0: -frame.width / 2, z0: -frame.height / 2, x1: frame.width / 2, z1: frame.height / 2 }; }

/** Assign inner rings to the outer that contains them (multipolygons) and repair. */
function areaToPolys(frame, a, rect, opts) {
  const outer = toLocalRing(frame, a.outer);
  const inners = (a.inner || []).map((r) => toLocalRing(frame, r)).filter((r) => {
    const c = centroid(r); return pointInRing(c[0], c[1], outer);
  });
  const p = repairPolygon(outer, inners, rect, opts);
  return p ? [p] : [];
}

function isBuilding(t) { return (t.building && t.building !== 'no') || (t['building:part'] && t['building:part'] !== 'no'); }
function isWater(t) {
  return t.natural === 'water' || t.waterway === 'riverbank' || t.waterway === 'dock' ||
    (t.landuse && /^(basin|reservoir)$/.test(t.landuse)) || t.landuse === 'harbour' && t.water;
}
function isWood(t) { return t.natural === 'wood' || t.landuse === 'forest'; }
// landcover / landuse tags (Overpass or the vector tiles) -> one ground kind
const LC_SUB = {
  beach: 'beach', sand: 'sand', dune: 'sand', bare_rock: 'rock', rock: 'rock', scree: 'scree', shingle: 'scree', glacier: 'glacier',
  wetland: 'wetland', marsh: 'wetland', swamp: 'wetland', bog: 'wetland', reedbed: 'wetland', mangrove: 'wetland', scrub: 'scrub', heath: 'heath',
  grassland: 'meadow', meadow: 'meadow', grass: 'grass', park: 'park', garden: 'park', village_green: 'grass', farmland: 'farmland',
  orchard: 'orchard', vineyard: 'vineyard', plant_nursery: 'orchard', allotments: 'farmland', farmyard: 'farmyard', farm: 'farmland',
  greenhouse_horticulture: 'farmland', paddy: 'paddy', rice: 'paddy', ice: 'glacier', fell: 'heath', golf_course: 'grass',
};
const LU_KIND = {
  farmland: 'farmland', farmyard: 'farmyard', orchard: 'orchard', vineyard: 'vineyard', meadow: 'meadow', grass: 'grass', allotments: 'farmland',
  cemetery: 'cemetery', grave_yard: 'cemetery', pitch: 'pitch', stadium: 'pitch', track: 'track', playground: 'playground', quarry: 'quarry',
  residential: 'residential', commercial: 'urban', retail: 'urban', industrial: 'industrial', railway: 'railway', construction: 'construction',
  brownfield: 'construction', recreation_ground: 'grass', village_green: 'grass', military: 'urban', school: 'campus', university: 'campus',
  flowerbed: 'flowerbed', college: 'campus', hospital: 'campus', kindergarten: 'campus', garages: 'urban', parking: 'parking', paddy: 'paddy', salt_pond: 'wetland',
};
export function landcoverKind(t) {
  if (t.landcover) {
    if (t['landcover:sub'] && LC_SUB[t['landcover:sub']]) return LC_SUB[t['landcover:sub']];
    return { wood: 'forest', grass: 'grass', farmland: 'farmland', sand: 'sand', rock: 'rock', ice: 'glacier', wetland: 'wetland' }[t.landcover] || null;
  }
  if (t.natural && LC_SUB[t.natural]) return LC_SUB[t.natural];
  if (t.wetland) return t.wetland === 'mangrove' ? 'wetland' : 'wetland';
  if (t.crop === 'rice') return 'paddy';
  if (t.landuse === 'forest') return 'forest';
  if (t.landuse && LU_KIND[t.landuse]) return LU_KIND[t.landuse];
  if (t.leisure === 'park' || t.leisure === 'garden') return 'park';
  if (t.leisure === 'pitch' || t.leisure === 'stadium' || t.leisure === 'track') return 'pitch';
  if (t.leisure === 'golf_course') return 'grass';
  return null;
}
// OSM surface -> 'paved' | 'unpaved' | 'sett' | 'gravel' | 'sand' | undefined
function surfaceOf(v) {
  if (!v) return undefined;
  if (/^(sett|cobblestone|unhewn_cobblestone|paving_stones|bricks)/.test(v)) return 'sett';
  if (/^(gravel|fine_gravel|compacted|pebblestone)/.test(v)) return 'gravel';
  if (/^(sand)/.test(v)) return 'sand';
  if (/^(unpaved|dirt|earth|ground|mud|grass|woodchips|clay)/.test(v)) return 'unpaved';
  return 'paved';
}
function isPlaza(t) {
  return t.place === 'square' || (t.highway === 'pedestrian' && t.area === 'yes') || t['area:highway'] === 'pedestrian' ||
    (t.highway === 'footway' && t.area === 'yes');
}

// small deterministic PRNG
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/**
 * Convert parsed OSM into scene features. Returns
 * { buildings, roads, water, trees, plazas, woods, stats }.
 */
const hasHeightTag = (t) => t.height != null || t['building:height'] != null || t['building:levels'] != null;

/** Storeys of an untagged ML footprint, from its size: sheds and shacks 1, houses 2, blocks 3-4. */
function mlLevels(a) { return a < 45 ? 1 : a < 140 ? 2 : a < 500 ? 3 : 4; }

function mergeMlBuildings(frame, rect, mlAreas, kept, stats) {
  stats.mlIn = mlAreas.length; stats.mlAdded = 0; stats.mlHeights = 0;
  const boxes = kept.map((k) => bounds(k.outline));
  const near = (bb) => { const out = []; for (let i = 0; i < kept.length; i++) { const o = boxes[i]; if (o.x1 > bb.x0 && o.x0 < bb.x1 && o.z1 > bb.z0 && o.z0 < bb.z1) out.push(i); } return out; };
  const added = [];
  for (const a of mlAreas) {
    for (const p of areaToPolys(frame, a, rect, { minDist: 0.5, minArea: 6 })) {
      const ar = area(p.outline);
      const bb = bounds(p.outline);
      const hits = near(bb);
      let covered = 0;
      for (const i of hits) {
        const r = overlapRatio(p.outline, kept[i].outline);
        covered += r;
        // the same building: donate a height OSM lacks
        if (r > 0.5 && a.tags['source:overture'] !== 'osm' && hasHeightTag(a.tags) && !hasHeightTag(kept[i].tags)) {
          kept[i].tags = { ...kept[i].tags, ...(a.tags.height ? { height: a.tags.height } : {}), ...(a.tags['building:levels'] ? { 'building:levels': a.tags['building:levels'] } : {}) };
          stats.mlHeights++;
        }
      }
      // OSM's own buildings come from the map tiles already; ML ones only where nothing is mapped
      if (a.tags['source:overture'] === 'osm' || covered > 0.15) continue;
      if (added.some((o) => o.bb.x1 > bb.x0 && o.bb.x0 < bb.x1 && o.bb.z1 > bb.z0 && o.bb.z0 < bb.z1 && overlapRatio(p.outline, o.outline) > 0.3)) continue;
      const tags = { ...a.tags };
      if (!hasHeightTag(tags)) tags['building:levels'] = String(mlLevels(ar));
      const c = centroid(p.outline);
      const b = { id: a.id, tags, outline: p.outline, holes: p.holes, area: ar, isPart: false, ml: true, cx: c[0], cz: c[1], bb };
      added.push(b);
    }
  }
  for (const b of added) { delete b.bb; kept.push(b); }
  stats.mlAdded = added.length;
}

/** OSM waterway lines (drawn downstream) and waterfall / weir points -> { waterways: [{ id, points, kind, width, name?,
 * intermittent? }], waterPoints: [{ x, z, kind, height? }] } in the local frame (metres), clipped to rect. */
export function buildWaterways(frame, osm, rect = rectOf(frame)) {
  // ---------------- waterways (lines, drawn downstream): streams, ditches and canals without an area of their own
  // become channels in n64/rivers.js; inside a water area they give its flow direction. Culverts are left out.
  const waterways = [], waterPoints = [];
  const WW_WIDTH = { river: 9, canal: 6, stream: 2.2, brook: 1.6, ditch: 1.2, drain: 1.4, weir: 0, dam: 0 };
  for (const l of osm.lines) {
    const t = l.tags;
    if (!t.waterway || !(t.waterway in WW_WIDTH) || t.tunnel || t.location === 'underground' || t.covered === 'yes') continue;
    const width = Math.max(0.6, Math.min(40, parseLength(t.width) ?? WW_WIDTH[t.waterway]));
    const local = l.pts.map(([lon, lat]) => frame.toLocal(lon, lat));
    for (const piece of clipPolylineToRect(local, rect)) {
      const pts = simplifyPolyline(piece, 0.3);
      if (pts.length < 2 || polylineLength(pts) < 2) continue;
      waterways.push({ id: l.id, points: pts.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]), kind: t.waterway, width,
        ...(t.name ? { name: String(t.name).slice(0, 60) } : {}), ...(t.intermittent === 'yes' ? { intermittent: true } : {}) });
    }
  }
  for (const n of osm.waterPts || []) {
    const [x, z] = frame.toLocal(n.lon, n.lat);
    if (x < rect.x0 || x > rect.x1 || z < rect.z0 || z > rect.z1) continue;
    const t = n.tags;
    waterPoints.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, kind: t.natural === 'waterfall' ? 'waterfall' : t.waterway, ...(parseLength(t.height) ? { height: parseLength(t.height) } : {}) });
  }
  if (waterways.length > 200) waterways.length = 200;
  return { waterways, waterPoints };
}

export function buildFeatures(frame, osm, opts = {}) {
  const rect = rectOf(frame);
  const stats = { buildingsIn: 0, buildingsDropped: 0, buildingsRepaired: 0, buildingDuplicates: 0, outlinesReplacedByParts: 0 };

  // ---------------- buildings
  const raw = [];
  for (const a of osm.areas) {
    if (!isBuilding(a.tags)) continue;
    if (a.tags.location === 'underground' || a.tags.layer && num(a.tags.layer) < 0) continue;
    stats.buildingsIn++;
    const polys = areaToPolys(frame, a, rect, { minDist: 0.5, minArea: 4 });
    if (!polys.length) {
      const loc = a.outer.map(([lon, lat]) => frame.toLocal(lon, lat));
      const bb = bounds(loc);
      if (bb.x1 < rect.x0 || bb.x0 > rect.x1 || bb.z1 < rect.z0 || bb.z0 > rect.z1) stats.buildingsOutside = (stats.buildingsOutside || 0) + 1;
      else stats.buildingsDropped++;
      continue;
    }
    for (const p of polys) {
      if (p.repaired) stats.buildingsRepaired++;
      raw.push({ id: a.id, tags: a.tags, outline: p.outline, holes: p.holes, area: area(p.outline), isPart: !!a.tags['building:part'] && !a.tags.building });
    }
  }
  // buildings that have parts inside them: the parts replace the outline (Simple 3D Buildings)
  const parts = raw.filter((b) => b.isPart);
  const outlines = raw.filter((b) => !b.isPart);
  const keepOutline = outlines.filter((b) => {
    const bb = bounds(b.outline);
    let covered = 0;
    for (const p of parts) {
      const c = centroid(p.outline);
      if (c[0] < bb.x0 || c[0] > bb.x1 || c[1] < bb.z0 || c[1] > bb.z1) continue;
      if (pointInRing(c[0], c[1], b.outline)) covered += p.area;
    }
    if (covered > 0.3 * b.area) { stats.outlinesReplacedByParts++; return false; }
    return true;
  });
  let list = keepOutline.concat(parts);
  // de-duplicate (same footprint mapped twice, e.g. way + relation)
  list.sort((a, b) => b.area - a.area);
  const kept = [];
  for (const b of list) {
    const c = centroid(b.outline);
    const dup = kept.find((k) => Math.abs(k.area - b.area) < 0.08 * Math.max(k.area, b.area) &&
      Math.hypot(k.cx - c[0], k.cz - c[1]) < 1.0 && overlapRatio(b.outline, k.outline) > 0.9);
    if (dup) {
      stats.buildingDuplicates++;
      // keep the more detailed tagging
      if (Object.keys(b.tags).length > Object.keys(dup.tags).length) dup.tags = { ...b.tags, ...dup.tags, ...b.tags };
      continue;
    }
    kept.push({ ...b, cx: c[0], cz: c[1] });
  }
  // ---------------- ML footprints (Overture: Microsoft / Google / Esri) where OpenStreetMap has none, and their
  // heights for OSM buildings that have no height of their own (geo/overture.js)
  if (osm.mlAreas && osm.mlAreas.length) mergeMlBuildings(frame, rect, osm.mlAreas, kept, stats);
  const buildings = kept.map((b, i) => {
    const h = buildingHeights(b.tags, b.area);
    return {
      id: b.id, outline: b.outline, holes: b.holes, base: 0,
      height: h.height, minHeight: h.minHeight, roofHeight: h.roofHeight, roofShape: h.roofShape, heightSource: h.source,
      wallColor: null, roofColor: null,
      tagWallColor: parseColour(b.tags['building:colour']), tagRoofColor: parseColour(b.tags['roof:colour']),
      kind: b.tags['building:part'] && !b.tags.building ? 'part' : (b.tags.building || 'yes'),
      ...(b.ml ? { source: 'ml:' + (b.tags['source:overture'] || 'unknown') } : {}),
      name: b.tags.name || undefined,
      area: b.area,
    };
  });

  // ---------------- roads
  const roads = [];
  for (const l of osm.lines) {
    const t = l.tags;
    if (!t.highway || SKIP_HIGHWAY.has(t.highway)) continue;
    if (t.tunnel && t.tunnel !== 'no') continue;            // includes building_passage
    if (t.indoor === 'yes' || (t.layer && num(t.layer) < 0) || t.location === 'underground') continue;
    let width = parseLength(t.width) ?? parseLength(t['est_width']);
    const lanes = num(t.lanes);
    if (width == null && lanes != null && DRIVABLE.has(t.highway)) width = Math.max(lanes * 3.2, 3.5);
    if (width == null) width = ROAD_WIDTH[t.highway] ?? 4;
    width = Math.max(1, Math.min(width, 40));
    const local = l.pts.map(([lon, lat]) => frame.toLocal(lon, lat));
    for (const piece of clipPolylineToRect(local, rect)) {
      const pts = simplifyPolyline(piece, 0.3);
      if (pts.length < 2 || polylineLength(pts) < 1) continue;
      roads.push({ id: l.id, points: pts, width, kind: t.highway, drivable: DRIVABLE.has(t.highway) && t.access !== 'no',
        bridge: !!(t.bridge && t.bridge !== 'no'), layer: num(t.layer) || 0, name: t.name || undefined,
        surface: surfaceOf(t.surface) });
    }
  }

  // ---------------- water
  const water = [];
  for (const a of osm.areas) {
    if (!isWater(a.tags)) continue;
    const t = a.tags;
    // roof pools, indoor basins, covered reservoirs and fountains on decks are not ground water
    if (/roof|indoor|underground/.test(t.location || '') || t.covered === 'yes' || num(t.layer) > 0 || t.indoor === 'yes') continue;
    for (const p of areaToPolys(frame, a, rect, { minDist: 0.8, minArea: 6 })) {
      const c = centroid(p.outline);
      if (buildings.some((b) => pointInPolygon(c[0], c[1], b.outline, b.holes))) continue;
      water.push({ id: a.id, outline: p.outline, holes: p.holes, level: 0, kind: t.water || t.waterway || t.natural });
    }
  }
  const coastline = osm.lines.some((l) => l.tags.natural === 'coastline');
  const { waterways, waterPoints } = buildWaterways(frame, osm, rect);

  // ---------------- plazas (spawn candidates) and woods
  const plazas = [], woods = [];
  for (const a of osm.areas) {
    if (isPlaza(a.tags)) for (const p of areaToPolys(frame, a, rect, { minDist: 0.5, minArea: 20 })) plazas.push({ id: a.id, outline: p.outline, holes: p.holes });
    if (isWood(a.tags)) for (const p of areaToPolys(frame, a, rect, { minDist: 1, minArea: 50 })) woods.push({ id: a.id, outline: p.outline, holes: p.holes });
  }

  // ---------------- landcover (ground materials, vegetation): natural / landuse areas, one kind each
  const landcover = [];
  for (const a of osm.areas) {
    const kind = landcoverKind(a.tags);
    if (!kind) continue;
    for (const p of areaToPolys(frame, a, rect, { minDist: 1.2, minArea: 40 })) landcover.push({ id: a.id, kind, outline: p.outline, holes: p.holes });
  }
  if (landcover.length > 600) landcover.length = 600;

  // ---------------- trees
  const trees = [];
  const insideRect = (x, z, m = 0.5) => x > rect.x0 + m && x < rect.x1 - m && z > rect.z0 + m && z < rect.z1 - m;
  const treeFrom = (t, x, z, defH) => {
    const h = Math.max(3, Math.min(40, parseLength(t.height) ?? defH));
    const crown = parseLength(t.diameter_crown);
    const out = { x, z, height: h, radius: Math.max(1, Math.min(10, crown ? crown / 2 : h * 0.3)) };
    // species tags (vegetation.js speciesFromTags): kept only when mapped
    for (const [k, o] of [['genus', 'genus'], ['species', 'species'], ['taxon', 'taxon'], ['leaf_type', 'leafType'], ['leaf_cycle', 'leafCycle']]) if (t[k]) out[o] = String(t[k]).slice(0, 60);
    return out;
  };
  for (const n of osm.nodes) {
    const [x, z] = frame.toLocal(n.lon, n.lat);
    if (insideRect(x, z)) trees.push({ ...treeFrom(n.tags, x, z, 10), src: 'node' });
  }
  for (const l of osm.lines) {
    if (l.tags.natural !== 'tree_row') continue;
    const local = l.pts.map(([lon, lat]) => frame.toLocal(lon, lat));
    for (const piece of clipPolylineToRect(local, rect)) for (const s of samplePolyline(piece, 8)) trees.push({ ...treeFrom(l.tags, s.x, s.z, 9), src: 'row' });
  }
  // airfields (aeroway=runway / taxiway lines and areas, apron areas): the planes' spots (n64/planes.js)
  const aeroways = [];
  for (const l of osm.lines) {
    const k = l.tags.aeroway;
    if (k !== 'runway' && k !== 'taxiway') continue;
    const local = l.pts.map(([lon, lat]) => frame.toLocal(lon, lat));
    for (const piece of clipPolylineToRect(local, rect)) if (piece.length >= 2) aeroways.push({ kind: k, points: piece.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]), width: parseLength(l.tags.width) ?? (k === 'runway' ? 30 : 15) });
  }
  for (const a of osm.areas) {
    const k = a.tags.aeroway;
    if (k !== 'runway' && k !== 'taxiway' && k !== 'apron') continue;
    for (const p of areaToPolys(frame, a, rect, { minDist: 0.5, minArea: 200 })) aeroways.push({ kind: k, outline: p.outline });
  }
  // hedges (barrier=hedge): clipped polylines, height / width from the tags (vegetation: hedges.js)
  const hedges = [];
  for (const l of osm.lines) {
    if (l.tags.barrier !== 'hedge') continue;
    const local = l.pts.map(([lon, lat]) => frame.toLocal(lon, lat));
    if (l.closed && local.length > 2) local.push(local[0]);
    for (const piece of clipPolylineToRect(local, rect)) if (piece.length >= 2) hedges.push({ points: piece.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]), height: Math.max(0.5, Math.min(3, parseLength(l.tags.height) ?? 1.3)), width: Math.max(0.4, Math.min(2.5, parseLength(l.tags.width) ?? 0.8)) });
  }
  const rand = rng(1234567);
  for (const w of woods) {
    const bb = bounds(w.outline);
    const step = 9;
    for (let x = bb.x0 + step / 2; x < bb.x1; x += step) for (let z = bb.z0 + step / 2; z < bb.z1; z += step) {
      const jx = x + (rand() - 0.5) * step * 0.8, jz = z + (rand() - 0.5) * step * 0.8;
      if (!insideRect(jx, jz, 1) || !pointInPolygon(jx, jz, w.outline, w.holes)) continue;
      trees.push({ x: jx, z: jz, height: 11 + rand() * 7, radius: 3 + rand() * 1.5, src: 'wood' });
    }
  }
  // remove trees inside buildings / on roads / in water
  const bbs = buildings.map((b) => bounds(b.outline));
  const okTree = (t) => {
    for (let i = 0; i < buildings.length; i++) {
      const bb = bbs[i], b = buildings[i];
      if (t.x < bb.x0 - 0.5 || t.x > bb.x1 + 0.5 || t.z < bb.z0 - 0.5 || t.z > bb.z1 + 0.5) continue;
      if (pointInPolygon(t.x, t.z, b.outline, b.holes)) return false;
    }
    for (const w of water) if (pointInPolygon(t.x, t.z, w.outline, w.holes)) return false;
    if (t.src === 'node') return true; // mapped trees stand where they are mapped
    for (const r of roads) if (r.width > 2.5 && distToPolyline(t.x, t.z, r.points) < r.width / 2 + 1) return false;
    return true;
  };
  let treesOut = trees.filter(okTree);
  const maxTrees = opts.maxTrees ?? 400;
  if (treesOut.length > maxTrees) {
    const prio = { node: 0, row: 1, wood: 2 };
    treesOut.sort((a, b) => prio[a.src] - prio[b.src]);
    const mapped = treesOut.filter((t) => t.src !== 'wood');
    const wood = treesOut.filter((t) => t.src === 'wood');
    // thin evenly rather than cutting off one region
    const pick = (arr, n) => n >= arr.length ? arr : arr.filter((_, i) => Math.floor(i * n / arr.length) !== Math.floor((i - 1) * n / arr.length));
    treesOut = mapped.length >= maxTrees ? pick(mapped, maxTrees) : mapped.concat(pick(wood, maxTrees - mapped.length));
  }
  treesOut = treesOut.map(({ src, ...t }) => t);

  stats.buildings = buildings.length; stats.roads = roads.length; stats.water = water.length; stats.trees = treesOut.length;
  stats.coastline = coastline;
  // ---------------- land cover (Overture / ESA WorldCover classes, geo/overture.js): what the ground is, everywhere
  // (coarse; the same array as the OSM landcover above, with `cls` and a ground `kind`; OSM's finer areas win in ground.js)
  const WC_KIND = { forest: 'forest', shrub: 'scrub', grass: 'meadow', crop: 'farmland', barren: 'bare', urban: 'urban', wetland: 'wetland', mangrove: 'wetland', moss: 'heath', snow: 'glacier' };
  const wc = [];
  for (const a of osm.landcover || []) {
    for (const p of areaToPolys(frame, a, rect, { minDist: 1.5, minArea: 40 })) wc.push({ cls: a.cls, kind: WC_KIND[a.cls] || a.cls, source: 'worldcover', outline: p.outline, holes: p.holes });
  }
  landcover.unshift(...wc);
  stats.landcover = landcover.length; stats.worldcover = wc.length;
  // ---------------- names for the signs (pois.js): POIs, street names on the roads, house numbers
  let names = { pois: [], addresses: [], stats: {} };
  try { names = buildNames(frame, osm, roads, rect, buildings); } catch (e) { stats.namesError = e.message; }
  Object.assign(stats, { pois: names.stats.pois || 0, poisOverture: names.stats.overture || 0, roadsNamed: names.stats.roadsNamed || 0, addresses: names.stats.addresses || 0 });
  stats.hedges = hedges.length;
  stats.waterways = waterways.length; stats.waterPoints = waterPoints.length;
  return { buildings, roads, water, waterways, waterPoints, trees: treesOut, hedges, aeroways, plazas, woods, landcover, pois: names.pois, addresses: names.addresses, stats };
}
