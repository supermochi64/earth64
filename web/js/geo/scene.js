// area -> SCENE (the B -> C contract in docs/ARCHITECTURE.md + docs/FORMAT_NOTES.md).
//
//   import { buildScene } from './geo/scene.js';
//   const scene = await buildScene({ bbox, name, platform, options }, (p) => console.log(p));
//
// Runs unchanged in the browser and in Node 22+ (platform = browserPlatform() or nodePlatform()).

import { makeFrame, normBBox, chooseMetersPerUnit } from './proj.js';
import { fetchImagery } from './imagery.js';
import { planGrid, fetchElevation, cleanHeights, fixNoData } from './elevation.js';
import { buildQuery, fetchOverpass, parseOverpass } from './osm.js';
import { fetchVectorFeatures, treeQuery } from './vectortiles.js';
import { fetchOvertureBuildings, fetchOvertureLandCover, fetchOverturePlaces, OVERTURE_ATTRIBUTION, OVERTURE_PLACES_ATTRIBUTION } from './overture.js';
import { buildFeatures } from './features.js';
import { shapeWater, shapeRoads, shapeBuildings, makeRelative, removeBuildingBumps } from './terrain.js';
import { colourBuildings } from './colors.js';
import { makeFreeTest, chooseSpawn, chooseCarSpots } from './spawn.js';
import { fetchHorizon } from './horizon.js';

export const SCENE_VERSION = 1;

export const STEPS = [
  { id: 'imagery', label: 'Satellite image' },
  { id: 'elevation', label: 'Terrain heights' },
  { id: 'osm', label: 'Buildings, roads & water (OpenStreetMap)' },
  { id: 'shape', label: 'Shaping the ground' },
  { id: 'place', label: 'Colours, spawn point & cars' },
];

export const ATTRIBUTION = [
  'Imagery: Google (Map data ©Google), fallback Esri World Imagery (Esri, Maxar, Earthstar Geographics, GIS User Community)',
  'Map data © OpenStreetMap contributors (ODbL), vector tiles by OpenFreeMap (OpenMapTiles schema)',
  OVERTURE_ATTRIBUTION,
  'Land cover: ESA WorldCover 2021 (CC BY 4.0) via Overture Maps',
  OVERTURE_PLACES_ATTRIBUTION,
  'Terrain: AWS Terrain Tiles / Mapzen (SRTM, USGS 3DEP, GMTED, EU-DEM and others)',
];

export const MAX_SIDE_METERS = 6000;

/**
 * options:
 *   scale: 'auto' | 'real' | 'fit' | number (metersPerUnit)   default 'auto'
 *   targetPixels (ground image max side, default 2048), source: 'google' | 'esri'
 *   gridMax (max heights grid cells per side, default 128), minCell (m, default 2)
 *   maxTrees (default 400), colorCorrect (default true), cars (default true, false = no carSpots)
 */
