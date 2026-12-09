#!/usr/bin/env python3
"""Builds a contract-format level blob (docs/ARCHITECTURE.md "LEVEL BLOB") for testing the base ROM
before the level compiler exists, and writes it into a copy of the base ROM.

The test map: a flat textured ground of 10 x 10 chunks spanning +-15000, boxes as buildings (walls +
roofs with collision), a ramp up to a platform, towers near the map's corners, a pool of shallow
water, two cars, a parked plane, yellow / red / blue coins, a 1-up and a power star.

--life: townspeople too (a life block, docs/FORMAT_NOTES.md LF1-LF2): a walking loop in front of the spawn and a
chat place, no driving cars (test_punch.py; the default map has none, so the other tests see no people).

usage: make_test_blob.py BASE_ROM OUT_ROM [--blob OUT_BLOB] [--json OUT_JSON] [--life] [--looks FOLK,GARB]
       (BASE_ROM: the patched base ROM, web/base/earth64-base.bps applied to the USA ROM)
"""
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gbi as G
from n64rom import fix_crc

BLOB_ROM = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'web', 'base', 'base.json')))['BLOB_ROM']
SEG = 0x0E000000
Z = G.ZERO

# ------------------------------------------------------------------------------------------ layout
HALF = 15000
NC = 10                      # ground chunks per side
TILE = 300                   # ground texture repeat (units)
SPAWN = (0, 0, 1500, 0x8000)  # x y z yaw (facing -z)
BUILDINGS = [  # x0, z0, x1, z1, height, rgb
    (-2400, -1400, -1400, -600, 1200, (200, 180, 150)),
    (1400, -2600, 2600, -1800, 1800, (170, 180, 200)),
    (-800, -5200, 800, -4200, 600, (210, 150, 130)),
    (3000, 1200, 3800, 2200, 900, (180, 200, 160)),
    (13200, 13200, 14400, 14400, 3000, (220, 220, 230)),     # corner towers (bounds test landmarks)
    (-14400, -14400, -13200, -13200, 3000, (230, 200, 120)),
    (13200, -14400, 14400, -13200, 2000, (150, 200, 230)),
    (-14400, 13200, -13200, 14400, 2000, (200, 150, 220)),
]
RAMP = (3000, -1000, 5000, -400, 600)   # x0 z0 x1 z1 top height: rises along +x, a platform after it
PLATFORM = (5000, -1000, 6000, -400)
POOL = (-9000, -9000, -6000, -6000, 120)
PLANE = (-3000, 0, 3500, 0x4000)        # x y z yaw: a parked plane (nose +x)  # a water box (x0 z0 x1 z1 y): shallow, Mario wades


# ------------------------------------------------------------------------------------------ the blob
class Blob:
    def __init__(self):
        self.b = bytearray(0x100)  # (the version 3 header)

    def put(self, data, align=8):
        while len(self.b) % align:
            self.b.append(0)
        off = len(self.b)
        self.b += data
        return SEG + off

    def reserve(self, n, align=8):
        return self.put(bytes(n), align)

    def patch(self, seg, data):
        o = seg - SEG
        self.b[o:o + len(data)] = data


LOOKS = (0, 0)   # (--looks)

def sm64_normal(a, b, c):
    """read_surface_data's normal: (v2 - v1) x (v3 - v2)"""
    ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    vx, vy, vz = c[0] - b[0], c[1] - b[1], c[2] - b[2]
    return (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)


class Mesh:
    """Triangles with vertex colours (and uvs), facing a wanted direction."""

    def __init__(self):
        self.tris = []

    def tri(self, a, b, c, want, col, uv=None):
        n = sm64_normal(a, b, c)
        if n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0:
            b, c = c, b
            if uv:
                uv = (uv[0], uv[2], uv[1])
        self.tris.append(((a, b, c), col, uv))

    def quad(self, a, b, c, d, want, col, uv=None):
        self.tri(a, b, c, want, col, uv and (uv[0], uv[1], uv[2]))
        self.tri(a, c, d, want, col, uv and (uv[0], uv[2], uv[3]))


