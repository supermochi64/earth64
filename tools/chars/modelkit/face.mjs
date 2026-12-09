// Eye textures (64 x 32, both eyes, transparent around them) for every eye state of Mario's face switch:
// front, half_closed, closed, right, left, up, down, dead. Big, readable SM64-style eyes: white, a dark outline,
// a coloured iris with a black pupil and a highlight, and the brows painted above them.
import { Canvas, ellipse, segment, arc, union, minus, inter } from './paint.mjs';

/**
 * st: { eyeX (centre of the left eye from the texture centre, texels), eyeY, rx, ry, iris: [r,g,b], irisR,
 *       outline: [r,g,b], brow: [r,g,b], browW, browY, browTilt, browArch, lid: [r,g,b] (skin), lashes?: bool }
 */
export function eyeTexture(state, st) {
  const W = 64, H = 32, cv = new Canvas(W, H);
  const cx = W / 2, ink = [...(st.outline || [24, 16, 16]), 255], white = [250, 250, 246, 255];
  const lid = [...st.lid, 255];
  for (const side of [-1, 1]) {
    const ex = cx + side * st.eyeX, ey = st.eyeY, rx = st.rx, ry = st.ry, tilt = -side * (st.tilt || 0);
    const eye = ellipse(ex, ey, rx, ry, tilt), rim = ellipse(ex, ey, rx + 1.3, ry + 1.3, tilt);
    // brows (painted in every state; they lift a little with closed eyes)
    if (st.brow) {
      const bw = st.browW ?? rx * 1.1, by = (st.browY ?? ey - ry - 4) - (state === 'closed' ? 0.5 : 0), bt = (st.browTilt ?? 0) * side;
      const x0 = ex - bw, x1 = ex + bw;
      cv.fill(arc(x0, by + bt, ex, by - (st.browArch ?? 2), x1, by - bt, st.browT ?? 1.6), [...st.brow, 255]);
    }
    if (state === 'closed') {
      // a soft downward arc (happy closed eyes) with a lid-coloured fill
      cv.fill(arc(ex - rx, ey + 1, ex, ey + ry * 0.55, ex + rx, ey + 1, 1.3), ink);
      continue;
    }
    if (state === 'dead') {
      cv.fill(union(segment(ex - rx * 0.8, ey - ry * 0.6, ex + rx * 0.8, ey + ry * 0.6, 1.4), segment(ex - rx * 0.8, ey + ry * 0.6, ex + rx * 0.8, ey - ry * 0.6, 1.4)), ink);
      continue;
    }
    cv.fill(rim, ink);
    cv.fill(eye, white);
    // iris + pupil (looking direction)
    const look = { right: [-1, 0], left: [1, 0], up: [0, -1], down: [0, 1] }[state] || [0, 0];
    const ix = ex + look[0] * rx * 0.38 + side * (st.irisIn ?? 0), iy = ey + look[1] * ry * 0.35 + (st.irisDown ?? 0);
    const ir = st.irisR ?? rx * 0.62;
    cv.fill(inter(ellipse(ix, iy, ir, ir * 1.18), eye), [...st.iris, 255]);
    cv.fill(inter(ellipse(ix, iy + 0.3, ir * 0.55, ir * 0.66), eye), [12, 10, 10, 255]);
    cv.fill(ellipse(ix - ir * 0.35, iy - ir * 0.45, ir * 0.26, ir * 0.3), [255, 255, 255, 255]);
    if (state === 'half_closed') {
      // the upper lid comes down to the middle: lid colour over the upper half, an ink line on its edge
      const lidSdf = (x, y) => Math.max(rim(x, y), y - (ey + 0.5));
      cv.fill(lidSdf, lid);
      cv.fill(inter(rim, (x, y) => Math.abs(y - (ey + 0.5)) - 0.9), ink);
    }
    if (st.lash) cv.fill(segment(ex + side * (rx - 0.5), ey - ry * 0.5, ex + side * (rx + 2.2), ey - ry * 0.9, 0.8), ink);
  }
  void minus;
  return cv.tex;
}

