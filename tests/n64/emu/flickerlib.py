"""The flicker detector's recorder and analysis (tests/n64/emu/flicker.py, vehicle_stress.py --flicker).

The base writes, once a frame, a bit per chunk for the chunks it drew and for the chunks that passed culling but wait
for their page (e64_level.c gE64DrawnBits / gE64MissBits, gE64ChunkBitsFrame = the frame they belong to; a level's
chunk index, a world's draw slot * 512 + the index in the slot). A Recorder samples them every game frame with the
eye; analyze() turns the series into events a viewer sees as flicker:

  blink      a chunk drawn, gone for 1..W frames, drawn again (W = 30 frames, a second): 'page' when it was wanted
             but its page was not in RAM in the gap (cache thrash), 'cull' when it was not even wanted (LOD / PVS /
             frustum ping-pong)
  tier flip  a near / far pair (a chunk with lodNear and the chunks of its place it stands in for: lodFar = its
             lodNear, same layer and family, overlapping) switching near -> far -> near (or far -> near -> far) within W frames
  double     a far chunk drawn together with one of its near chunks (the same ground twice: z-fighting)
  hole       a chunk that waits for its page with no tier of its place drawn instead; 'near' within 4096 units of the
             eye (what the game counts as chunksMissingNear)
  far        the chunks drawn wholly farther than 8192 units from the eye (the skyline: should not drop out)
"""
import math
import os
import struct

import numpy as np

CHUNK_KINDS = ['other', 'g', 'h', 'gs', 'gb', 'b', 'bs', 'bd', 'bt', 'ba', 'bda', 'p', 'pw', 'tf', 'tfa', 't', 'w', 'q',
               'l', 'sky', 'gf', 'fo', 'dt', 'ta', 'sg', 'sga', 'sn', 'sna', 'pk', 'pka', 'bm', 'bma', 'bf', 'bsf', 'wf',
               'qf', 'fof', 'car', 'carf', 'qd', 'lm', 'lma', 'lmx', 'lmm', 'lmma', 'lmmx', 'lmf', 'lmfa', 'lmfx', 'lmi',
               'lmia', 'lmix']
# the kinds whose tiers make places (e64_level.c kind_family: g / h / gf, b / bf, bs / bsf, w / wf, q / qf, fo / fof,
# car / carf, trees)
FAMILY = {1: 1, 2: 1, 20: 1, 5: 2, 32: 2, 6: 3, 33: 3, 16: 4, 34: 4, 17: 5, 35: 5, 21: 6, 36: 6, 37: 7, 38: 7,
          13: 8, 14: 8, 15: 8, 23: 8}
BITS = 25 * 512    # (the base's E64_CHUNK_BITS: E64_DRAW_SLOTS * E64_SLOT_BITS)
SLOT_BITS = 512
W = 30
NEAR = 4096.0
FAR = 8192.0
CHUNK_FMT = np.dtype([("minX", ">i2"), ("minZ", ">i2"), ("maxX", ">i2"), ("maxZ", ">i2"), ("minY", ">i2"), ("maxY", ">i2"),
                      ("layer", "u1"), ("lodFar", "u1"), ("lodNear", "u1"), ("flags", "u1"), ("dl", ">u4"), ("page", ">u2"),
                      ("altPage", ">u2")])


def ram(h, a, n):
    """n bytes of RDRAM at a (virtual or physical) in the N64's byte order (the harness keeps words byte-swapped)"""
    a &= 0x7FFFFF
    a0 = a & ~3
    n0 = ((a + n + 3) & ~3) - a0
    b = np.frombuffer(bytes(h.rdram[a0:a0 + n0]), dtype=np.uint8).reshape(-1, 4)[:, ::-1].ravel()
    return b[a - a0:a - a0 + n].tobytes()