def shade(rgb, k):
    return tuple(max(0, min(255, int(c * k))) for c in rgb)


def mesh_dl(blob, mesh, setup, restore):
    """Vertices (3 per triangle, 30 per load: 10 triangles) and the display list."""
    d = G.DL()
    setup(d)
    tris = mesh.tris
    for i in range(0, len(tris), 10):
        part = tris[i:i + 10]
        vb = b""
        for (vs, col, uv) in part:
            for k, v in enumerate(vs):
                s, t = (uv[k] if uv else (0, 0))
                c = col[k] if isinstance(col[0], tuple) else col
                vb += G.vtx_bytes(v[0], v[1], v[2], s, t, *c)
        addr = blob.put(vb, 16)
        d.vtx(addr, len(part) * 3)
        for j in range(0, len(part), 2):
            if j + 1 < len(part):
                d.tri2(3 * j, 3 * j + 1, 3 * j + 2, 3 * j + 3, 3 * j + 4, 3 * j + 5)
            else:
                d.tri1(3 * j, 3 * j + 1, 3 * j + 2)
    restore(d)
    d.end()
    return blob.put(d.bytes(), 8)


def fog_opaque_setup(tex=None):
    def f(d):
        d.pipe_sync()
        d.cycle(G.G_CYC_2CYCLE)
        d.render_mode(G.RM_FOG_SHADE_A, G.RM_AA_ZB_OPA_SURF2)
        d.geometry(0, G.G_FOG)
        d.geometry(G.G_LIGHTING, 0)
        if tex:
            d.combine(G.TEXEL0, Z, G.SHADE, Z, Z, Z, Z, G.SHADE, Z, Z, Z, G.COMBINED, Z, Z, Z, G.COMBINED)
            d.texture(0xFFFF, 0xFFFF, 1)
            d.load_texture_rgba16(tex, 32, 32, 5, 5)
        else:
            d.combine(Z, Z, Z, G.SHADE, Z, Z, Z, G.SHADE, Z, Z, Z, G.COMBINED, Z, Z, Z, G.COMBINED)
    return f


def fog_xlu_setup(alpha):
    def f(d):
        d.pipe_sync()
        d.cycle(G.G_CYC_2CYCLE)
        d.render_mode(G.RM_FOG_SHADE_A, G.RM_AA_ZB_XLU_SURF2)
        d.geometry(0, G.G_FOG)
        d.geometry(G.G_LIGHTING, 0)
        d.combine(Z, Z, Z, G.SHADE, Z, Z, Z, G.ENVIRONMENT, Z, Z, Z, G.COMBINED, Z, Z, Z, G.COMBINED)
        d.env(255, 255, 255, alpha)
    return f


def restore(d):
    """the vanilla state every chunk leaves behind"""
    d.pipe_sync()
    d.cycle(G.G_CYC_1CYCLE)
    d.render_mode(G.RM_AA_ZB_OPA_SURF, G.RM_AA_ZB_OPA_SURF2)
    d.geometry(G.G_FOG, 0)
    d.geometry(0, G.G_LIGHTING)
    d.combine(Z, Z, Z, G.SHADE, Z, Z, Z, G.SHADE, Z, Z, Z, G.SHADE, Z, Z, Z, G.SHADE)
    d.texture(0xFFFF, 0xFFFF, 0)