export async function buildScene({ bbox, name = 'Earth 64', platform, options = {} }, onProgress = () => {}) {
  const b = normBBox(bbox);
  const frame = makeFrame(b);
  if (Math.max(frame.width, frame.height) > MAX_SIDE_METERS) throw new Error(`Area too big (${Math.round(frame.width)} x ${Math.round(frame.height)} m); the limit is ${MAX_SIDE_METERS} m per side.`);
  if (Math.min(frame.width, frame.height) < 20) throw new Error('Area too small (min 20 m per side).');
  const report = (step, fraction, message) => onProgress({ step, fraction, message });
  const notes = [];

  const grid = planGrid(frame, options);
  // the three downloads run in parallel
  report('imagery', 0, 'starting'); report('elevation', 0, 'starting'); report('osm', 0, 'starting');
  const imgP = fetchImagery(frame, platform, options, (f, m) => report('imagery', f, m)).then((r) => { report('imagery', 1, `${r.image.width}x${r.image.height} px, z${r.zoom}`); return r; });
  const eleP = fetchElevation(frame, grid, platform, options, (f, m) => report('elevation', f, m)).then((r) => { report('elevation', 1, `${grid.gw}x${grid.gh} cells`); return r; });
  // OpenStreetMap: vector tiles (fast CDN) + a small Overpass query for single trees with a deadline;
  // the full Overpass query only when the tiles fail or options.osmSource === 'overpass'
  // ML building footprints (Overture Maps) where OSM has none: alongside, with a deadline, never fatal
  const mlP = options.mlBuildings === false || (options.overpassJson && options.mlBuildings == null) ? Promise.resolve(null)
    : Promise.race([
      fetchOvertureBuildings(b, platform).catch((e) => { notes.push('ML buildings unavailable (' + e.message + ')'); return null; }),
      new Promise((r) => { const t = setTimeout(() => r(null), options.mlDeadlineMs ?? 25000); if (t.unref) t.unref(); }),
    ]);
  const lcP = options.landcover === false || (options.overpassJson && options.landcover == null) ? Promise.resolve(null)
    : Promise.race([
      fetchOvertureLandCover(b, platform).catch((e) => { notes.push('land cover unavailable (' + e.message + ')'); return null; }),
      new Promise((r) => { const t = setTimeout(() => r(null), options.mlDeadlineMs ?? 25000); if (t.unref) t.unref(); }),
    ]);
  // the world around (mountains, coasts, land cover) for the sky's horizon: alongside, with a deadline, never fatal
  const hzP = options.horizon === false || (options.overpassJson && options.horizon == null) ? Promise.resolve(null)
    : Promise.race([
      fetchHorizon(b, platform).catch((e) => { notes.push('horizon unavailable (' + e.message + ')'); return null; }),
      new Promise((r) => { const t = setTimeout(() => r(null), options.horizonDeadlineMs ?? 30000); if (t.unref) t.unref(); }),
    ]);
  const osmP = (async () => {
    let osm, source;
    const full = async () => parseOverpass(await fetchOverpass(platform, buildQuery(b), (f, m) => report('osm', 0.2, m)));
    if (options.overpassJson) { osm = parseOverpass(options.overpassJson); source = 'overpass'; }
    else if (options.osmSource === 'overpass') { osm = await full(); source = 'overpass'; }
    else {
      const treesP = options.trees === false ? Promise.resolve(null)
        : fetchOverpass(platform, treeQuery(b), () => {}, { deadlineMs: options.treeDeadlineMs ?? 10000, staggerMs: 1200, timeoutMs: 10000 })
          .catch(() => null);
      try {
        osm = await fetchVectorFeatures(b, platform, (f, m) => report('osm', 0.1 + 0.4 * f, m));
        source = 'tiles';
      } catch (e) {
        report('osm', 0.2, 'map tiles failed (' + e.message + '), asking Overpass');
        osm = await full(); source = 'overpass';
      }
      if (source === 'tiles') {
        // single trees only if they arrive while the rest is still running: never wait for them
        report('osm', 0.55, 'street trees');
        const grace = new Promise((r) => Promise.allSettled([imgP, eleP]).then(() => setTimeout(() => r(null), options.treeGraceMs ?? 1500)));
        const tj = await Promise.race([treesP, grace]);
        if (tj) {
          const t = parseOverpass(tj); osm.nodes.push(...t.nodes); osm.lines.push(...t.lines.filter((l) => l.tags.natural === 'tree_row' || l.tags.barrier === 'hedge')); osm.areas.push(...t.areas.filter((a) => a.tags.landuse === 'flowerbed' || a.tags.leisure === 'garden'));
          // waterways: Overpass's own lines (with width tags) instead of the tiles' when it has any
          const ww = t.lines.filter((l) => l.tags.waterway);
          if (ww.length) { osm.lines = osm.lines.filter((l) => !l.tags.waterway); osm.lines.push(...ww); }
          osm.waterPts = [...(osm.waterPts || []), ...(t.waterPts || [])];
        }
      }
    }
    // shop names where OSM has few POIs: Overture places (big tiles: only then, with a deadline, never fatal)
    if (options.places !== false && !options.overpassJson && countNamedPois(osm.pois, b) < (options.placesBelow ?? 25)) {
      report('osm', 0.6, 'shop names (Overture places)');
      const pl = await withDeadline(fetchOverturePlaces(b, platform), options.placesDeadlineMs ?? 12000).catch((e) => { notes.push('places unavailable (' + e.message + ')'); return null; });
      if (pl) osm.places = pl.places;
    }
    report('osm', 0.65, 'ML building footprints');
    const ml = await mlP;
    if (ml) { osm.mlAreas = ml.areas; osm.mlRelease = ml.release; }
    const lc = await lcP;
    if (lc) osm.landcover = lc.areas;
    report('osm', 0.7, 'cleaning outlines');
    const feats = buildFeatures(frame, osm, options);
    feats.stats.source = source;
    report('osm', 1, `${feats.buildings.length} buildings, ${feats.roads.length} roads, ${feats.water.length} water, ${feats.trees.length} trees`);
    return feats;
  })();
  const [img, ele, feats, horizon] = await Promise.all([imgP, eleP, osmP, hzP]);

  report('shape', 0.1, 'cleaning terrain');
  const g = ele.grid;
  const urban = feats.buildings.length > 20;
  fixNoData(g);
  const bumps = removeBuildingBumps(g, feats.buildings);
  if (bumps) report('shape', 0.05, `${bumps} height samples on buildings lowered to the ground around`);
  cleanHeights(g, { bumpMeters: urban ? 18 : 8, smoothMeters: urban ? 7 : 3 });
  report('shape', 0.4, 'water, roads, building bases');
  shapeWater(g, feats.water);
  shapeRoads(g, feats.roads);
  shapeBuildings(g, feats.buildings);

  const sizeMeters = { w: frame.width, h: frame.height };
  const scene = {
    version: SCENE_VERSION,
    name: String(name).slice(0, 31),
    bbox: b,
    sizeMeters,
    metersPerUnit: chooseMetersPerUnit(sizeMeters, options.scale ?? 'auto'),
    ground: { gw: g.gw, gh: g.gh, heights: g.h, image: img.image },
    buildings: feats.buildings,
    roads: feats.roads,
    water: feats.water,
    waterways: feats.waterways || [],
    waterPoints: feats.waterPoints || [],
    trees: feats.trees,
    hedges: feats.hedges || [],
    aeroways: feats.aeroways || [],
    plazas: feats.plazas,
    landcover: feats.landcover || [],
    pois: feats.pois || [],
    addresses: feats.addresses || [],
    spawn: null,
    carSpots: [],
    meta: {},
  };
  if (horizon) scene.horizon = horizon;
  const baseAltitude = (g.baseAltitude || 0) + g.min();
  makeRelative(g, scene);
  scene.ground.heights = g.h;
  report('shape', 1, `relief ${g.max().toFixed(1)} m`);

  report('place', 0.2, 'sampling building colours');
  colourBuildings(scene, frame);
  for (const bl of scene.buildings) { delete bl.area; }
  report('place', 0.6, 'spawn point');
  const isFree = makeFreeTest(scene, g);
  scene.spawn = chooseSpawn(scene, g, isFree);
  scene.spawn.y = g.sample(scene.spawn.x, scene.spawn.z);
  scene.carSpots = options.cars === false ? [] : chooseCarSpots(scene, isFree);
  for (const c of scene.carSpots) c.y = g.sample(c.x, c.z);

  if (!feats.buildings.length) notes.push('OpenStreetMap has no buildings here: the level is ground texture (and trees) only.');
  if (feats.stats.coastline) notes.push('This area touches a sea coastline; sea water is not generated yet (only mapped water areas are).');
  if (img.missingTiles) notes.push(`${img.missingTiles} imagery tiles were missing.`);
  scene.meta = {
    generator: 'earth64-geo/1',
    created: new Date().toISOString(),
    imagery: { source: img.source, zoom: img.zoom, metersPerPixel: img.metersPerPixel, tiles: img.tiles, missingTiles: img.missingTiles, fallbackTiles: img.fallbackTiles },
    elevation: { base: Math.round(baseAltitude * 10) / 10, zoom: ele.zoom, demMetersPerPixel: ele.demMetersPerPixel, cell: [g.cellX, g.cellZ], relief: g.max() },
    osm: feats.stats,
    options: { ...options, overpassJson: undefined },
    attribution: ATTRIBUTION,
    notes,
  };
  report('place', 1, `spawn (${scene.spawn.x.toFixed(0)}, ${scene.spawn.z.toFixed(0)}), ${scene.carSpots.length} car spots`);
  return scene;
}

function countNamedPois(pois, b) {
  let n = 0;
  for (const p of pois || []) if (p.tags && p.tags.name && p.lon >= b.west && p.lon <= b.east && p.lat >= b.south && p.lat <= b.north) n++;
  return n;
}
function withDeadline(p, ms) {
  return Promise.race([p, new Promise((r) => { const t = setTimeout(() => r(null), ms); if (t.unref) t.unref(); })]);
}

/** Local frame helpers for a finished scene. */
export function sceneFrame(scene) { return makeFrame(scene.bbox); }

/** Vertex position of heights grid (c, r) in metres. */
export function gridVertex(scene, c, r) {
  const { gw, gh, heights } = scene.ground;
  return [-scene.sizeMeters.w / 2 + c * scene.sizeMeters.w / gw, heights[r * (gw + 1) + c], -scene.sizeMeters.h / 2 + r * scene.sizeMeters.h / gh];
}