class Chunks:
    """the chunk table as the base indexes it (bit i): box, layer, lods, kind; a world's from its draw slots"""

    def __init__(self, h):
        self.h = h
        self.world = "gE64World" in h.syms and h.s32(h.syms["gE64World"]) != 0
        self.key = None
        self.farOf = None
        self.refresh()

    def refresh(self):
        """(a world: the slots' regions change as the frame moves -- reread when they did) -> True when it changed"""
        h = self.h
        if not self.world:
            if self.key is not None:
                return False
            hdr = h.u32(h.syms["gE64"])
            off, n = h.u32(hdr + 0x0C) & 0xFFFFFF, h.u32(hdr + 0x10)
            arr = np.frombuffer(ram(h, hdr + off, n * 24), dtype=CHUNK_FMT)
            self.key = (hdr, n)
            # (the generator's place table, header 0x9C: each chunk's far chunk -- the pairs the base uses)
            pt = h.u32(hdr + 0x9C) if h.u32(hdr + 4) >= 3 else 0
            self.farOf = np.frombuffer(ram(h, hdr + (pt & 0xFFFFFF), n * 2), dtype=">u2").astype(np.int32) if pt else None
            self._set(arr, np.zeros(n), np.zeros(n), np.arange(n))
            return True
        S = h.syms["gE64DrawSlots"]
        parts, key = [], []
        for s in range(25):
            a = S + s * 52
            ptr, cnt = h.u32(a + 20), h.u16(a + 28)
            key.append((h.s16(a), h.s16(a + 2), ptr, cnt, h.s32(a + 12), h.s32(a + 16)))
        if tuple(key) == self.key:
            return False
        self.key = tuple(key)
        arrs, ox, oz, idx = [], [], [], []
        for s, (_, _, ptr, cnt, dx, dz) in enumerate(key):
            if ptr == 0 or cnt == 0:
                continue
            cnt = min(cnt, SLOT_BITS)
            arrs.append(np.frombuffer(ram(h, ptr, cnt * 24), dtype=CHUNK_FMT))
            ox.append(np.full(cnt, dx)), oz.append(np.full(cnt, dz)), idx.append(s * SLOT_BITS + np.arange(cnt))
        self._set(np.concatenate(arrs), np.concatenate(ox), np.concatenate(oz), np.concatenate(idx))
        return True

    def _set(self, arr, ox, oz, idx):
        n = BITS
        self.valid = np.zeros(n, bool)
        self.valid[idx] = True
        self.box = np.zeros((n, 6), np.float32)
        self.box[idx] = np.stack([arr["minX"] + ox, arr["minY"], arr["minZ"] + oz, arr["maxX"] + ox, arr["maxY"], arr["maxZ"] + oz], 1)
        self.layer = np.zeros(n, np.int16); self.layer[idx] = arr["layer"]
        self.lodFar = np.zeros(n, np.int16); self.lodFar[idx] = arr["lodFar"]
        self.lodNear = np.zeros(n, np.int16); self.lodNear[idx] = arr["lodNear"]
        self.kind = np.zeros(n, np.int16); self.kind[idx] = arr["flags"] & 63
        self.page = np.zeros(n, np.int32); self.page[idx] = arr["page"]
        self.pairs = self._pairs(idx)

    def _pairs(self, idx):
        """far chunk -> its near chunks (the blob's place table; else lodFar = its lodNear, same layer and family, the
        boxes overlapping by half the smaller)"""
        pairs = {}
        if getattr(self, "farOf", None) is not None:
            for q, f in enumerate(self.farOf):
                if f != 0xFFFF and f < len(self.farOf):
                    pairs.setdefault(int(f), []).append(q)
            return {f: np.array(v) for f, v in pairs.items()}
        far = [i for i in idx if self.lodNear[i] > 0]
        cand = [i for i in idx if self.lodFar[i] > 0]
        byL = {}
        for i in cand:
            byL.setdefault((int(self.layer[i]), int(self.lodFar[i])), []).append(i)
        for f in far:
            fam = FAMILY.get(int(self.kind[f]), 0)
            if not fam:
                continue
            L = [i for i in byL.get((int(self.layer[f]), int(self.lodNear[f])), []) if FAMILY.get(int(self.kind[i]), 0) == fam and i != f]
            if not L:
                continue
            L = np.array(L)
            b, B = self.box[f], self.box[L]
            ix = np.clip(np.minimum(b[3], B[:, 3]) - np.maximum(b[0], B[:, 0]), 0, None)
            iz = np.clip(np.minimum(b[5], B[:, 5]) - np.maximum(b[2], B[:, 2]), 0, None)
            a = ix * iz
            amin = np.minimum((b[3] - b[0]) * (b[5] - b[2]), (B[:, 3] - B[:, 0]) * (B[:, 5] - B[:, 2]))
            sel = L[a > 0.5 * np.maximum(amin, 1)]
            if len(sel):
                pairs[int(f)] = sel
        return pairs

    def kind_name(self, i):
        k = int(self.kind[i])
        return CHUNK_KINDS[k] if k < len(CHUNK_KINDS) else str(k)

    def dist(self, eye):
        """each chunk's box distance from the eye (3D)"""
        e = np.asarray(eye, np.float32)
        lo, hi = self.box[:, :3], self.box[:, 3:]
        q = np.maximum(np.maximum(lo - e, e - hi), 0)
        return np.sqrt((q * q).sum(1))