def ground_texture():
    """32x32 RGBA16: grass greens with a light grid line (every tile: 300 units)"""
    out = b""
    for y in range(32):
        for x in range(32):
            n = ((x * 7 + y * 13) ^ (x * y)) % 5
            r, g, b = 70 + n * 6, 130 + n * 8, 60 + n * 4
            if x == 0 or y == 0:
                r, g, b = 200, 210, 180
            if (x // 16 + y // 16) % 2:
                r, g, b = r - 12, g - 12, b - 8
            out += struct.pack(">H", (r >> 3) << 11 | (g >> 3) << 6 | (b >> 3) << 1 | 1)
    return out


class Collision:
    def __init__(self):
        self.verts, self.index, self.tris = [], {}, []

    def v(self, p):
        p = tuple(int(round(c)) for c in p)
        if p not in self.index:
            self.index[p] = len(self.verts)
            self.verts.append(p)
        return self.index[p]

    def tri(self, a, b, c, want, kind=0):
        n = sm64_normal(a, b, c)
        if n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0:
            b, c = c, b
        self.tris.append((kind, self.v(a), self.v(b), self.v(c)))

    def quad(self, a, b, c, d, want, kind=0):
        self.tri(a, b, c, want, kind)
        self.tri(a, c, d, want, kind)

    def wall(self, p0, p1, y0, y1, want):
        """a vertical wall from p0 to p1 (xz), split into pieces no longer/taller than 1000"""
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        nx, ny = max(1, math.ceil(L / 1000)), max(1, math.ceil((y1 - y0) / 1000))
        for i in range(nx):
            a = (p0[0] + (p1[0] - p0[0]) * i / nx, p0[1] + (p1[1] - p0[1]) * i / nx)
            b = (p0[0] + (p1[0] - p0[0]) * (i + 1) / nx, p0[1] + (p1[1] - p0[1]) * (i + 1) / nx)
            for j in range(ny):
                ya, yb = y0 + (y1 - y0) * j / ny, y0 + (y1 - y0) * (j + 1) / ny
                self.quad((a[0], ya, a[1]), (b[0], ya, b[1]), (b[0], yb, b[1]), (a[0], yb, a[1]), want)

    def encode(self):
        out = [0x40, len(self.verts)]
        for p in self.verts:
            out += list(p)
        kinds = sorted(set(t[0] for t in self.tris))
        for k in kinds:
            ts = [t for t in self.tris if t[0] == k]
            out += [k, len(ts)]
            for t in ts:
                out += [t[1], t[2], t[3]]
        out += [0x41, 0x42]
        return struct.pack(">%dh" % len(out), *[v if v < 0x8000 else v - 0x10000 for v in out])


def box_meshes(x0, z0, x1, z1, h, rgb, y0=0):
    m = Mesh()
    top = shade(rgb, 1.05)
    m.quad((x0, y0 + h, z0), (x1, y0 + h, z0), (x1, y0 + h, z1), (x0, y0 + h, z1), (0, 1, 0), top)
    sides = [((x0, z0), (x1, z0), (0, 0, -1), 0.75), ((x1, z0), (x1, z1), (1, 0, 0), 0.9),
             ((x1, z1), (x0, z1), (0, 0, 1), 0.6), ((x0, z1), (x0, z0), (-1, 0, 0), 0.8)]
    for (a, b, want, k) in sides:
        lo, hi = shade(rgb, k * 0.75), shade(rgb, k)
        m.quad((a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y0 + h, b[1]), (a[0], y0 + h, a[1]), want,
               (lo, lo, hi, hi) if False else shade(rgb, k))
    return m, sides


# the townspeople (--life): walking ways (x0, z0, x1, z1) round a block in front of the spawn, a chat place
LIFE_WAYS = [(-800, 200, 800, 200), (800, 200, 800, 1000), (800, 1000, -800, 1000), (-800, 1000, -800, 200)]
LIFE_CHAT = (0, 0, 700)


def life_block():
    ways = b"".join(struct.pack(">6hBBBB", x0, z0, x1, z1, 0, 0, 16, 0, 0, 4) for (x0, z0, x1, z1) in LIFE_WAYS)
    spots = struct.pack(">3hBB", LIFE_CHAT[0], LIFE_CHAT[1], LIFE_CHAT[2], 4, 0)
    b = struct.pack(">HH12x", len(LIFE_WAYS), 1) + ways + spots
    while len(b) % 16:
        b += b"\0"
    return b


def build(life=False):
    blob = Blob()
    col = Collision()
    chunks = []

    tex = blob.put(ground_texture(), 8)

    # the ground: NC x NC chunks of 2 triangles (the texture repeats every TILE units)
    step = 2 * HALF // NC
    for j in range(NC):
        for i in range(NC):
            x0, z0 = -HALF + i * step, -HALF + j * step
            x1, z1 = x0 + step, z0 + step
            m = Mesh()
            k = 0.85 + 0.15 * (((i + j) % 2))
            c = shade((255, 255, 255), k)
            tx = step / TILE * 32 * 32
            m.quad((x0, 0, z0), (x0, 0, z1), (x1, 0, z1), (x1, 0, z0), (0, 1, 0),
                   (c, shade(c, 0.95), c, shade(c, 1.0)), ((0, 0), (0, tx), (tx, tx), (tx, 0)))
            dl = mesh_dl(blob, m, fog_opaque_setup(tex), restore)
            chunks.append((x0, z0, x1, z1, 0, 0, 1, 0, dl))
            col.quad((x0, 0, z0), (x0, 0, z1), (x1, 0, z1), (x1, 0, z0), (0, 1, 0))

    # buildings
    for (x0, z0, x1, z1, h, rgb) in BUILDINGS:
        m, sides = box_meshes(x0, z0, x1, z1, h, rgb)
        dl = mesh_dl(blob, m, fog_opaque_setup(), restore)
        chunks.append((x0, z0, x1, z1, 0, h, 1, 0, dl))
        for (a, b, want, k) in sides:
            col.wall(a, b, 0, h, want)
        col.quad((x0, h, z0), (x1, h, z0), (x1, h, z1), (x0, h, z1), (0, 1, 0))

    # the ramp: up along +x to the platform's height, then the platform
    rx0, rz0, rx1, rz1, rh = RAMP
    m = Mesh()
    rc = (190, 170, 140)
    m.quad((rx0, 0, rz0), (rx0, 0, rz1), (rx1, rh, rz1), (rx1, rh, rz0), (-0.3, 1, 0), shade(rc, 1.0))
    m.tri((rx0, 0, rz0), (rx1, 0, rz0), (rx1, rh, rz0), (0, 0, -1), shade(rc, 0.7))
    m.tri((rx0, 0, rz1), (rx1, 0, rz1), (rx1, rh, rz1), (0, 0, 1), shade(rc, 0.6))
    px0, pz0, px1, pz1 = PLATFORM
    pm, psides = box_meshes(px0, pz0, px1, pz1, rh, (160, 160, 170))
    m.tris += pm.tris
    dl = mesh_dl(blob, m, fog_opaque_setup(), restore)
    chunks.append((rx0, rz0, px1, pz1, 0, rh, 1, 0, dl))
    col.quad((rx0, 0, rz0), (rx0, 0, rz1), (rx1, rh, rz1), (rx1, rh, rz0), (-0.3, 1, 0))
    for (a, b, want, k) in psides:
        if want == (-1, 0, 0):
            continue           # (the ramp's top meets this side)
        col.wall(a, b, 0, rh, want)
    col.quad((px0, rh, pz0), (px1, rh, pz0), (px1, rh, pz1), (px0, rh, pz1), (0, 1, 0))
    # the ramp's sides: walls under its slope (triangles)
    for z, want in ((rz0, (0, 0, -1)), (rz1, (0, 0, 1))):
        col.tri((rx0 + 200, 0, z), (rx1, 0, z), (rx1, rh - 30, z), want)

    # the pool's water surface (transparent layer)
    wx0, wz0, wx1, wz1, wy = POOL
    m = Mesh()
    m.quad((wx0, wy, wz0), (wx0, wy, wz1), (wx1, wy, wz1), (wx1, wy, wz0), (0, 1, 0), (60, 110, 200))
    dl = mesh_dl(blob, m, fog_xlu_setup(150), restore)
    chunks.append((wx0, wz0, wx1, wz1, wy, wy, 5, 0, dl))

    # tables
    chunk_bytes = b"".join(struct.pack(">hhhhhhBBxxIHH", *c, 0, 0) for c in chunks)  # (version 3: 24-byte chunks, no pages)
    chunk_table = blob.put(chunk_bytes, 8)
    collision = blob.put(col.encode(), 8)

    sx, sy, sz, syaw = SPAWN
    objs = [
        (1, 600, 0, 1200, 0x0000, 0),       # red car beside the spawn, nose +z
        (1, -1500, 0, 2500, 0x4000, 1),     # blue car
        (4, 0, 300, -3000, 0, 0),           # power star 1 (index 0)
        (5, -600, 60, 600, 0, 0),           # blue coin
        (6, 600, 80, -600, 0, 0),           # 1-up
        (3, 2000, 60, 500, 0, 1),           # red coins (their star: index 1)
        (3, 2400, 60, 500, 0, 1),
        (7, 2200, 300, 900, 0, 1),          # the red coins' star appears here
    ]
    for k in range(10):
        objs.append((2, -300 + 0, 60, 900 - k * 150, 0, 0))   # a line of yellow coins
    obj_bytes = b"".join(struct.pack(">HhhhhH", *o) for o in objs)
    objects = blob.put(obj_bytes, 8)
    water = blob.put(struct.pack(">6h", wx0, wz0, wx1, wz1, wy, 0), 8)
    # a parked plane (e64_plane.h struct E64Planes, header 0x98): west of the spawn, nose +x, a long clear run
    px, py, pz, pyaw = PLANE
    planes = blob.put(struct.pack(">HHI", 1, 1, 0) + struct.pack(">iihhHBB", px, pz, py, pyaw, 18000, 3, 0), 8)

    map_seg, map_place = build_map(blob)
    life_seg = life_tab = 0
    if life:
        lb = life_block()
        life_tab = blob.put(bytes(8), 8)
        # (--looks FOLK,GARB: the people's skin and hair mix and their regional dress, e64.h E64Life.folk / .garb)
        life_seg = blob.put(struct.pack(">HBBIIBBBBBBBBI", 1, 1, 1, len(lb), life_tab, 0, 0, 0, 1, LOOKS[0], 0, LOOKS[1], 0, 0), 8)
    while len(blob.b) % 16:
        blob.b.append(0)
    total = len(blob.b)
    map_rom = map_place(total)
    if life:
        while (total + len(map_rom)) % 16:
            map_rom += b"\0"
        blob.patch(life_tab, struct.pack(">II", total + len(map_rom), len(lb)))
        map_rom += lb
    name = b"EARTH 64 TEST MAP"
    hdr = struct.pack(">4sIIIIIIII", b"E64L", 3, total, chunk_table, len(chunks), collision, len(col.tris),
                      objects, len(objs))
    hdr += struct.pack(">hhhh", sx, sy, sz, syaw - 0x10000 if syaw >= 0x8000 else syaw)
    hdr += bytes((110, 165, 235, 255)) + bytes((200, 220, 240, 255))
    hdr += struct.pack(">hhhh", 985, 1000, HALF + 500, -3000)
    hdr += struct.pack(">BBH", 0, 0, 1)
    # (0x48 sky, 0x4C pages, 0x50 count, 0x54 imageSize, 0x58 maxPage, 0x5C border)
    hdr += struct.pack(">II", water, 1) + struct.pack(">IIIIIhh", 0, 0, 0, total + len(map_rom), 0, 0, 0)
    hdr += name.ljust(32, b"\0")
    assert len(hdr) == 0x80, len(hdr)
    blob.b[0:0x80] = hdr
    blob.b[0x80:0x90] = struct.pack(">IIII", 0, 0, 0, map_seg)   # version 3: no PVS, no scrolls; the map (0x8C)
    blob.b[0x98:0x9C] = struct.pack(">I", planes)                # the planes' spots (0x98)
    blob.b[0x94:0x98] = struct.pack(">I", life_seg)              # the townspeople (0x94; 0: none)
    info = dict(size=len(blob.b), chunks=len(chunks), surfaces=len(col.tris), vertices=len(col.verts), objects=len(objs),
                map=dict(ram=total, rom=len(map_rom)))
    return bytes(blob.b) + map_rom, info


# ------------------------------------------------------------------------------------------ the map (e64.h E64Map)
MAP_COLORS = [(24, 30, 38), (58, 66, 72), (56, 92, 66), (110, 115, 124), (140, 146, 158), (28, 70, 112),
              (196, 202, 204), (30, 33, 37), (150, 130, 100)]


def map_class(x, z):
    if abs(x) > HALF or abs(z) > HALF:
        return 0
    for (x0, z0, x1, z1, h, _) in BUILDINGS:
        if x0 <= x <= x1 and z0 <= z <= z1:
            return 4 if h > 1500 else 3
    if RAMP[0] <= x <= PLATFORM[2] and RAMP[1] <= z <= RAMP[3]:
        return 8
    if POOL[0] <= x <= POOL[2] and POOL[1] <= z <= POOL[3]:
        return 5
    if abs(x) < 160 or abs(z - 1500) < 160:   # two "roads" through the spawn
        return 6 if abs(x) < 110 or abs(z - 1500) < 110 else 7
    return 2 if (x < -8000 and z > 6000) else 1


def map_level(upt, n):
    span = 31 * upt
    minx = minz = -(n * 31 * upt) / 2
    tiles = bytearray(n * n * 1024)
    for ty in range(n):
        for tx in range(n):
            o = (ty * n + tx) * 1024
            for y in range(32):
                z = minz + (ty * 31 + y) * upt
                for x in range(32):
                    tiles[o + y * 32 + x] = map_class(minx + (tx * 31 + x) * upt, z)
    return minx, minz, bytes(tiles)


def build_map(blob):
    tlut = b"".join(struct.pack(">H", (r >> 3) << 11 | (g >> 3) << 6 | (b >> 3) << 1 | 1) for (r, g, b) in MAP_COLORS)
    tlut += bytes(512 - len(tlut))
    upt0 = 2 * HALF / (8 * 31)
    x0, z0, t0 = map_level(upt0, 8)
    x1, z1, t1 = map_level(upt0 / 2, 16)
    tl = blob.put(tlut, 16)
    t0a = blob.put(t0, 16)
    head = bytearray(0x48)
    struct.pack_into(">HHHHfhh", head, 0, 1, 32, 31, 0, 0.01, HALF, HALF)
    struct.pack_into(">fffHHI", head, 0x10, upt0, x0, z0, 8, 8, t0a)
    struct.pack_into(">fffHHI", head, 0x24, upt0 / 2, x1, z1, 16, 16, 0)
    struct.pack_into(">III", head, 0x38, tl, 0, 0)
    seg = blob.put(bytes(head), 16)

    def place(rom_off):
        blob.patch(seg + 0x34, struct.pack(">I", rom_off))
        return t1
    return seg, place


def write_rom(base, blob, out):
    rom = bytearray(open(base, "rb").read())
    if len(rom) > BLOB_ROM:
        rom = rom[:BLOB_ROM]
    rom += b"\xFF" * (BLOB_ROM - len(rom))
    rom += blob
    while len(rom) % 0x100000:      # (a whole number of MB: some emulators like it)
        rom.append(0xFF)
    fix_crc(rom)
    open(out, "wb").write(rom)


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--looks" in args:
        LOOKS = tuple(int(v) for v in args[args.index("--looks") + 1].split(","))
    blob, info = build(life="--life" in args)
    if "--blob" in args:
        open(args[args.index("--blob") + 1], "wb").write(blob)
    if "--json" in args:
        json.dump(info, open(args[args.index("--json") + 1], "w"))
    write_rom(args[0], blob, args[1])
    print("test blob:", info, "->", args[1])