/**
 * One eye (the character's LEFT eye; the right eye's patch mirrors the UVs) as a 32 x 32 RGBA16 decal: the skin around
 * the eye and the lids are transparent (alpha 0; skin-coloured so filtered edges stay skin), the patch is skin-coloured
 * and lit like the head, and the converter draws it with a decal combiner (texel over shade by texel alpha). A white
 * patch under an opaque modulated texture does not work: the RDP clamps the shade at 1, so where the light is strong
 * the lit skin around it gets brighter than the texel skin can (seen in the game as a darker square). Everything in statue units around
 * the eye centre, turned into texels with `k` texels per unit, the eye centre at texel (cx, cy). +x = outward.
 * st: { rx, ry, iris, irisR, irisIn, irisDown, outline, brow, browY, browW, browT, browTilt, browArch, skin, lash,
 *       lidLine }
 */
export function eyeTexture32(state, st, map) {
  const N = 32, cv = new Canvas(N, N);
  const { cx, cy, k } = map;
  const X = (u) => cx + u * k, Y = (v) => cy - v * k, S = (r) => r * k;   // statue units -> texels (v up)
  cv.fill(() => -1, [...st.skin, 0], { erase: true });
  const ink = [...(st.outline || [30, 20, 18]), 255], white = [252, 252, 248, 255];
  const rx = S(st.rx), ry = S(st.ry), ex = X(0), ey = Y(0);
  if (st.brow) {
    const bw = S(st.browW ?? st.rx * 1.1), by = Y(st.browY) - (state === 'closed' ? 0 : 0), lift = S(st.browTilt ?? 0);
    // inner end (towards the nose = -u) and outer end; tilt > 0 lifts the outer end
    cv.fill(arc(ex - bw, by + lift * 0.5, ex, by - S(st.browArch ?? 2), ex + bw, by - lift * 0.5, S(st.browT ?? 3)), [...st.brow, 255]);
  }
  const eye = ellipse(ex, ey, rx, ry, 0), rim = ellipse(ex, ey, rx + S(st.rim ?? 2.4), ry + S(st.rim ?? 2.4), 0);
  if (state === 'closed') { cv.fill(arc(ex - rx * 1.05, ey + 0.5, ex, ey + ry * 0.5, ex + rx * 1.05, ey + 0.5, S(st.rim ?? 2.4) * 0.75), ink); return cv.tex; }
  if (state === 'dead') {
    const t = S(st.rim ?? 2.4) * 0.7;
    cv.fill(union(segment(ex - rx * 0.85, ey - ry * 0.6, ex + rx * 0.85, ey + ry * 0.6, t), segment(ex - rx * 0.85, ey + ry * 0.6, ex + rx * 0.85, ey - ry * 0.6, t)), ink);
    return cv.tex;
  }
  cv.fill(rim, ink);
  cv.fill(eye, white);
  const look = { right: [-1, 0], left: [1, 0], up: [0, -1], down: [0, 1] }[state] || [0, 0];
  const ir = S(st.irisR ?? st.rx * 0.6);
  const ix = ex + look[0] * rx * 0.4 - S(st.irisIn ?? 0), iy = ey + look[1] * ry * 0.35 + S(st.irisDown ?? 0);
  cv.fill(inter(ellipse(ix, iy, ir, ir * 1.15), eye), [...st.iris, 255]);
  cv.fill(inter(ellipse(ix, iy + ir * 0.08, ir * 0.55, ir * 0.65), eye), [14, 10, 10, 255]);
  cv.fill(ellipse(ix + ir * 0.3, iy - ir * 0.42, ir * 0.3, ir * 0.32), [255, 255, 255, 255]);
  if (state === 'half_closed') {
    cv.fill((x, y) => Math.max(rim(x, y), y - ey), [...st.skin, 0], { erase: true });
    cv.fill(inter(rim, (x, y) => Math.abs(y - ey) - S(st.rim ?? 2.4) * 0.6), ink);
  } else if (st.lidLine) {
    // a heavier upper lid (half the eye's top shows as a lid band)
    cv.fill((x, y) => Math.max(rim(x, y), y - (ey - ry * st.lidLine)), [...st.skin, 0], { erase: true });
    cv.fill(inter(rim, (x, y) => Math.abs(y - (ey - ry * st.lidLine)) - S(1.6)), ink);
  }
  return cv.tex;
}