def read_bits(h):
    """this frame's bits -> (frame, drawn, miss) as bool arrays, or None while the base writes them"""
    f = h.u32(h.syms["gE64ChunkBitsFrame"])
    if f == 0:
        return None
    d = np.unpackbits(np.frombuffer(ram(h, h.syms["gE64DrawnBits"], BITS // 8), np.uint8), bitorder="little").astype(bool)
    m = np.unpackbits(np.frombuffer(ram(h, h.syms["gE64MissBits"], BITS // 8), np.uint8), bitorder="little").astype(bool)
    if h.u32(h.syms["gE64ChunkBitsFrame"]) != f:
        return None
    return f, d, m


class Recorder:
    def __init__(self, h, name):
        self.h, self.name = h, name
        self.chunks = Chunks(h)
        self.D, self.M, self.eye, self.focus, self.frame, self.gen = [], [], [], [], [], []
        self.fog = []   # (the depth where the fog is whole: e64_level.c's sC.fogDepth, 0 none)
        self.ticks = []
        self.poolFreeMin = None
        self.trace = [] if os.environ.get("FLICKER_TRACE") else None
        self.cpu, self.cpu_fn = [], None   # (the game frame's CPU ms: set cpu_fn, e.g. vehicle_stress.cpu_ms)
        self.gen_n = 0

    def sample(self, eye, focus=None):
        r = read_bits(self.h)
        if r is None or (self.frame and r[0] == self.frame[-1]):
            return False
        if self.chunks.world and self.chunks.refresh():
            self.gen_n += 1     # (a world's chunk numbering changed: no event is counted across it)
        self.frame.append(r[0])
        self.D.append(r[1])
        self.M.append(r[2])
        self.eye.append(tuple(eye))
        self.focus.append(tuple(focus) if focus is not None else None)
        self.gen.append(self.gen_n)
        self.fog.append(self.h.f32(self.h.syms["sC"] + 0x40) if "sC" in self.h.syms else 0.0)
        if "gE64CullTicks" in self.h.syms:   # (cull_chunks' CPU time: [0] all, [1] the chunk sets, [2] stream_update)
            a = self.h.syms["gE64CullTicks"]
            t = [self.h.u32(a + 4 * i) for i in range(3)]
            if "gE64Prof" in self.h.syms:   # (+ the page cache's: prefetch, loader, places; tries, searches, left)
                b = self.h.syms["gE64Prof"]
                t += [self.h.u32(b + 4 * i) for i in range(6)]
            self.ticks.append(t)
        if self.trace is not None and "sPages" in self.h.syms:
            # (FLICKER_TRACE: the missing chunks' page states -- struct PageState in e64_level.c, 36 bytes)
            sp = self.h.u32(self.h.syms["sPages"])
            fr = self.h.u32(self.h.syms["sFrame"]) if "sFrame" in self.h.syms else 0
            for c in np.flatnonzero(r[2])[:12]:
                pg = int(self.chunks.page[c]) - 1
                if pg < 0:
                    continue
                raw = ram(self.h, sp + 36 * pg, 36)
                a, lu, lw, df, rf, cu, ra, pr, st, wq, vw, cl = struct.unpack(">IIIIIIIfBBBB", raw)
                self.trace.append((len(self.frame), fr, int(c), pg, st, round(pr), vw, cl, fr - rf if rf else -1,
                                   ra - fr if ra > fr else 0, cu - fr if cu > fr else 0, df and fr - df))
        if self.trace is not None and "sRes" in self.h.syms and len(self.frame) % 30 == 1:
            # (and every 30 frames what the cache holds: bytes by class and use)
            h = self.h
            sp, n = h.u32(h.syms["sPages"]), h.s32(h.syms["sResCount"])
            pt = h.u32(h.syms["sPageTable"])
            fr = h.u32(h.syms["sFrame"])
            res = struct.unpack(">%dH" % n, ram(h, h.syms["sRes"], 2 * n)) if n else ()
            agg = {}
            full = []
            for pg in res:
                a, lu, lw, df, rf, cu, ra, pr, st, wq, vw, cl = struct.unpack(">IIIIIIIfBBBB", ram(h, sp + 36 * pg, 36))
                size = struct.unpack(">I", ram(h, pt + 16 * pg + 4, 4))[0]
                full.append((pg, a, size, fr - lu, fr - lw, df and fr - df, fr - rf, round(pr), st, vw, cl))
                k = "%s/%s" % (("fb", "nofb", "cover")[cl] if cl < 3 else cl,
                               "drawn" if lu + 3 > fr else "wanted" if lw + 3 > fr else "idle")
                agg[k] = agg.get(k, 0) + size
            self.trace.append(("cache", len(self.frame), agg, full, [h.u32(h.syms["sRegAt"] + 4 * k) for k in range(4)],
                               h.u32(h.syms["sRegLocked"])))
        if "sPoolListHeadL" in self.h.syms:   # (the main pool's free bytes: what the level's play still takes)
            free = self.h.u32(self.h.syms["sPoolListHeadR"]) - self.h.u32(self.h.syms["sPoolListHeadL"])
            self.poolFreeMin = free if self.poolFreeMin is None else min(self.poolFreeMin, free)
        if self.cpu_fn is not None:
            c = self.cpu_fn(self.h)
            if c is not None:
                self.cpu.append(c)
        return True

    def cull_ms(self):
        """cull_chunks' mean CPU time per frame in ms: [all, the chunk sets (with the places), the stream update, the
        prefetch, the loader, update_places] + the mean counts [requests tried, window searches, requests left]"""
        if not self.ticks:
            return None
        t = np.array(self.ticks, np.float64).mean(0) / 46875.0
        t[6:] *= 46875.0   # (counts)
        return [round(float(v), 2) for v in t]

    def analyze(self, w=W):
        return analyze(self.chunks, np.array(self.D), np.array(self.M), self.eye, np.array(self.gen), w, self.focus, self.fog)


def _gaps(col, w):
    """runs of False in a bool series bounded by True on both sides, at most w long -> [(start, end)]"""
    out = []
    x = np.flatnonzero(np.diff(col.astype(np.int8)))
    # (x: indices i where col[i] != col[i+1])
    starts = [i + 1 for i in x if col[i] and not col[i + 1]]
    ends = [i + 1 for i in x if not col[i] and col[i + 1]]
    j = 0
    for s in starts:
        while j < len(ends) and ends[j] <= s:
            j += 1
        if j < len(ends) and ends[j] - s <= w:
            out.append((s, ends[j]))
    return out


def in_view(ch, eye, focus, k=0.8, fog=0.0):
    """chunks whose box centre is well inside the view (k x the half angles of SM64's 45 degree, 4:3 frustum) and
    whose box begins before the fog is whole (fog > 0: past it a chunk is drawn in the plain fog colour, unseen)"""
    if focus is None:
        return np.ones(BITS, bool)
    e, f = np.asarray(eye, np.float32), np.asarray(focus, np.float32)
    fw = f - e
    fw /= max(1e-3, float(np.linalg.norm(fw)))
    rt = np.array([-fw[2], 0.0, fw[0]], np.float32)
    rt /= max(1e-3, float(np.linalg.norm(rt)))
    up = np.cross(rt, fw)
    c = (ch.box[:, :3] + ch.box[:, 3:]) * 0.5 - e
    z = c @ fw
    tv = math.tan(math.radians(22.5)) * k
    v = (z > 1.0) & (np.abs(c @ rt) < z * tv * 4 / 3) & (np.abs(c @ up) < z * tv)
    if fog and fog > 0.0:
        r = np.linalg.norm(ch.box[:, 3:] - ch.box[:, :3], axis=1) * 0.5
        v &= z - r < fog * 0.95
    return v


def analyze(ch, D, M, eyes, gen, w=W, focus=None, fog=None):
    T = len(D)
    secs = max(T, 1) / 30.0
    r = dict(frames=T)
    if T < 2:
        return r
    # (a world: events only inside one numbering)
    if gen.max() != gen.min():
        cut = np.flatnonzero(np.diff(gen)) + 1
        segs = np.split(np.arange(T), cut)
    else:
        segs = [np.arange(T)]
    V = D | M
    focus = focus if focus is not None else [None] * T
    IV = np.array([in_view(ch, eyes[t], focus[t], fog=fog[t] if fog else 0.0) for t in range(T)])
    blinks = dict(page=0, cull=0)
    seen = dict(page=0, cull=0)   # (in view all the time it was gone: a viewer saw it blink)
    vis_blinks = 0
    byKind = {}
    worst = {}
    for seg in segs:
        if len(seg) < 3:
            continue
        Ds, Ms, Vs, IVs = D[seg], M[seg], V[seg], IV[seg]
        cols = np.flatnonzero(Ds.any(0) & ~Ds.all(0))
        for c in cols:
            for s, e in _gaps(Ds[:, c], w):
                k = "page" if Ms[s:e, c].any() else "cull"
                blinks[k] += 1
                if IVs[max(0, s - 1):min(len(seg), e + 1), c].all():
                    seen[k] += 1
                kn = ch.kind_name(c)
                byKind.setdefault(kn, dict(page=0, cull=0))[k] += 1
                worst[int(c)] = worst.get(int(c), 0) + 1
        cols = np.flatnonzero(Vs.any(0) & ~Vs.all(0))
        for c in cols:
            vis_blinks += len(_gaps(Vs[:, c], w))
    r["blinks"] = blinks
    r["blinksPerSec"] = round((blinks["page"] + blinks["cull"]) / secs, 2)
    r["pageBlinksPerSec"] = round(blinks["page"] / secs, 2)
    r["cullBlinksPerSec"] = round(blinks["cull"] / secs, 2)
    r["visBlinksPerSec"] = round(vis_blinks / secs, 2)
    r["seenBlinksPerSec"] = round((seen["page"] + seen["cull"]) / secs, 2)
    r["seenBlinks"] = seen
    r["blinksByKind"] = dict(sorted(byKind.items(), key=lambda kv: -(kv[1]["page"] + kv[1]["cull"]))[:8])
    r["worstChunks"] = [dict(i=c, kind=ch.kind_name(c), n=n, box=[int(v) for v in ch.box[c]], lodNear=int(ch.lodNear[c]),
                             lodFar=int(ch.lodFar[c])) for c, n in sorted(worst.items(), key=lambda kv: -kv[1])[:6]]
    # tiers: per far chunk and its near chunks, the state each frame: 1 near, 2 far, 3 both, 0 neither
    flips, double, doubleGround = 0, 0, 0
    flipKinds = {}
    nearOf = {}
    for f, ns in ch.pairs.items():
        for n in ns:
            nearOf.setdefault(int(n), []).append(f)
        nd = D[:, ns].any(1)
        fd = D[:, f]
        st = nd.astype(np.int8) + 2 * fd.astype(np.int8)
        both = st == 3
        double += int(both.sum())
        if ch.kind_name(f) in ("g", "gf"):
            doubleGround += int(both.sum())
        # flips: the sequence of 1 / 2 states (0 and 3 skipped), X -> Y -> X within w frames
        idx = np.flatnonzero((st == 1) | (st == 2))
        if len(idx) < 3:
            continue
        sv = st[idx]
        ch_at = np.flatnonzero(np.diff(sv)) + 1
        for a, b in zip(ch_at, ch_at[1:]):
            # (X -> Y -> X while in view: a place that left the view as X and came back as Y, then turned X again, is
            #  a refinement on its return, not a flip)
            if idx[b] - idx[a] <= w and gen[idx[a]] == gen[idx[b]] and idx[b] - idx[a - 1] == b - (a - 1):
                flips += 1
                flipKinds[ch.kind_name(f)] = flipKinds.get(ch.kind_name(f), 0) + 1
    r["tierFlipsPerSec"] = round(flips / secs, 2)
    r["tierFlipKinds"] = flipKinds
    r["doubleChunkFrames"] = double
    r["doubleGroundPerFrame"] = round(doubleGround / T, 2)
    # holes: waiting for their page with nothing of their place drawn
    holes, nearHoles, farN = [], [], []
    for t in range(T):
        m = np.flatnonzero(M[t])
        dist = ch.dist(eyes[t])
        hn = hnear = 0
        for c in m:
            cov = False
            if int(c) in nearOf:
                cov = any(D[t, f] for f in nearOf[int(c)])
            if not cov and int(c) in ch.pairs:
                cov = bool(D[t, ch.pairs[int(c)]].any())
            if not cov:
                hn += 1
                hnear += dist[c] < NEAR
        holes.append(hn)
        nearHoles.append(hnear)
        farN.append(int((D[t] & (dist > FAR)).sum()))
    holes, nearHoles, farN = np.array(holes), np.array(nearHoles), np.array(farN)
    r["holesPerFrame"] = round(float(holes.mean()), 2)
    r["nearHolesPerFrame"] = round(float(nearHoles.mean()), 2)
    r["maxNearHoles"] = int(nearHoles.max())
    r["holeFrames"] = int((holes > 0).sum())
    r["drawnPerFrame"] = round(float(D.sum(1).mean()), 1)
    r["missingPerFrame"] = round(float(M.sum(1).mean()), 1)
    r["farDrawn"] = dict(mean=round(float(farN.mean()), 1), min=int(farN.min()), max=int(farN.max()))
    # the far set's churn: frame to frame, how many far chunks came or went (a still camera: should be 0)
    fd = D & np.array([ch.dist(e) > FAR for e in eyes])
    r["farChurnPerFrame"] = round(float((fd[1:] ^ fd[:-1]).sum(1).mean()), 2)
    return r


def screen_flicker(paths, thr=40):
    """consecutive screenshots of a still camera -> the share of pixels that changed by more than thr (any channel),
    per pair: (mean, max, the pairs over 0.1 %)"""
    from PIL import Image
    prev, out = None, []
    for p in paths:
        a = np.asarray(Image.open(p).convert("RGB"), np.int16)
        if prev is not None and prev.shape == a.shape:
            out.append(float((np.abs(a - prev).max(2) > thr).mean()))
        prev = a
    if not out:
        return dict(pairs=0)
    o = np.array(out)
    return dict(pairs=len(o), meanPct=round(100 * float(o.mean()), 3), maxPct=round(100 * float(o.max()), 3),
                over01=int((o > 0.001).sum()))
