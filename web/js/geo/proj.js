// Projections: WGS84 lon/lat <-> Web Mercator pixels <-> the local metric frame.
//
// Local frame (see docs/ARCHITECTURE.md): origin = bbox centre, x = east (m), z = south (m), y = up.
// We use an equirectangular tangent frame scaled with the WGS84 radii of curvature at the centre
// latitude. The bbox maps exactly to the rectangle [-w/2, w/2] x [-h/2, h/2]; the scale error at the
// edge of a 5 km area is < 0.05 %.

export const TILE_SIZE = 256;
const A = 6378137.0;              // WGS84 semi-major axis
const E2 = 0.00669437999014;      // WGS84 first eccentricity squared
const DEG = Math.PI / 180;
const MERC_MAX_LAT = 85.0511287798;

/** Normalise a bbox object; accepts {south,west,north,east} or [s,w,n,e]. */
export function normBBox(b) {
  if (Array.isArray(b)) b = { south: b[0], west: b[1], north: b[2], east: b[3] };
  const south = Math.min(b.south, b.north), north = Math.max(b.south, b.north);
  let west = b.west, east = b.east;
  // across the antimeridian (west 179.9, east -179.9): east continues past 180
  if (east < west && west - east > 180) east += 360;
  if (east < west) { const t = west; west = east; east = t; }
  // one longitude range: west in [-180, 180)
  if (west >= 180) { west -= 360; east -= 360; }
  if (west < -180) { west += 360; east += 360; }
  return { south, west, north, east };
}

/** Build the local metric frame for a bbox. */
export function makeFrame(bbox) {
  const b = normBBox(bbox);
  const lat0 = (b.south + b.north) / 2, lon0 = (b.west + b.east) / 2;
  const s = Math.sin(lat0 * DEG);
  const w = 1 - E2 * s * s;
  const N = A / Math.sqrt(w);                 // prime vertical radius
  const M = A * (1 - E2) / (w * Math.sqrt(w)); // meridional radius
  const kx = N * Math.cos(lat0 * DEG) * DEG;   // metres per degree of longitude
  const kz = M * DEG;                          // metres per degree of latitude
  const width = (b.east - b.west) * kx, height = (b.north - b.south) * kz;
  return {
    bbox: b, lat0, lon0, kx, kz, width, height,
    /** lon/lat (deg) -> [x, z] metres */
    // (longitudes are taken the short way round from the centre: data across the antimeridian comes as -179.x)
    toLocal(lon, lat) { return [((((lon - lon0) % 360) + 540) % 360 - 180) * kx, -(lat - lat0) * kz]; },
    /** [x, z] metres -> [lon, lat] deg */
    toLonLat(x, z) { return [lon0 + x / kx, lat0 - z / kz]; },
    half: { x: width / 2, z: height / 2 },
  };
}

/** Size of a bbox in metres {w, h}. */
export function bboxSizeMeters(bbox) {
  const f = makeFrame(bbox);
  return { w: f.width, h: f.height };
}

/** lon/lat -> Web Mercator world pixel coordinates at zoom z (256 px tiles). */
export function lonLatToPixel(lon, lat, z) {
  const n = TILE_SIZE * Math.pow(2, z);
  const la = Math.max(-MERC_MAX_LAT, Math.min(MERC_MAX_LAT, lat)) * DEG;
  const x = (lon + 180) / 360 * n;
  const y = (1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2 * n;
  return [x, y];
}

/** Web Mercator world pixel -> lon/lat. */
export function pixelToLonLat(px, py, z) {
  const n = TILE_SIZE * Math.pow(2, z);
  const lon = px / n * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * py / n))) / DEG;
  return [lon, lat];
}

/** Ground resolution (m/px) of Web Mercator at a latitude and zoom. */
export function metersPerPixel(lat, z) {
  return 2 * Math.PI * A * Math.cos(lat * DEG) / (TILE_SIZE * Math.pow(2, z));
}

/** Tile range covering a bbox at zoom z: {x0, y0, x1, y1} inclusive. */
export function tileRange(bbox, z) {
  const b = normBBox(bbox);
  const [px0, py0] = lonLatToPixel(b.west, b.north, z);
  const [px1, py1] = lonLatToPixel(b.east, b.south, z);
  const max = Math.pow(2, z) - 1;
  const cl = (v) => Math.max(0, Math.min(max, v));
  return {
    // (x is not clamped: a box across the antimeridian runs past the last column; fetchTile wraps it)
    x0: Math.floor(px0 / TILE_SIZE), y0: cl(Math.floor(py0 / TILE_SIZE)),
    x1: Math.floor((px1 - 1e-9) / TILE_SIZE), y1: cl(Math.floor((py1 - 1e-9) / TILE_SIZE)),
  };
}

export function tileCount(bbox, z) {
  const r = tileRange(bbox, z);
  return (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
}

/**
 * Scale: game units = metres / metersPerUnit. 0.01 = real 1:1 (Mario 1.6 m = 160 units).
 * mode: "auto" (1:1 when it fits, else shrink to fit +-15000 units), "real" (same as auto but never
 * shrinks below what fits - identical value, kept for UI clarity), "fit" (fill the level, may enlarge).
 */
export const LEVEL_HALF_UNITS = 15000;
export function chooseMetersPerUnit(sizeMeters, mode = 'auto') {
  const side = Math.max(sizeMeters.w, sizeMeters.h);
  const fit = side / (2 * LEVEL_HALF_UNITS);
  if (mode === 'fit') return fit;
  if (typeof mode === 'number' && mode > 0) return Math.max(mode, fit);
  if (isWorld(sizeMeters, mode)) return 0.01;
  return Math.max(0.01, fit);
}

/** The biggest side of a seamless world (docs/WORLD_STREAMING.md: up to +-80000 units at 0.01 m per unit). */
export const WORLD_MAX_METERS = 1600;

/** Real size ('real') for an area too big for one level (> ~300 m): a seamless world that streams in region by
 *  region as Mario moves (blob version 4), up to WORLD_MAX_METERS a side. */
export function isWorld(sizeMeters, mode) {
  const side = Math.max(sizeMeters.w, sizeMeters.h);
  return mode === 'real' && side > 2 * LEVEL_HALF_UNITS * 0.01 && side <= WORLD_MAX_METERS;
}

/** Human description of a scale for the UI. */
export function describeScale(metersPerUnit) {
  const ratio = metersPerUnit / 0.01;                // >1: the world is shrunk relative to Mario
  const marioMeters = 1.6 * ratio;                    // how tall Mario is in real-world metres
  const storeyUnits = 3.2 / metersPerUnit;            // one storey in game units
  let level = 'ok';
  if (ratio > 3) level = 'warn';
  if (ratio > 8) level = 'bad';
  return { ratio, marioMeters, storeyUnits, level };
}
