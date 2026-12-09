#!/usr/bin/env python3
"""Earth 64's townsfolk and birds (e64_life.c): original low-poly models and the looks' palettes, written as
base/src/earth64/model/life_model.inc.c.

    python3 base/tools/life_model.py

People are drawn in parts, each in one colour the base picks per person (gDPSetPrimColor; the vertex colours carry
the baked light -- sun from above, sky, ambient occlusion towards the feet, under the arms and at the neck -- and the
dark details such as eyes and brows; the combiner multiplies them):
  - the body: torso (the top or a coat), skirt (a skirt, a dress's lower half, or a coat's tails), head with neck and
    ears (skin), the face (eyes, brows, mouth: very dark skin), hair or a hat (seven styles)
  - the limbs, posed per animation frame (baked forward kinematics: no matrices per limb): thighs, shins, shoes,
    and per side the upper arm (the top) and the forearm with the hand (skin, or the sleeve); a held umbrella and a
    carried bag have their own right arm
  - carried things: a shoulder bag, a backpack, a handbag, a shopping bag, an umbrella
  - a far model (boxes) for people beyond the near range, a soft round shadow
Birds are vertex coloured (no prim): a pigeon (stand, peck, two wing beats) and a gull (glide, two beats).
The palettes (skin, hair, clothes) and the regional mixes (skin and hair weights per region) are written too, so
this file is the one place the people's looks are made (the preview tool uses the same tables).

Units: a person is ~172 tall at scale 1 (Mario stands ~160), facing +z, y up, +x their left.
"""
import math
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "earth64", "model", "life_model.inc.c")
LIGHT = (0.42, 0.78, 0.46)


def norm(v):
    l = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / l for c in v)


LIGHT = norm(LIGHT)


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def mul(a, s):
    return tuple(x * s for x in a)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def clamp01(v):
    return max(0.0, min(1.0, v))


def rot_x(v, deg):
    """pitch: positive swings a hanging limb (0,-1,0) forward to +z"""
    a = math.radians(deg)
    x, y, z = v
    return (x, y * math.cos(a) + z * math.sin(a), -y * math.sin(a) + z * math.cos(a))


def rot_z(v, deg):
    """roll about the forward axis: positive turns -y towards +x"""
    a = math.radians(deg)
    x, y, z = v
    return (x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z)


def body_ao(p):
    """ambient occlusion (design units): darker towards the feet, under the arms, between the legs, under the chin"""
    x, y, z = p
    a = 0.76 + 0.24 * clamp01(y / 80.0)
    if 62.0 < y < 96.0 and abs(x) > 15.0:
        a *= 0.86     # (the torso's sides under the arms)
    if y < 56.0 and abs(x) < 5.5:
        a *= 0.84     # (inner thighs)
    if 106.0 < y < 116.0 and abs(x) < 10.0:
        a *= 0.80     # (under the chin)
    return a




class Mesh:
    """vertices with a grey level (baked light x tone x occlusion) and triangles; outward winding from a centre"""

    def __init__(self, ao=body_ao):
        self.v = []      # (pos, tone)
        self.t = []      # (a, b, c)
        self.flat = []   # per vertex: an explicit normal (or None: smooth)
        self.ao = ao

    def vert(self, p, tone=1.0, normal=None):
        self.v.append((p, tone))
        self.flat.append(normal)
        return len(self.v) - 1

    def tri(self, a, b, c, centre=None, out=None):
        pa, pb, pc = self.v[a][0], self.v[b][0], self.v[c][0]
        n = cross(sub(pb, pa), sub(pc, pa))
        if out is None:
            m = mul(add(add(pa, pb), pc), 1 / 3)
            out = sub(m, centre)
        if dot(n, out) < 0:
            b, c = c, b
        self.t.append((a, b, c))

    def quad(self, a, b, c, d, centre=None, out=None):
        self.tri(a, b, c, centre, out)
        self.tri(a, c, d, centre, out)

    def merge(self, other):
        base = len(self.v)
        self.v += other.v
        self.flat += other.flat
        self.t += [(a + base, b + base, c + base) for a, b, c in other.t]
        return self

    def colours(self, two_sided=False):
        """baked light per vertex: smooth normals (or the explicit ones), sun + sky + ambient, x occlusion x tone"""
        acc = [(0.0, 0.0, 0.0)] * len(self.v)
        for a, b, c in self.t:
            n = cross(sub(self.v[b][0], self.v[a][0]), sub(self.v[c][0], self.v[a][0]))
            for k in (a, b, c):
                acc[k] = add(acc[k], n)
        out = []
        for k, (p, tone) in enumerate(self.v):
            n = norm(self.flat[k] or acc[k])
            d = dot(n, LIGHT)
            if two_sided:
                d = abs(d)
            lit = 0.60 + 0.40 * max(0.0, d) + 0.08 * max(0.0, n[1]) - 0.12 * max(0.0, -n[1])
            ao = self.ao(p) if self.ao else 1.0
            out.append(clamp01(lit * tone * ao))
        return out


def ring(centre, u, v, ru, rv, n=4, phase=45.0):
    pts = []
    for k in range(n):
        a = math.radians(phase + 360.0 * k / n)
        pts.append(add(centre, add(mul(u, ru * math.cos(a)), mul(v, rv * math.sin(a)))))
    return pts


def sum_pts(ps):
    s = (0.0, 0.0, 0.0)
    for p in ps:
        s = add(s, p)
    return s


def tube(m, rings, tone=1.0, cap_start=False, cap_end=False, tones=None):
    """rings of equal size: quads between them; caps as fans"""
    ids = []
    for r_i, r in enumerate(rings):
        t = tones[r_i] if tones else tone
        ids.append([m.vert(p, t) for p in r])
    for r_i in range(len(rings) - 1):
        A, B = ids[r_i], ids[r_i + 1]
        n = len(A)
        ca = mul(sum_pts([m.v[i][0] for i in A]), 1 / n)
        cb = mul(sum_pts([m.v[i][0] for i in B]), 1 / n)
        mid = mul(add(ca, cb), 0.5)
        for k in range(n):
            k2 = (k + 1) % n
            m.quad(A[k], A[k2], B[k2], B[k], centre=mid)
    for cap, r_i in ((cap_start, 0), (cap_end, len(rings) - 1)):
        if not cap:
            continue
        R = ids[r_i]
        c = mul(sum_pts([m.v[i][0] for i in R]), 1 / len(R))
        other = mul(sum_pts([m.v[i][0] for i in ids[1 if r_i == 0 else r_i - 1]]), 1 / len(R))
        out = sub(c, other)
        for k in range(1, len(R) - 1):
            m.tri(R[0], R[k], R[k + 1], out=out)
    return ids


def box(m, lo, hi, tone=1.0, faces="tbsfk"):
    """an axis box; faces: t top, b bottom, s the two sides (x), f front (+z), k back (-z)"""
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    c = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    P = [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)]
    ids = [m.vert(p, tone) for p in P]
    F = []
    if "t" in faces:
        F.append((4, 5, 6, 7))
    if "b" in faces:
        F.append((0, 1, 2, 3))
    if "s" in faces:
        F += [(1, 2, 6, 5), (3, 0, 4, 7)]
    if "f" in faces:
        F.append((2, 3, 7, 6))
    if "k" in faces:
        F.append((0, 1, 5, 4))
    for f in F:
        m.quad(*[ids[i] for i in f], centre=c)
    return ids


def sphere(m, c, rx, ry, rz, seg=6, lats=(-45.0, 0.0, 45.0), tone=1.0, top=True, bottom=True, phase=None, cut=None,
           bottom_at=None):
    """a low-poly ellipsoid from latitude rows (degrees); cut(centre) drops a quad (a face window in hair)"""
    ph = math.pi / seg if phase is None else math.radians(phase)
    rows = []
    for a in lats:
        a = math.radians(a)
        row = []
        for k in range(seg):
            b = 2 * math.pi * k / seg + ph
            p = (c[0] + rx * math.cos(a) * math.sin(b), c[1] + ry * math.sin(a), c[2] + rz * math.cos(a) * math.cos(b))
            row.append(m.vert(p, tone))
        rows.append(row)
    for r in range(len(rows) - 1):
        A, B = rows[r], rows[r + 1]
        for k in range(seg):
            k2 = (k + 1) % seg
            q = (A[k], A[k2], B[k2], B[k])
            if cut is not None and cut(mul(sum_pts([m.v[i][0] for i in q]), 0.25)):
                continue
            m.quad(*q, centre=c)
    if top:
        tp = m.vert((c[0], c[1] + ry, c[2]), tone)
        for k in range(seg):
            m.tri(rows[-1][k], rows[-1][(k + 1) % seg], tp, centre=c)
    if bottom:
        bp = m.vert(bottom_at or (c[0], c[1] - ry, c[2]), tone)
        for k in range(seg):
            m.tri(rows[0][k], rows[0][(k + 1) % seg], bp, centre=c)
    return rows


def ray_z(mesh, x, y):
    """the front-most z of a mesh at (x, y) (a ray from +z): where a decal (eye, mouth) sits on it"""
    best = None
    for a, b, c in mesh.t:
        A, B, C = mesh.v[a][0], mesh.v[b][0], mesh.v[c][0]
        # barycentric in xy
        d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1])
        if abs(d) < 1e-9:
            continue
        l1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / d
        l2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / d
        l3 = 1 - l1 - l2
        if min(l1, l2, l3) < -1e-6:
            continue
        z = l1 * A[2] + l2 * B[2] + l3 * C[2]
        if best is None or z > best:
            best = z
    return best


# ------------------------------------------------------------------------------------------------- the body
#
# SM64 style (a hard rule): chunky, rounded and friendly like the game's own Toads and Bob-omb buddies -- a big round
# head with big eyes (white with a dark pupil) and a round nose, a barrel torso in three shapes, short round limbs,
# mitten hands and big rounded shoes; plain colours (the prim colour per part) over baked soft light. Built in design
# units, emitted K times larger (an adult ~168 tall at scale 1; Mario stands ~160).

K = 1.08
HIP_Y, HIP_X = 58.0, 8.4
THIGH, SHIN = 25.0, 24.0          # hip -> knee -> ankle
SHOULDER = (20.5, 101.0)
UPPER, FORE = 18.5, 15.5          # shoulder -> elbow -> wrist
HAND_R = 6.4
HEAD_C = (0.0, 133.0, 1.0)
HEAD_RX, HEAD_RY, HEAD_RZ = 21.0, 20.0, 19.5
HEAD_LATS = (-55.0, -15.0, 25.0, 62.0)   # (the eyes sit inside the -15..25 band, one flat facet each)
NECK_Y = 112.0                    # (a child's head scales about this height)
KID_HEAD = 1.12
SEAT = 42.0 / K                   # a bench's seat (props.js 0.42 m; units at 100 a metre)



TORSOS = ["regular", "round", "slim"]
# rings from the crotch to the neck: (y, half width, half depth, z offset: a belly comes forward)
TORSO_RINGS = {
    "regular": [(63.0, 19.4, 14.0, 0.3), (84.0, 20.6, 14.4, 0.4), (101.0, 18.4, 12.6, 0.0), (110.0, 9.0, 7.6, 0.0)],
    "round":   [(63.0, 21.2, 16.4, 1.6), (82.0, 22.6, 17.6, 2.2), (101.0, 19.0, 13.4, 0.4), (110.0, 9.2, 7.8, 0.0)],
    "slim":    [(63.0, 16.8, 11.9, 0.0), (86.0, 17.8, 12.0, 0.0), (101.0, 17.6, 11.8, 0.0), (110.0, 8.6, 7.2, 0.0)],
}
WAIST = 65.0


def oval(y, w, d, n=6, phase=90.0, dz=0.0):
    """a horizontal ring (a vertex at the front with the default phase)"""
    return [(w * math.cos(math.radians(phase + 360.0 * k / n)), y, dz + d * math.sin(math.radians(phase + 360.0 * k / n))) for k in range(n)]


def body_torso(shape="regular"):
    """waist to neck: a rounded barrel (the top's colour), closed under the chin; open at the waist (the hips go on)"""
    m = Mesh()
    R = TORSO_RINGS[shape]
    ids = tube(m, [oval(y, w, d, n=7, dz=dz) for y, w, d, dz in R])
    a = m.vert((0.0, 115.0, 0.0), 1.0)
    rr = ids[-1]
    for k in range(len(rr)):
        m.tri(rr[k], rr[(k + 1) % len(rr)], a, centre=(0.0, 84.0, 0.0))
    return m


def body_hips(shape="regular"):
    """the trousers' top: from just inside the shirt's hem down round between the legs (the legs' colour)"""
    m = Mesh()
    y, w, d, dz = TORSO_RINGS[shape][0]
    ids = tube(m, [oval(52.0, w * 0.74, d * 0.76, n=7, dz=dz * 0.3), oval(WAIST, w * 0.99, d * 0.99, n=7, dz=dz)], tones=[0.9, 1.0])
    a = m.vert((0.0, 46.0, 0.0), 0.85)
    for k in range(7):
        m.tri(ids[0][k], ids[0][(k + 1) % 7], a, centre=(0.0, 60.0, 0.0))
    return m


def body_skirt(hem_y=40.0, hem_w=24.0, hem_d=20.0, top_y=70.0, top_w=21.6, top_d=16.4):
    """a cone from the waist down: a skirt, a dress's lower half, a coat's tails (their own colour)"""
    m = Mesh()
    tube(m, [oval(hem_y, hem_w, hem_d, n=7), oval(top_y, top_w, top_d, n=7, dz=0.8)], tones=[0.86, 1.0])
    return m


def head_sphere(m, tone=1.0):
    c = HEAD_C
    return sphere(m, c, HEAD_RX, HEAD_RY, HEAD_RZ, seg=8, lats=HEAD_LATS, phase=0.0, tone=tone,
                  bottom_at=(c[0], c[1] - HEAD_RY * 0.97, c[2] + 3.0))


HEAD_ONLY = None


def head_only():
    global HEAD_ONLY
    if HEAD_ONLY is None:
        HEAD_ONLY = Mesh()
        head_sphere(HEAD_ONLY)
    return HEAD_ONLY


def on_head(x, y, lift):
    """a point on the head's front facets at (x, y), `lift` in front of them"""
    return (x, y, ray_z(head_only(), x, y) + lift)


def body_head():
    """the head (a chin a little forward), ears, a round nose and a small smile (skin; the smile dark by its tone)"""
    m = Mesh()
    c = HEAD_C
    head_sphere(m)
    # ears: small round knobs
    for sx in (-1, 1):
        sphere(m, (sx * (HEAD_RX - 0.6), c[1] + 0.5, c[2] - 2.0), 3.4, 5.4, 4.2, seg=4, lats=(0.0,), phase=45.0, tone=0.9)
    # the nose: a round knob below the eyes
    nz = ray_z(head_only(), 0.0, c[1] - 4.0)
    sphere(m, (0.0, c[1] - 4.0, nz + 1.2), 4.6, 4.0, 4.4, seg=5, lats=(-20.0, 30.0), phase=0.0, tone=1.04)
    # the smile: a thin dark strip that curves up at the corners
    xs = (-5.0, -2.4, 0.0, 2.4, 5.0)
    up = lambda x: 9.8 - 0.07 * x * x
    top = [m.vert(on_head(x, c[1] - up(x) + 0.7, 0.5), 0.3, (0, 0.1, 1)) for x in xs]
    bot = [m.vert(on_head(x, c[1] - up(x) - 0.8, 0.5), 0.3, (0, 0.1, 1)) for x in xs]
    for k in range(len(xs) - 1):
        m.quad(top[k], top[k + 1], bot[k + 1], bot[k], out=(0, 0, 1))
    return m


EYE_X, EYE_Y = 7.4, 136.0


def face():
    """the eyes (vertex coloured, drawn with a white prim): white ovals with a dark pupil looking a little inwards,
    each flat on one facet of the head, the pupil in front of the white"""
    m = CMesh()
    white, dark = (0.98, 0.98, 0.96), (0.08, 0.07, 0.09)
    for sx in (-1, 1):
        ex = sx * EYE_X

        def disc(cx, cy, rx, ry, n, col, lift, ph=0.0):
            ctr = m.vert(on_head(cx, cy, lift), col, (0, 0.1, 1))
            rim = []
            for k in range(n):
                a = math.radians(ph + 360.0 * k / n)
                rim.append(m.vert(on_head(cx + rx * math.cos(a), cy + ry * math.sin(a), lift), col, (0, 0.1, 1)))
            for k in range(n):
                m.tri(ctr, rim[k], rim[(k + 1) % n], out=(0, 0, 1))
        disc(ex, EYE_Y, 3.5, 4.9, 7, white, 1.0, 90.0)
        disc(ex - sx * 0.25, EYE_Y - 0.9, 2.1, 3.0, 6, dark, 1.9, 90.0)
    return m


def face_dead():
    """a dead person's eyes: a dark cross each (cartoon), flat on the head's facets"""
    m = CMesh()
    dark = (0.10, 0.06, 0.07)
    for sx in (-1, 1):
        ex = sx * EYE_X
        for d in (1, -1):
            # a bar from (-3.2, -3.6 d) to (3.2, 3.6 d), 1.3 thick
            a, b = (ex - 3.2, EYE_Y - 3.6 * d), (ex + 3.2, EYE_Y + 3.6 * d)
            ux, uy = b[0] - a[0], b[1] - a[1]
            l = math.hypot(ux, uy)
            nx, ny = -uy / l * 0.75, ux / l * 0.75
            lift = 1.2 if d > 0 else 1.6
            q = [m.vert(on_head(x, y, lift), dark, (0, 0.1, 1)) for x, y in
                 ((a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny))]
            m.quad(q[0], q[1], q[2], q[3], out=(0, 0, 1))
    return m


# hair: a shell over the head with a face window, plus the style's extra
def hair_cut(c, rz, fringe=7.0):
    return lambda q: q[2] - c[2] > 0.30 * rz and q[1] < c[1] + fringe


def hair_shell(m, scale=1.07, lats=(-30.0, 8.0, 30.0, 64.0), back=1.0, up=0.8, tone=1.0, fringe=7.0):
    c = (HEAD_C[0], HEAD_C[1] + up, HEAD_C[2] - back)
    rz = HEAD_RZ * scale
    sphere(m, c, HEAD_RX * scale, HEAD_RY * scale, rz, seg=8, lats=lats, phase=0.0, bottom=False, tone=tone,
           cut=hair_cut(c, rz, fringe))
    return c


HAIR_STYLES = ["short", "long", "hat", "bun", "ponytail", "curly", "buzz", "tyrol", "ghutra", "gele", "niqab"]


def ball(m, c, r, seg=5, tone=1.0, lats=(-25.0, 30.0)):
    sphere(m, c, r[0], r[1], r[2], seg=seg, lats=lats, phase=0.0, tone=tone)


def hair(style):
    m = Mesh(ao=None)
    c = HEAD_C
    if style == "short":
        hair_shell(m)
    elif style == "long":
        hair_shell(m, lats=(-34.0, 6.0, 30.0, 64.0), fringe=8.5)
        # a rounded fall down the back to the shoulders
        xs = (-15.0, -7.0, 0.0, 7.0, 15.0)
        top = [m.vert((x, c[1] - 2.0, c[2] - 17.0 + 0.05 * x * x * 0.2 - 3.0 * (1 - abs(x) / 15.0)), 0.95) for x in xs]
        bot = [m.vert((x * 1.08, 106.0, c[2] - 18.0 - 3.0 * (1 - abs(x) / 15.0)), 0.82) for x in xs]
        for k in range(4):
            m.quad(top[k], top[k + 1], bot[k + 1], bot[k], out=(0, 0, -1))
    elif style == "hat":
        # a cap: a dome over the top (down to the forehead), a round visor
        cc = (c[0], c[1] + 1.4, c[2] - 0.5)
        sc = 1.08
        sphere(m, cc, HEAD_RX * sc, HEAD_RY * sc, HEAD_RZ * sc, seg=8, lats=(24.0, 46.0, 72.0), phase=0.0, bottom=False)
        y0 = cc[1] + HEAD_RY * sc * math.sin(math.radians(24.0)) + 0.4
        zf = cc[2] + HEAD_RZ * sc * math.cos(math.radians(24.0))
        rim = []
        for k in range(5):
            a = math.radians(-60.0 + 30.0 * k)
            rim.append((13.0 * math.sin(a), y0 - 1.2, zf - 4.0 + 11.0 * math.cos(a)))
        root = [(-12.0, y0 + 0.6, zf - 5.0), (12.0, y0 + 0.6, zf - 5.0)]
        up_ = [m.vert(p, 0.92, (0, 1, 0.2)) for p in rim]
        r0, r1 = m.vert(root[0], 0.92, (0, 1, 0)), m.vert(root[1], 0.92, (0, 1, 0))
        dn = [m.vert(p, 0.6, (0, -1, 0)) for p in rim]
        q0, q1 = m.vert(root[0], 0.6, (0, -1, 0)), m.vert(root[1], 0.6, (0, -1, 0))
        fan_u = [r0] + up_ + [r1]
        fan_d = [q0] + dn + [q1]
        mid = m.vert((0.0, y0 + 0.4, zf - 4.5), 0.92, (0, 1, 0))
        mid2 = m.vert((0.0, y0 + 0.4, zf - 4.5), 0.6, (0, -1, 0))
        for k in range(len(fan_u) - 1):
            m.tri(mid, fan_u[k], fan_u[k + 1], out=(0, 1, 0))
            m.tri(mid2, fan_d[k], fan_d[k + 1], out=(0, -1, 0))
        # a little button on top
        ball(m, (cc[0], cc[1] + HEAD_RY * sc - 0.2, cc[2]), (2.2, 1.6, 2.2), seg=4, lats=(0.0,))
    elif style == "bun":
        hair_shell(m)
        ball(m, (0.0, c[1] + 15.0, c[2] - 10.0), (6.4, 5.8, 6.4), seg=6, lats=(-20.0, 30.0))
    elif style == "ponytail":
        hair_shell(m)
        a0 = (0.0, c[1] + 4.0, c[2] - 19.0)
        a1 = (0.0, c[1] - 24.0, c[2] - 24.0)
        r0 = ring(a0, (1, 0, 0), (0, 0.3, 1), 4.6, 4.2, n=5, phase=90)
        r1 = ring(add(mul(a0, 0.45), mul(a1, 0.55)), (1, 0, 0), (0, 0.3, 1), 4.0, 3.6, n=5, phase=90)
        ids = tube(m, [r0, r1], tones=[0.95, 0.88])
        tip = m.vert(a1, 0.8)
        for k in range(5):
            m.tri(ids[1][k], ids[1][(k + 1) % 5], tip, centre=add(mul(a0, 0.3), mul(a1, 0.7)))
    elif style == "curly":
        # a big round puff
        hair_shell(m, scale=1.16, lats=(-38.0, 2.0, 30.0, 64.0), back=2.4, up=2.2, fringe=8.0)
    elif style == "buzz":
        hair_shell(m, scale=1.03, lats=(-10.0, 30.0, 64.0), back=0.5, up=0.4, tone=0.95, fringe=9.5)
    else:
        headwear(style, m)
    return m


# ------------------------------------------------------------------------------------------------- regional dress
#
# What people wear in a place (Dec 9 2026: pedestrians that fit each country; e64_life.c GARB_*):
# a Japanese kimono with its obi, Alpine lederhosen (braces, a felt hat with a feather) and the dirndl (a full skirt
# and an apron), the Gulf's thobe with the ghutra and its black agal, the South Asian sari with the pallu over the
# shoulder (and the kurta: the coat), the West African head wrap (gele), the Scottish kilt with its sporran. All in
# the same chunky SM64 style: plain colours, one per part.

def torso_at(shape, y):
    """the torso's ring at height y (interpolated): half width, half depth, z offset"""
    R = TORSO_RINGS[shape]
    if y <= R[0][0]:
        return R[0][1:]
    for (y0, w0, d0, z0), (y1, w1, d1, z1) in zip(R, R[1:]):
        if y <= y1:
            t = (y - y0) / (y1 - y0)
            return (w0 + (w1 - w0) * t, d0 + (d1 - d0) * t, z0 + (z1 - z0) * t)
    return R[-1][1:]


def on_torso(shape, x, y, side=1, lift=1.0):
    """a point on the torso's surface at (x, y): the front (side 1) or the back (-1), `lift` out from it"""
    w, d, dz = torso_at(shape, y)
    x = max(-w * 0.97, min(w * 0.97, x))
    z = d * math.sqrt(max(0.0, 1.0 - (x / w) ** 2))
    return (x * (1.0 + lift / w), y, dz + side * (z + lift))


def strip(m, pts, width, tone=1.0, normal_of=None):
    """a flat band through the points (each (point, sideways unit)), `width` wide"""
    rows = []
    for (q, u) in pts:
        a = add(q, mul(u, -width / 2))
        b = add(q, mul(u, width / 2))
        n = normal_of(q) if normal_of else None
        rows.append((m.vert(a, tone, n), m.vert(b, tone, n), q))
    for (a0, b0, q0), (a1, b1, q1) in zip(rows, rows[1:]):
        out = normal_of(q0) if normal_of else None
        m.quad(a0, b0, b1, a1, out=out)


def body_robe():
    """an ankle-long robe from the waist (a kimono's, a thobe's, a sari's lower part): straight, a little wider down"""
    m = Mesh()
    tube(m, [oval(8.0, 24.0, 21.0, n=8), oval(46.0, 23.2, 19.4, n=8), oval(70.0, 21.8, 16.8, n=8, dz=0.8)],
         tones=[0.8, 0.92, 1.0])
    return m


def body_bell():
    """the dirndl's full skirt: gathered at the waist, a bell to mid-calf"""
    m = Mesh()
    tube(m, [oval(24.0, 31.0, 27.0, n=9), oval(44.0, 29.0, 24.0, n=9), oval(60.0, 24.4, 19.4, n=9),
             oval(70.0, 21.8, 16.8, n=9, dz=0.8)], tones=[0.82, 0.92, 0.98, 1.0])
    return m


def obi(shape):
    """the kimono's broad sash round the waist and its knot at the back"""
    m = Mesh(ao=None)
    rings = []
    for y in (68.0, 75.0, 82.0):
        w, d, dz = torso_at(shape, y)
        rings.append(oval(y, w + 1.6, d + 1.6, n=8, dz=dz))
    tube(m, rings, tones=[0.9, 1.0, 0.95])
    w, d, dz = torso_at(shape, 75.0)
    zb = dz - d - 1.0
    rbox(m, (-11.0, 69.0, zb - 6.0), (11.0, 83.0, zb + 0.5), tone=0.92, bevel=2.6)
    return m


def braces(shape):
    """lederhosen braces: two straps from the waist over the shoulders and down the back, the bar across the chest"""
    m = Mesh(ao=None)
    nrm = lambda q: norm((q[0] * 0.3, 0.0, q[2] - torso_at(shape, q[1])[2]))
    for sx in (1, -1):
        for side in (1, -1):
            pts = []
            for y in (66.0, 78.0, 90.0, 100.0, 106.0):
                x = sx * (8.0 + (y - 66.0) * 0.06)
                pts.append((on_torso(shape, x, y, side, 0.9), (1, 0, 0)))
            strip(m, pts, 4.4, tone=0.95, normal_of=nrm)
    # the bar across the chest (with its slight sag)
    pts = [(on_torso(shape, x, 91.0 - 0.6 * (1 - abs(x) / 9.0), 1, 1.4), (0, 1, 0)) for x in (-9.0, -4.5, 0.0, 4.5, 9.0)]
    strip(m, pts, 3.6, tone=1.05, normal_of=nrm)
    return m


def apron():
    """the dirndl's apron: a panel over the front of the full skirt, from the waist to just above its hem"""
    m = Mesh(ao=None)
    rings = [(28.0, 31.0, 27.0), (44.0, 29.0, 24.0), (60.0, 24.4, 19.4), (69.0, 22.0, 17.0)]
    cols = (-13.0, -6.5, 0.0, 6.5, 13.0)
    grid = []
    for y, w, d in rings:
        row = []
        for x in cols:
            xx = x * w / 26.0
            z = d * math.sqrt(max(0.0, 1.0 - (xx / w) ** 2)) + 1.2
            row.append(m.vert((xx, y, z), 1.0 if y > 30 else 0.9, (xx / w * 0.5, 0.15, 1.0)))
        grid.append(row)
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(len(cols) - 1):
            m.quad(r0[k], r0[k + 1], r1[k + 1], r1[k], out=(0, 0, 1))
    # the waist band and its bow at the front
    # (rings like the full skirt's own: 9 round, a little outside it, so the band shows clean all round)
    tube(m, [oval(63.5, 24.4, 19.4, n=9, dz=0.3), oval(70.5, 23.0, 18.0, n=9, dz=0.8)], tone=0.95)
    ball(m, (-7.0, 66.0, 19.5), (3.4, 2.6, 2.0), seg=4, lats=(0.0,))
    return m


def pallu(shape):
    """the sari's loose end: from the right hip across the chest, over the left shoulder, hanging down the back"""
    m = Mesh(ao=None)
    nrm = lambda q: norm((q[0] * 0.3, 0.2, q[2] - torso_at(shape, q[1])[2]))
    front = []
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        x, y = -17.0 + 28.0 * t, 68.0 + 38.0 * t
        front.append((on_torso(shape, x, y, 1, 1.4), norm((1.0, -0.74, 0.0))))
    strip(m, front, 13.0, tone=1.0, normal_of=nrm)
    back = []
    for y in (106.0, 96.0, 84.0, 72.0, 58.0):
        back.append((on_torso(shape, 11.0 + (106.0 - y) * 0.06, y, -1, 1.4 + (106.0 - y) * 0.05), (1, 0, 0)))
    strip(m, back, 14.0, tone=0.92, normal_of=nrm)
    # over the shoulder (front top to back top)
    a = on_torso(shape, 11.0, 106.0, 1, 1.4)
    b = on_torso(shape, 11.0, 106.0, -1, 1.4)
    top = (12.0, 109.5, 0.0)
    ids = [m.vert(add(q, (dx, 0, 0)), 1.0, (0, 1, 0)) for q in (a, top, b) for dx in (-6.5, 6.5)]
    for k in range(2):
        m.quad(ids[2 * k], ids[2 * k + 1], ids[2 * k + 3], ids[2 * k + 2], out=(0, 1, 0))
    return m


def sporran():
    """the kilt's pouch at the front, on a chain belt"""
    m = Mesh(ao=None)
    rbox(m, (-6.0, 44.0, 19.0), (6.0, 60.0, 23.0), tone=0.95, bevel=2.4)
    ball(m, (0.0, 57.0, 23.2), (5.4, 2.4, 1.6), seg=4, lats=(0.0,), tone=0.8)
    return m


def agal():
    """the black cord ring holding the ghutra on the head: two thin rings, one over the other"""
    m = Mesh(ao=None)
    c = HEAD_C
    for y, rx, rz in ((c[1] + 14.5, 19.6, 18.4),):
        cs, ids = [], []
        for j in range(10):
            a = 2 * math.pi * j / 10
            q = (rx * math.sin(a), y, c[2] - 1.0 + rz * math.cos(a))
            out = (math.sin(a), 0.0, math.cos(a))
            cs.append(q)
            ids.append([m.vert(add(q, d), 1.0) for d in (mul(out, 2.0), (0, 2.6, 0), mul(out, -0.6), (0, -2.6, 0))])
        for j in range(10):
            j2 = (j + 1) % 10
            ctr = mul(add(cs[j], cs[j2]), 0.5)
            for i in range(4):
                m.quad(ids[j][i], ids[j][(i + 1) % 4], ids[j2][(i + 1) % 4], ids[j2][i], centre=ctr)
    return m


def headwear(style, m):
    """the hair styles that are regional headwear (drawn in the hair's colour slot: the hat's or the cloth's colour)"""
    c = HEAD_C
    if style == "tyrol":
        # an Alpine felt hat: a tapered crown with a dent on top, a brim turned up a little at the back, a cord band
        # and a feather tucked in on the left (+x)
        yb = c[1] + 11.0
        crown = [oval(yb, 19.6, 18.6, n=10, dz=c[2] - 1.0), oval(yb + 4.0, 19.0, 18.0, n=10, dz=c[2] - 1.0),
                 oval(yb + 15.0, 15.4, 14.6, n=10, dz=c[2] - 1.6), oval(yb + 18.0, 13.0, 12.0, n=10, dz=c[2] - 1.6)]
        ids = tube(m, crown, tones=[0.62, 0.62, 1.0, 1.0])
        dent = m.vert((0.0, yb + 15.5, c[2] - 1.6), 0.9)
        for k in range(10):
            m.tri(ids[-1][k], ids[-1][(k + 1) % 10], dent, out=(0, 1, 0))
        brim_in = oval(yb + 0.4, 19.8, 18.8, n=10, dz=c[2] - 1.0)
        brim_out = [(q[0] * 1.36, yb + 0.4 + (3.4 if q[2] - c[2] < -6 else 0.6), c[2] - 1.0 + (q[2] - c[2] + 1.0) * 1.38) for q in brim_in]
        top_i = [m.vert(q, 0.95, (0, 1, 0)) for q in brim_in]
        top_o = [m.vert(q, 0.95, (0, 1, 0)) for q in brim_out]
        bot_i = [m.vert(q, 0.6, (0, -1, 0)) for q in brim_in]
        bot_o = [m.vert(q, 0.6, (0, -1, 0)) for q in brim_out]
        for k in range(10):
            j = (k + 1) % 10
            m.quad(top_i[k], top_i[j], top_o[j], top_o[k], out=(0, 1, 0))
            m.quad(bot_i[k], bot_i[j], bot_o[j], bot_o[k], out=(0, -1, 0))
        # the feather: two thin blades rising backwards from the band on the left
        for dz_, tone in ((0.0, 0.45), (1.6, 0.7)):
            r0 = (19.6, yb + 4.0, c[2] - 4.0 + dz_)
            ids_ = [m.vert(r0, tone, (1, 0, 0)), m.vert(add(r0, (0.6, 1.2, -2.6)), tone, (1, 0, 0)),
                    m.vert(add(r0, (1.4, 17.0, -9.0)), tone, (1, 0, 0))]
            m.tri(*ids_, out=(1, 0, 0))
            ids_ = [m.vert(m.v[i][0], tone * 0.8, (-1, 0, 0)) for i in ids_]
            m.tri(*ids_, out=(-1, 0, 0))
    elif style == "ghutra":
        # the head cloth: a cap over the head down to the brow, falling to the shoulders at the sides and the back,
        # open at the face
        sc = 1.12
        cc = (c[0], c[1] + 1.0, c[2] - 1.0)
        sphere(m, cc, HEAD_RX * sc, HEAD_RY * sc, HEAD_RZ * sc, seg=10, lats=(22.0, 48.0, 74.0), phase=0.0, bottom=False)
        y0 = cc[1] + HEAD_RY * sc * math.sin(math.radians(22.0))
        r0x, r0z = HEAD_RX * sc * math.cos(math.radians(22.0)), HEAD_RZ * sc * math.cos(math.radians(22.0))
        rows = [(y0 + 0.5, r0x, r0z, 50.0), (c[1] - 6.0, 24.0, 22.0, 56.0), (c[1] - 20.0, 25.5, 21.0, 60.0),
                (105.0, 26.0, 19.5, 66.0)]
        grid = []
        for y, rx, rz, gap in rows:
            row = []
            for j in range(9):
                a = math.radians(gap + (360.0 - 2 * gap) * j / 8)
                row.append(m.vert((rx * math.sin(a), y, cc[2] + rz * math.cos(a)), 1.0 if y > 110 else 0.88))
            grid.append(row)
        for r0, r1 in zip(grid, grid[1:]):
            for j in range(8):
                m.quad(r0[j], r0[j + 1], r1[j + 1], r1[j], centre=(0.0, (m.v[r0[j]][0][1] + m.v[r1[j]][0][1]) / 2, cc[2]))
    elif style == "niqab":
        niqab(m)
    elif style == "gele":
        # the West African head wrap: a snug wrap over the head and a big stiff fan of cloth rising above it
        sc = 1.1
        cc = (c[0], c[1] + 1.0, c[2] - 1.5)
        sphere(m, cc, HEAD_RX * sc, HEAD_RY * sc, HEAD_RZ * sc, seg=8, lats=(-24.0, 14.0, 48.0), phase=0.0,
               bottom=False, cut=lambda q: q[2] - cc[2] > 0.3 * HEAD_RZ * sc and q[1] < cc[1] + 10.0)
        for k, (dx, rot) in enumerate(((-9.0, -18.0), (9.0, 18.0), (0.0, 0.0))):
            ctr = (dx, c[1] + 20.0 + (4.0 if k == 2 else 0.0), c[2] - 3.0)
            sphere(m, ctr, 16.0 if k < 2 else 12.0, 10.0 if k < 2 else 13.0, 13.0 if k < 2 else 11.0, seg=7,
                   lats=(-38.0, 0.0, 38.0), phase=22.5, tone=0.95 if k < 2 else 1.0)
    return m



# ------------------------------------------------------------------------------------------------- agents
#
# FBI and Secret Service agents (e64_life.c GARB_FBI / GARB_SECRET; life.md "FBI and Secret Service"): the FBI's navy
# windbreaker to the hips with big block letters "FBI" across the back and small ones on the left chest; the Secret
# Service's black suit with the white shirt's V at the neck and a dark tie; dark sunglasses (both) and an earpiece
# coil (the Secret Service); a black baton in the striking right arm (a wind-up over the shoulder, the strike).

# block letters in a 5 tall grid (u right, v up; rects (u0, v0, u1, v1)), each letter's width
LETTERS = {
    "F": (3.6, [(0.0, 0.0, 1.25, 5.0), (1.25, 3.8, 3.6, 5.0), (1.25, 2.0, 3.1, 3.1)]),
    "B": (3.8, [(0.0, 0.0, 1.25, 5.0), (1.25, 3.8, 2.9, 5.0), (1.25, 1.95, 2.9, 3.05), (1.25, 0.0, 2.9, 1.2),
                (2.55, 3.05, 3.6, 4.45), (2.55, 0.5, 3.8, 2.4), (2.9, 2.4, 3.3, 2.75)]),
    "I": (1.25, [(0.0, 0.0, 1.25, 5.0)]),
}


def letters_rects(text, gap=0.8):
    """the text's rects in grid units, u from 0 (the left as read) and the total width"""
    out, u = [], 0.0
    for ch in text:
        w, rs = LETTERS[ch]
        out += [(u + a, b, u + c, d) for a, b, c, d in rs]
        u += w + gap
    return out, u - gap


def lettering(m, shape, text, side, cx, y0, cell, lift, tone):
    """block letters lifted off the torso's front (side 1) or back (-1), centred on cx (x as seen from that side),
    their foot at y0, `cell` design units a grid unit; read the right way round from that side (from the back the
    reader's left is +x: the wearer's left)"""
    rects, width = letters_rects(text)
    nrm = lambda q: norm((q[0] * 0.25, 0.1, side * 1.0))
    for u0, v0, u1, v1 in rects:
        cols = max(1, int(math.ceil((u1 - u0) * cell / 5.0)))
        us = [u0 + (u1 - u0) * k / cols for k in range(cols + 1)]
        top, bot = [], []
        for u in us:
            xs = (u - width / 2) * cell   # (as read, left to right)
            x = cx + (xs if side > 0 else -xs)
            for yy, row in ((y0 + v1 * cell, top), (y0 + v0 * cell, bot)):
                q = on_torso(shape, x, yy, side, lift)
                row.append(m.vert(q, tone, nrm(q)))
        for k in range(cols):
            m.quad(top[k], top[k + 1], bot[k + 1], bot[k], out=(0, 0, side))


def fbi_letters(shape):
    """FBI in big yellow letters across the back of the windbreaker and small on the left chest"""
    m = Mesh(ao=None)
    lettering(m, shape, "FBI", -1, 0.0, 84.5, 2.55, 0.9, 1.4)
    lettering(m, shape, "FBI", 1, 9.0, 91.5, 1.05, 0.9, 1.1)
    return m


def jacket(shape):
    """a short jacket's skirt: from the chest down over the trousers' top to the hips (the windbreaker, the suit)"""
    m = Mesh()
    w, d, dz = torso_at(shape, 72.0)
    tube(m, [oval(53.0, w + 2.4, d + 2.2, n=7, dz=dz), oval(63.0, w + 1.6, d + 1.5, n=7, dz=dz),
             oval(72.0, w + 0.6, d + 0.6, n=7, dz=dz)], tones=[0.82, 0.92, 1.0])
    return m


def shirt_v(shape):
    """the suit's white shirt showing in a V at the neck"""
    m = Mesh(ao=None)
    nrm = lambda q: norm((q[0] * 0.25, 0.3, 1.0))
    rows = [(108.5, 8.0), (103.0, 6.4), (96.0, 4.0), (88.0, 0.5)]
    grid = []
    for y, hw in rows:
        grid.append([m.vert(q, 1.05, nrm(q)) for q in (on_torso(shape, x, y, 1, 0.7) for x in (-hw, 0.0, hw))])
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(2):
            m.quad(r0[k], r0[k + 1], r1[k + 1], r1[k], out=(0, 0, 1))
    return m


def tie(shape):
    """the dark tie: a knot under the chin and the blade down to a point, in front of the shirt"""
    m = Mesh(ao=None)
    nrm = lambda q: norm((q[0] * 0.25, 0.3, 1.0))
    rows = [(108.0, 2.2), (104.5, 2.6), (103.2, 1.3), (96.0, 2.0), (89.5, 2.6), (87.6, 0.2)]
    grid = []
    for y, hw in rows:
        grid.append([m.vert(on_torso(shape, x, y, 1, 1.5), 1.0, nrm((x, y, 10.0))) for x in (-hw, hw)])
    for r0, r1 in zip(grid, grid[1:]):
        m.quad(r0[0], r0[1], r1[1], r1[0], out=(0, 0, 1))
    return m


def shades():
    """dark sunglasses over the eyes (vertex coloured: drawn with a white prim instead of the eyes): two wide lenses
    with a glint at the top, the bridge, the frame's arms back to the ears"""
    m = CMesh()
    dark, glint = (0.07, 0.07, 0.09), (0.42, 0.46, 0.54)
    y = EYE_Y + 0.6
    for sx in (-1, 1):
        cx = sx * 7.6
        pts = [(cx - 4.9, y + 3.2), (cx + 4.9, y + 3.2), (cx + 5.1, y + 0.4), (cx + 3.4, y - 3.4), (cx - 3.4, y - 3.4),
               (cx - 5.1, y + 0.4)]
        ctr = m.vert(on_head(cx, y, 2.6), dark, (0, 0.1, 1))
        rim = [m.vert(on_head(px, py, 2.6), glint if py > y + 3 and px * sx < cx * sx else dark, (0, 0.1, 1))
               for px, py in pts]
        for k in range(6):
            m.tri(ctr, rim[k], rim[(k + 1) % 6], out=(0, 0, 1))
    # the bridge
    q = [m.vert(on_head(x, yy, 2.4), dark, (0, 0.1, 1)) for x, yy in ((-2.8, y + 3.0), (2.8, y + 3.0), (2.8, y + 1.6), (-2.8, y + 1.6))]
    m.quad(*q, out=(0, 0, 1))
    # the arms: from the lenses' outer corners back over the head's sides to the ears
    for sx in (-1, 1):
        a = on_head(sx * 12.4, y + 2.4, 2.0)
        pts = [a, (sx * (HEAD_RX * 0.93 + 1.4), y + 2.4, HEAD_C[2] + 6.0), (sx * (HEAD_RX + 0.9), y + 1.4, HEAD_C[2] - 2.5)]
        ids = [(m.vert(p, dark, (sx, 0, 0)), m.vert(add(p, (0, 1.2, 0)), dark, (sx, 0, 0))) for p in pts]
        for (a0, b0), (a1, b1) in zip(ids, ids[1:]):
            m.quad(a0, b0, b1, a1, out=(sx, 0, 0))
    return m


def earpiece():
    """the Secret Service's earpiece: a bud in the right ear (-x) and a thin clear coil down to the collar
    (vertex coloured: drawn with a white prim)"""
    m = CMesh()
    clear = (0.80, 0.84, 0.88)
    ear = (-(HEAD_RX + 1.6), HEAD_C[1] + 0.5, HEAD_C[2] - 2.0)
    collar = (-9.5, 107.5, -6.0)
    sphere(m, ear, 1.6, 1.6, 1.6, seg=4, lats=(0.0,), phase=45.0, tone=(0.92, 0.94, 0.96))
    n, turns, r = 7, 2.5, 1.3
    axis = sub(collar, ear)
    u = norm(cross(axis, (0, 0, 1)))
    v = norm(cross(axis, u))
    rings = []
    for k in range(n + 1):
        t = k / n
        a = 2 * math.pi * turns * t
        c = add(add(ear, mul(axis, t)), add(mul(u, r * math.cos(a) * min(1.0, t * 3)), mul(v, r * math.sin(a) * min(1.0, t * 3))))
        rings.append(ring(c, u, v, 0.55, 0.55, n=3, phase=90.0 + 120.0 * k))
    tube(m, rings, tone=clear)
    return m


# the striking right arm (side -1; e64_life.c fightArm): the wind-up raised up and back over the shoulder (the baton
# behind the head pointing up and back), the strike swung forward and down (the baton pointing forward and down)
ARM_WIND = (204.0, -16.0, 42.0)
ARM_STRIKE = (52.0, -30.0, 8.0)
BATON_WIND = 196.0     # (the baton's pitch like an arm's: 0 hanging down, 90 forward, 180 up)
BATON_STRIKE = 40.0
BATON_LEN = 45.0 / K   # (45 cm)


def baton(arm, pitch):
    """a black baton in the right hand (a 4 sided rod with a knob at the grip's end)"""
    m = Mesh(ao=None)
    s, e, w, t = arm_points(-1, *arm)
    dvec = rot_z(rot_x((0.0, -1.0, 0.0), pitch), -arm[1])
    a = add(t, mul(dvec, -5.0))
    b = add(t, mul(dvec, BATON_LEN - 5.0))
    u = norm(cross(dvec, (1.0, 0.0, 0.0)))
    if abs(dot(dvec, (1.0, 0.0, 0.0))) > 0.9:
        u = norm(cross(dvec, (0.0, 0.0, 1.0)))
    v = norm(cross(dvec, u))
    tube(m, [ring(a, u, v, 2.3, 2.3), ring(add(a, mul(dvec, 1.6)), u, v, 1.9, 1.9), ring(b, u, v, 1.9, 1.9)],
         cap_start=True, cap_end=True)
    return m


# ------------------------------------------------------------------------------------------------- the immune looks
#
# (Dec 9 2026: two looks that are never hurt, e64_life.c immune_looks): in Jerusalem and New York men in a
# long black coat and suit over a white shirt, a full beard and side locks (payot) in the hair's colour, and a black
# wide-brimmed hat (or, 1 in 4, a black kippa on the back of the head); in the Gulf women in a black abaya with the
# niqab (the face veil, an open slit for the eyes). The same bodies and proportions as everyone else.

def homburg():
    """a black wide-brimmed hat: a tall round crown pinched in at the top, a band, a broad flat brim"""
    m = Mesh(ao=None)
    c = HEAD_C
    yb, n, dz = c[1] + 10.5, 12, c[2] - 1.0
    crown = [oval(yb, 20.4, 19.4, n=n, dz=dz), oval(yb + 4.5, 20.2, 19.2, n=n, dz=dz),
             oval(yb + 17.0, 18.6, 17.2, n=n, dz=dz), oval(yb + 21.0, 16.4, 14.6, n=n, dz=dz)]
    ids = tube(m, crown, tones=[0.55, 0.62, 0.95, 1.0])
    # the top: a long dent from front to back (the pinch)
    top = m.vert((0.0, yb + 19.0, dz), 0.9)
    for k in range(n):
        m.tri(ids[-1][k], ids[-1][(k + 1) % n], top, out=(0, 1, 0))
    # the brim: flat, a little curled up at the sides
    brim_in = oval(yb + 0.3, 20.6, 19.6, n=n, dz=dz)
    brim_out = []
    for q in brim_in:
        sx = abs(q[0]) / 20.6
        brim_out.append((q[0] * 1.52, yb + 0.3 + 2.2 * sx * sx, dz + (q[2] - dz) * 1.56))
    top_i = [m.vert(q, 0.9, (0, 1, 0)) for q in brim_in]
    top_o = [m.vert(q, 0.9, (0, 1, 0)) for q in brim_out]
    bot_i = [m.vert(q, 0.5, (0, -1, 0)) for q in brim_in]
    bot_o = [m.vert(q, 0.5, (0, -1, 0)) for q in brim_out]
    for k in range(n):
        j = (k + 1) % n
        m.quad(top_i[k], top_i[j], top_o[j], top_o[k], out=(0, 1, 0))
        m.quad(bot_i[k], bot_i[j], bot_o[j], bot_o[k], out=(0, -1, 0))
    return m


def kippa():
    """a black kippa: a small round cap on the crown, towards the back of the head (over the hair)"""
    m = Mesh(ao=None)
    c = (HEAD_C[0], HEAD_C[1] + 0.8, HEAD_C[2] - 1.0)
    rx, ry, rz = HEAD_RX * 1.09, HEAD_RY * 1.09, HEAD_RZ * 1.09
    tilt = math.radians(30.0)      # (from straight up towards the back)
    ax = (0.0, math.cos(tilt), -math.sin(tilt))
    u = (1.0, 0.0, 0.0)
    v = cross(ax, u)

    def at(th, ph):
        d = add(mul(ax, math.cos(th)), add(mul(u, math.sin(th) * math.cos(ph)), mul(v, math.sin(th) * math.sin(ph))))
        d = norm(d)
        return (c[0] + d[0] * rx, c[1] + d[1] * ry, c[2] + d[2] * rz)
    n = 10
    tip = m.vert(at(0.0, 0.0), 1.0)
    rows = [[m.vert(at(math.radians(th), 2 * math.pi * k / n), tone) for k in range(n)] for th, tone in ((16.0, 0.97), (31.0, 0.9))]
    for k in range(n):
        m.tri(tip, rows[0][k], rows[0][(k + 1) % n], centre=c)
        m.quad(rows[0][k], rows[0][(k + 1) % n], rows[1][(k + 1) % n], rows[1][k], centre=c)
    return m


def beard():
    """a full beard (cheeks, jaw, chin, a moustache under the nose, down to the upper chest) and the side locks: a
    curled lock hanging in front of each ear"""
    m = Mesh(ao=None)
    c = HEAD_C
    phis = [-82.0, -62.0, -42.0, -24.0, -8.0, 8.0, 24.0, 42.0, 62.0, 82.0]

    def ytop(ph):
        a = abs(ph)
        return c[1] - 6.2 if a <= 24.0 else c[1] - 6.2 + min(1.0, (a - 24.0) / 38.0) * 8.8

    def ybot(ph):
        f = math.cos(math.radians(ph)) ** 2
        return c[1] - 15.0 - 15.5 * f

    grid = []
    for t in (0.0, 0.3, 0.62, 1.0):
        row = []
        for ph in phis:
            y = ytop(ph) + (ybot(ph) - ytop(ph)) * t
            h = (y - c[1]) / HEAD_RY
            s = math.sqrt(max(0.18, 1.0 - h * h))
            a = math.radians(ph)
            bulge = 1.08 + 0.05 * t
            x = math.sin(a) * HEAD_RX * s * bulge
            z = c[2] + math.cos(a) * (HEAD_RZ * s * bulge + 2.4 * t * math.cos(a))
            row.append(m.vert((x, y, z), 1.0 - 0.14 * t))
        grid.append(row)
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(len(phis) - 1):
            m.quad(r0[k], r0[k + 1], r1[k + 1], r1[k], centre=(0.0, c[1] - 8.0, c[2] - 4.0))
    # the side locks: a curl (a thin twisted tube) from the temple down past the jaw, in front of each ear
    for sx in (-1, 1):
        rings = []
        steps = 9
        for i in range(steps + 1):
            t = i / steps
            a = t * 2.6 * 2 * math.pi
            ctr = (sx * (HEAD_RX + 1.2 + 1.1 * math.cos(a) + 1.2 * t), c[1] + 3.0 - 21.0 * t, c[2] + 3.0 + 1.1 * math.sin(a))
            r = 2.1 - 0.6 * t
            rings.append(ring(ctr, (1, 0, 0), (0, 0, 1), r, r, n=4))
        tube(m, rings, tones=[1.0 - 0.15 * (i / steps) for i in range(steps + 1)], cap_end=True)
    return m


def niqab(m):
    """the face veil with its head cover (drawn in the hair's colour, black): a hood over the head and down over the
    shoulders, the veil over the nose, mouth and chin to the chest, open only in a slit for the eyes"""
    c = HEAD_C
    sc = 1.13
    cc = (c[0], c[1] + 1.0, c[2] - 1.0)
    slit_top, slit_bot = EYE_Y + 6.0, EYE_Y - 5.6
    lat0 = math.degrees(math.asin((slit_top - cc[1]) / (HEAD_RY * sc)))
    sphere(m, cc, HEAD_RX * sc, HEAD_RY * sc, HEAD_RZ * sc, seg=10, lats=(lat0, 40.0, 66.0), phase=0.0, bottom=False)
    r0x, r0z = HEAD_RX * sc * math.cos(math.radians(lat0)), HEAD_RZ * sc * math.cos(math.radians(lat0))
    gap = 42.0
    # the hood: rows round the head (open at the front: the slit, the veil below it), down over the shoulders
    rows = [(slit_top, r0x, r0z), (slit_bot, 24.2, 22.6), (118.0, 25.6, 22.0), (104.0, 27.4, 20.6), (90.0, 27.8, 19.6)]
    grid = []
    for y, rx, rz in rows:
        row = []
        for j in range(9):
            a = math.radians(gap + (360.0 - 2 * gap) * j / 8)
            row.append(m.vert((rx * math.sin(a), y, cc[2] + rz * math.cos(a)), 1.0 if y > 110 else 0.86))
        grid.append(row)
    for r0, r1 in zip(grid, grid[1:]):
        for j in range(8):
            m.quad(r0[j], r0[j + 1], r1[j + 1], r1[j], centre=(0.0, (m.v[r0[j]][0][1] + m.v[r1[j]][0][1]) / 2, cc[2]))
    # the veil: the front between the hood's edges, from under the eyes, bulging over the nose and the chin
    cg = math.cos(math.radians(gap))
    vg = []
    for (y, rx, rz), bulge in zip(rows[1:], (6.2, 6.0, 3.6, 2.2)):
        row = []
        for j in range(5):
            a = math.radians(-gap + 2 * gap * j / 4)
            f = (math.cos(a) - cg) / (1.0 - cg)
            row.append(m.vert((rx * math.sin(a), y, cc[2] + rz * math.cos(a) + bulge * f), 1.0 if y > 110 else 0.9))
        vg.append(row)
    for r0, r1 in zip(vg, vg[1:]):
        for j in range(4):
            m.quad(r0[j], r0[j + 1], r1[j + 1], r1[j], out=(0, 0, 1))
    return m


# ------------------------------------------------------------------------------------------------- the limbs

def limb_rings(joints, radii, side_axis=(1, 0, 0), n=6):
    """rings at each joint, perpendicular to the bisector of the segments meeting there"""
    out = []
    for k, j in enumerate(joints):
        if k == 0:
            d = norm(sub(joints[1], joints[0]))
        elif k == len(joints) - 1:
            d = norm(sub(joints[-1], joints[-2]))
        else:
            d = norm(add(norm(sub(j, joints[k - 1])), norm(sub(joints[k + 1], j))))
        u = norm(cross(d, side_axis))
        if abs(dot(d, side_axis)) > 0.95:
            u = norm(cross(d, (0, 0, 1)))
        v = norm(cross(u, d))
        out.append(ring(j, v, u, radii[k][0], radii[k][1], n=n, phase=90.0))
    return out


def leg_points(side, hip, knee):
    h = (side * HIP_X, HIP_Y, 0.0)
    kp = add(h, rot_x((0, -THIGH, 0), hip))
    ap = add(kp, rot_x((0, -SHIN, 0), hip - knee))
    return h, kp, ap


def leg(T, S, F, side, hip, knee, toe=0.0):
    """hip: pitch of the thigh (forward +), knee: bend (backward +), toe: the foot's extra pitch; into thighs T, shins
    S, shoes F"""
    h, kp, ap = leg_points(side, hip, knee)
    h2 = add(h, (0.0, 6.0, 0.0))   # (the thigh starts inside the torso)
    r = limb_rings([h2, kp], [(8.2, 8.4), (7.0, 7.2)], n=5)
    tube(T, r, tones=[0.92, 0.96])
    kp2 = add(kp, mul(norm(sub(kp, ap)), 3.0))   # (the shin starts inside the thigh: no crack at the knee)
    r2 = limb_rings([kp2, ap], [(6.8, 7.0), (5.8, 6.0)], n=5)
    tube(S, r2, tones=[0.95, 0.9])
    fp = hip - knee + toe
    # a big rounded shoe round the ankle, the toe forward, the sole flat
    c = (0.0, -3.4, 4.6)

    def foot(p):
        return add(ap, rot_x(p, fp))
    rows = []
    for lat, (rr, yy) in ((-1, (1.0, -5.6)), (0, (0.92, -0.4))):
        row = []
        for k in range(6):
            a = math.radians(90.0 + 60.0 * k)
            x, z = 6.6 * math.cos(a), 13.0 * math.sin(a)
            # (rounder and higher at the toe, narrower at the heel)
            if z < 0:
                x *= 0.86
            row.append(F.vert(foot((x * rr, yy + (0.8 if z > 0 and lat == 0 else 0.0), c[2] + z * rr)), 1.0))
        rows.append(row)
    cc = foot((0.0, -2.4, c[2]))
    for r_i in range(1):
        A, B = rows[r_i], rows[r_i + 1]
        for k in range(6):
            F.quad(A[k], A[(k + 1) % 6], B[(k + 1) % 6], B[k], centre=cc)
    top = F.vert(foot((0.0, 4.2, c[2] - 2.0)), 1.0)
    bot = F.vert(foot((0.0, -5.6, c[2])), 0.7)
    for k in range(6):
        F.tri(rows[1][k], rows[1][(k + 1) % 6], top, centre=cc)
        F.tri(rows[0][k], rows[0][(k + 1) % 6], bot, centre=cc)


def arm_points(side, sh, ab, el):
    """sh: shoulder pitch (forward +), ab: spread away from the body (+), el: elbow bend (forward +)"""
    s = (side * SHOULDER[0], SHOULDER[1], 0.0)

    def pose(v, extra):
        v = rot_x(v, sh + extra)
        return rot_z(v, side * ab)
    e = add(s, pose((0, -UPPER, 0), 0))
    w = add(e, pose((0, -FORE, 0), el))
    t = add(w, pose((0, -HAND_R * 0.8, 0), el))
    return s, e, w, t


def sleeve(m, side, sh, ab, el):
    s, e, w, t = arm_points(side, sh, ab, el)
    s2 = add(s, mul(norm(sub(s, e)), 3.0))
    rings = limb_rings([s2, e], [(6.6, 6.8), (5.8, 6.0)], n=5)
    tube(m, rings, tones=[1.0, 0.94], cap_start=True)


def forearm(m, side, sh, ab, el):
    s, e, w, t = arm_points(side, sh, ab, el)
    e = add(e, mul(norm(sub(s, e)), 3.2))   # (starts inside the sleeve: no crack at the elbow)
    rings = limb_rings([e, w], [(5.3, 5.5), (4.6, 4.8)], n=5)
    tube(m, rings, tones=[0.94, 0.98])


def hand(m, side, sh, ab, el):
    """a mitten: a round ball at the wrist (skin)"""
    s, e, w, t = arm_points(side, sh, ab, el)
    ball(m, t, (HAND_R * 0.86, HAND_R, HAND_R * 0.94), seg=5, lats=(-28.0, 28.0))


# poses: (legs: (hipL, kneeL, hipR, kneeR), arms: (shL, abL, elL, shR, abR, elR)); L = +x = side +1
WALK_FRAMES = 12
ARM_AB = 13.0


def walk_pose(ph):
    """a bouncy step cycle (ph 0..1; the left leg passes under the body at 0 going forward): the swinging leg lifts
    its knee, the stance leg stays nearly straight, the arms swing well against the legs with the elbows bent"""
    a = 2 * math.pi * ph
    hl = 27.0 * math.sin(a)
    hr = -hl
    kl = 6.0 + 54.0 * max(0.0, math.cos(a)) ** 1.3 + 8.0 * max(0.0, math.sin(a)) ** 4
    kr = 6.0 + 54.0 * max(0.0, -math.cos(a)) ** 1.3 + 8.0 * max(0.0, -math.sin(a)) ** 4
    sl = -30.0 * math.sin(a)
    sr = -sl
    return (hl, kl, hr, kr), (sl, ARM_AB, 22.0 + max(0, sl) * 0.8, sr, ARM_AB, 22.0 + max(0, sr) * 0.8)


POSES = []
for k in range(WALK_FRAMES):
    POSES.append(("walk%d" % k,) + walk_pose(k / WALK_FRAMES))
POSES += [
    ("stand", (1.0, 3.0, -1.0, 3.0), (4.0, ARM_AB, 14.0, 4.0, ARM_AB, 14.0)),
    ("chat0", (1.0, 3.0, -3.0, 8.0), (5.0, ARM_AB, 16.0, 36.0, 16.0, 76.0)),
    ("chat1", (1.0, 3.0, -3.0, 8.0), (14.0, ARM_AB + 2.0, 46.0, 24.0, 22.0, 96.0)),
    ("sit", (86.0, 92.0, 82.0, 88.0), (26.0, ARM_AB, 50.0, 26.0, ARM_AB, 50.0)),
    ("cheer", (2.0, 4.0, -2.0, 4.0), (150.0, -30.0, 18.0, 150.0, -30.0, 18.0)),  # (arms up: a spread is negative here)
    # knocked down and up again: a hand holding the side of the head (dazed; both would not reach: the arms are short)
    ("head", (2.0, 5.0, -3.0, 6.0), (145.0, 10.0, 25.0, 12.0, 15.0, 30.0)),
    # lying dead on the back (the body is the standing one turned over: e64_life.c): the arms flung out and back to
    # the ground, a knee bent; one with an arm over the head
    ("lie0", (-16.0, 6.0, -26.0, 28.0), (-38.0, 62.0, 14.0, -34.0, 74.0, 24.0)),
    ("lie1", (-22.0, 30.0, -14.0, 4.0), (150.0, -12.0, 26.0, -40.0, 58.0, 10.0)),
]
LIE_POSES = ("lie0", "lie1")
# the right arm (side -1) for carrying: an umbrella held up, a bag hanging from the hand
ARM_HOLD = (42.0, 12.0, 86.0)
ARM_CARRY = (3.0, 15.0, 8.0)


def pose_meshes(p):
    _, legs, arms = p
    T, S, F = Mesh(), Mesh(), Mesh(ao=lambda q: 0.86)
    leg(T, S, F, 1, legs[0], legs[1])
    leg(T, S, F, -1, legs[2], legs[3])
    SL, SR, FL, FR, HL, HR = Mesh(), Mesh(), Mesh(), Mesh(), Mesh(ao=None), Mesh(ao=None)
    sleeve(SL, 1, arms[0], arms[1], arms[2])
    sleeve(SR, -1, arms[3], arms[4], arms[5])
    forearm(FL, 1, arms[0], arms[1], arms[2])
    forearm(FR, -1, arms[3], arms[4], arms[5])
    hand(HL, 1, arms[0], arms[1], arms[2])
    hand(HR, -1, arms[3], arms[4], arms[5])
    return T, S, F, SL, SR, FL, FR, HL, HR


def right_arm(sh, ab, el):
    S, F, H = Mesh(), Mesh(), Mesh(ao=None)
    sleeve(S, -1, sh, ab, el)
    forearm(F, -1, sh, ab, el)
    hand(H, -1, sh, ab, el)
    return S, F, H


# ------------------------------------------------------------------------------------------------- carried things

ACCS = ["none", "shoulderbag", "backpack", "handbag", "shopping", "umbrella"]
ACC_ARM = {"handbag": "carry", "shopping": "carry", "umbrella": "hold"}   # (the right arm they need)


def rbox(m, lo, hi, tone=1.0, bevel=1.6, faces="tbsfk"):
    """a box with its vertical edges cut off (rounder for little cost)"""
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    b = min(bevel, (x1 - x0) / 3, (z1 - z0) / 3)
    ring_ = lambda y: [(x0 + b, y, z0), (x1 - b, y, z0), (x1, y, z0 + b), (x1, y, z1 - b), (x1 - b, y, z1), (x0 + b, y, z1), (x0, y, z1 - b), (x0, y, z0 + b)]
    ids = tube(m, [ring_(y0), ring_(y1)], tone=tone, cap_start="b" in faces, cap_end="t" in faces)
    return ids


def acc(name):
    m = Mesh(ao=None)
    if name == "shoulderbag":
        rbox(m, (20.0, 56.0, -7.0), (26.0, 72.0, 8.0), tone=0.95)
        # the strap across the chest to the right shoulder
        a = m.vert((20.5, 71.0, 13.0), 0.9, (0, 0, 1))
        b = m.vert((20.5, 75.0, 13.4), 0.9, (0, 0, 1))
        c = m.vert((-15.0, 106.0, 11.4), 0.9, (0, 0, 1))
        d = m.vert((-18.0, 103.0, 12.0), 0.9, (0, 0, 1))
        m.quad(a, b, c, d, out=(0, 0, 1))
    elif name == "backpack":
        rbox(m, (-14.0, 70.0, -24.0), (14.0, 102.0, -11.0), tone=0.95, bevel=4.0)
        rbox(m, (-9.0, 72.0, -27.0), (9.0, 86.0, -22.0), tone=0.82, bevel=2.0)
    elif name in ("handbag", "shopping"):
        s, e, w, t = arm_points(-1, *ARM_CARRY)
        hx, hy, hz = t[0] - 0.5, t[1] - 3.0, t[2] + 1.0
        if name == "handbag":
            rbox(m, (hx - 3.4, hy - 14.0, hz - 9.0), (hx + 3.4, hy - 1.0, hz + 9.0), tone=0.95, bevel=2.4)
        else:
            rbox(m, (hx - 5.0, hy - 23.0, hz - 10.0), (hx + 5.0, hy - 2.0, hz + 10.0), tone=0.95, bevel=1.2)
    elif name == "umbrella":
        s, e, w, t = arm_points(-1, *ARM_HOLD)
        # the shaft from the hand up; the canopy over the head
        top = (t[0], 176.0, t[2])
        a = m.vert((t[0] - 0.9, t[1] - 4.0, t[2]), 0.6)
        b = m.vert((t[0] + 0.9, t[1] - 4.0, t[2]), 0.6)
        c = m.vert((top[0] + 0.9, top[1], top[2]), 0.6)
        d = m.vert((top[0] - 0.9, top[1], top[2]), 0.6)
        m.quad(a, b, c, d, out=(0, 0, 1))
        m.quad(a, b, c, d, out=(0, 0, -1))
        apex = m.vert((top[0], top[1] + 3.0, top[2]), 1.0, (0, 1, 0))
        rim = []
        for k in range(8):
            ang = math.radians(22.5 + 45 * k)
            rim.append((top[0] + 44.0 * math.cos(ang), top[1] - 14.0, top[2] + 44.0 * math.sin(ang)))
        up = [m.vert(p, 1.0) for p in rim]
        low = [m.vert(p, 0.5, (0, -1, 0)) for p in rim]
        apex2 = m.vert((top[0], top[1] - 1.0, top[2]), 0.45, (0, -1, 0))
        for k in range(8):
            m.tri(apex, up[k], up[(k + 1) % 8], out=(0, 1, 0))
            m.tri(apex2, low[k], low[(k + 1) % 8], out=(0, -1, 0))
    return m


# ------------------------------------------------------------------------------------------------- the far model

def far_parts():
    """beyond the near range: the same person in fewer triangles (no face) -- head (skin), a hair cap (hair), the
    torso with arms (the top), legs in two poses (the trousers)"""
    H = Mesh()
    c = HEAD_C
    sphere(H, c, HEAD_RX, HEAD_RY, HEAD_RZ, seg=6, lats=(-30.0, 25.0), phase=0.0)
    HA = Mesh(ao=None)
    sc = 1.08
    hc = (c[0], c[1] + 0.8, c[2] - 1.2)
    sphere(HA, hc, HEAD_RX * sc, HEAD_RY * sc, HEAD_RZ * sc, seg=6, lats=(-25.0, 15.0, 52.0), phase=0.0, bottom=False,
           cut=lambda q: q[2] - hc[2] > 0.25 * HEAD_RZ * sc and q[1] < hc[1] + 6.0)
    T = Mesh()
    R = TORSO_RINGS["regular"]
    ids = tube(T, [oval(y, w, d, n=5, dz=dz) for y, w, d, dz in ((50.0, 15.0, 11.0, 0.0), R[1], R[3])])
    a = T.vert((0.0, 115.0, 0.0), 1.0)
    for k in range(5):
        T.tri(ids[2][k], ids[2][(k + 1) % 5], a, centre=(0.0, 84.0, 0.0))
    for side in (1, -1):
        s, e, w, t = arm_points(side, 4.0, ARM_AB + 2.0, 14.0)
        tube(T, limb_rings([s, t], [(6.2, 6.2), (5.4, 5.4)], n=4), tones=[1.0, 0.9])
    return H, HA, T


def far_legs(stride):
    m = Mesh()
    for side, hip in ((1, stride), (-1, -stride)):
        h, kp, ap = leg_points(side, hip, 6.0)
        tube(m, limb_rings([add(h, (0, 6.0, 0)), ap], [(8.0, 8.0), (6.4, 6.4)], n=4), tones=[0.95, 0.85])
        # a shoe: a wedge forward from the ankle
        f = [add(ap, p) for p in ((-6.0, -6.0, -5.0), (6.0, -6.0, -5.0), (5.0, -6.0, 13.0), (-5.0, -6.0, 13.0), (0.0, 2.0, 0.0))]
        ids = [m.vert(p, 0.75) for p in f]
        cc = add(ap, (0, -3, 3))
        for q in ((0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)):
            m.tri(*[ids[i] for i in q], centre=cc)
    return m


# ------------------------------------------------------------------------------------------------- looks

# skin tones, light to deep (albedo the prim colour takes; the vertex light darkens)
SKINS = [(255, 226, 204), (244, 206, 180), (230, 186, 152), (214, 166, 128), (196, 146, 106), (174, 122, 86),
         (148, 100, 68), (122, 80, 54), (96, 62, 44), (72, 48, 36)]
# hair: black, dark brown, brown, light brown, blond, auburn, grey, white
HAIRS = [(30, 26, 26), (60, 40, 28), (100, 66, 40), (144, 104, 64), (216, 182, 112), (146, 66, 36), (156, 154, 154),
         (226, 222, 210)]
# regions ("folk", the blob's E64Life.folk): skin and hair weights (each row sums to 100). Each place's people look
# local (Dec 9 2026: in Japan mainly Japanese-looking people, in Africa African ones, in Europe European ones):
# a row is mostly its own tones with a small mix of others, as a real city street has.
FOLKS = ["mixed", "europe", "north_america", "latin_america", "east_asia", "south_asia", "southeast_asia",
         "middle_east", "africa", "oceania", "nordic", "levant"]
FOLK_SKIN = [
    [6, 10, 12, 14, 14, 12, 10, 9, 7, 6],
    [30, 34, 20, 8, 4, 2, 1, 1, 0, 0],
    [14, 20, 16, 12, 9, 8, 8, 6, 4, 3],
    [2, 6, 12, 22, 24, 16, 10, 5, 2, 1],
    [14, 34, 36, 14, 2, 0, 0, 0, 0, 0],
    [0, 0, 1, 4, 12, 24, 26, 20, 10, 3],
    [0, 1, 6, 20, 32, 24, 12, 4, 1, 0],
    [0, 3, 12, 30, 30, 15, 6, 3, 1, 0],
    [0, 0, 0, 0, 1, 2, 6, 21, 36, 34],
    [24, 30, 20, 10, 6, 4, 3, 2, 1, 0],
    [52, 32, 10, 3, 1, 1, 1, 0, 0, 0],
    [12, 24, 28, 20, 9, 3, 2, 1, 1, 0],
]
FOLK_HAIR = [
    [32, 22, 15, 8, 6, 3, 8, 6],
    [10, 24, 24, 14, 12, 4, 7, 5],
    [22, 24, 16, 9, 10, 4, 9, 6],
    [52, 30, 8, 2, 1, 1, 3, 3],
    [82, 12, 1, 0, 0, 0, 3, 2],
    [84, 10, 1, 0, 0, 0, 3, 2],
    [80, 14, 1, 0, 0, 0, 3, 2],
    [62, 28, 4, 0, 0, 0, 3, 3],
    [92, 2, 0, 0, 0, 0, 3, 3],
    [12, 22, 22, 14, 16, 4, 6, 4],
    [2, 8, 16, 22, 38, 4, 6, 4],
    [40, 34, 12, 3, 2, 3, 3, 3],
]
# clothes
TOPS = [(236, 236, 232), (34, 34, 40), (128, 130, 136), (40, 58, 108), (52, 100, 186), (130, 180, 222),
        (40, 140, 150), (44, 110, 70), (110, 120, 66), (150, 206, 172), (222, 178, 52), (246, 222, 96),
        (232, 120, 46), (200, 48, 46), (136, 34, 52), (236, 150, 176), (240, 128, 110), (176, 156, 214),
        (110, 62, 140), (196, 160, 116), (190, 182, 146), (96, 132, 176), (246, 236, 214), (70, 74, 82)]
JACKETS = [(30, 30, 34), (52, 60, 84), (90, 66, 48), (140, 112, 78), (68, 82, 62), (120, 40, 40), (70, 110, 160),
           (180, 170, 150), (100, 100, 106), (200, 90, 50), (40, 70, 60), (160, 50, 80)]
COATS = [(190, 150, 104), (60, 60, 66), (28, 28, 32), (40, 48, 74), (92, 98, 70), (110, 36, 44), (176, 166, 140),
         (120, 96, 80)]
BOTTOMS = [(58, 82, 128), (38, 50, 84), (100, 130, 170), (28, 28, 32), (62, 62, 68), (120, 122, 128),
           (190, 172, 136), (98, 72, 52), (36, 44, 72), (84, 92, 62), (226, 222, 210), (110, 40, 50)]
SKIRTS = [(30, 30, 36), (40, 54, 98), (176, 50, 56), (110, 120, 66), (200, 160, 100), (130, 90, 150), (226, 222, 210),
          (90, 140, 190), (240, 200, 90), (60, 110, 80)]
TIGHTS = [(26, 26, 30), (54, 50, 52), (200, 160, 132), (70, 40, 50)]
SHOES = [(26, 26, 28), (70, 46, 32), (150, 106, 66), (236, 236, 232), (110, 112, 118), (170, 40, 40), (40, 52, 86)]
ACCCOLS = [(26, 26, 30), (110, 72, 44), (170, 130, 84), (190, 50, 50), (50, 70, 120), (70, 100, 70), (220, 200, 160),
           (230, 120, 50), (120, 60, 140), (60, 150, 170)]
UMBRELLAS = [(30, 30, 36), (40, 60, 140), (190, 40, 50), (240, 200, 60), (60, 130, 90), (240, 240, 236)]
# regional dress (e64_life.c GARB_*)
KIMONOS_W = [(232, 136, 160), (196, 44, 60), (150, 196, 228), (176, 150, 210), (244, 226, 200), (236, 186, 80),
             (110, 160, 120), (56, 70, 130)]
KIMONOS_M = [(40, 44, 66), (70, 72, 78), (88, 66, 50), (34, 34, 38), (70, 90, 80), (120, 110, 96)]
OBIS = [(232, 196, 96), (190, 40, 50), (240, 236, 226), (40, 50, 96), (150, 60, 120), (60, 120, 90)]
FELTS = [(62, 86, 56), (54, 54, 58), (34, 32, 32), (96, 74, 56)]
LEDERS = [(98, 66, 40), (78, 52, 34), (120, 86, 52), (62, 46, 34)]
SHIRTS_ALP = [(240, 238, 232), (200, 70, 70), (90, 130, 190), (120, 160, 110), (236, 220, 196)]
SOCKS = [(232, 224, 204), (150, 146, 136), (96, 110, 86)]
BODICES = [(40, 80, 60), (120, 30, 46), (36, 44, 80), (30, 30, 34), (170, 60, 90), (60, 100, 150)]
APRONS = [(240, 190, 200), (170, 206, 236), (242, 238, 228), (230, 214, 150), (190, 220, 180), (200, 170, 220)]
SARIS = [(220, 40, 90), (240, 140, 30), (250, 200, 40), (40, 150, 110), (130, 40, 140), (40, 90, 190),
         (200, 30, 40), (60, 180, 200), (240, 110, 150)]
KURTAS = [(244, 240, 228), (236, 226, 196), (190, 210, 230), (200, 220, 190), (230, 200, 160), (250, 236, 200)]
WAX = [(236, 120, 30), (40, 140, 80), (240, 200, 40), (120, 50, 140), (30, 90, 170), (200, 40, 60), (30, 160, 170),
       (230, 90, 120)]
GHUTRAS = [(244, 244, 240), (244, 244, 240), (244, 244, 240), (206, 84, 84)]
THOBES = [(246, 246, 242), (246, 246, 242), (240, 236, 224), (226, 222, 210), (200, 190, 170)]
TARTANS = [(40, 80, 60), (150, 30, 40), (40, 50, 96), (60, 80, 70), (110, 40, 50)]
SPORRANS = [(70, 46, 30), (40, 34, 30), (226, 222, 210)]


def c_table(name, rows):
    return "static const u8 %s[%d][3] = {\n%s\n};" % (name, len(rows), "\n".join(
        "    " + " ".join("{ %d, %d, %d }," % r for r in rows[k:k + 6]) for k in range(0, len(rows), 6)))


def c_weights(name, rows):
    """cumulative weights (0..100) per row: pick k where r < w[k]"""
    out = []
    for r in rows:
        acc_, cum = 0, []
        for w in r:
            acc_ += w
            cum.append(acc_)
        out.append("    { %s }," % ", ".join(str(v) for v in cum))
    return "static const u8 %s[%d][%d] = {\n%s\n};" % (name, len(rows), len(rows[0]), "\n".join(out))


def shadow():
    """a dark disc, opaque in the middle, fading out (shade alpha: the combiner takes it)"""
    m = Mesh()
    c = m.vert((0.0, 0.0, 0.0), 1.0)
    rim = [m.vert((26.0 * math.cos(math.radians(45 * k)), 0.0, 22.0 * math.sin(math.radians(45 * k))), 0.0) for k in range(8)]
    for k in range(8):
        m.tri(c, rim[k], rim[(k + 1) % 8], out=(0, 1, 0))
    return m


class RMesh(Mesh):
    """raw vertex colours with alpha (r, g, b, a), no light (the blood pool: a decal)"""

    def colours(self, two_sided=False):
        return [tone for _, tone in self.v]


def blood_pool():
    """a dark red puddle, radius ~64 (e64_life.c scales it as it spreads): a lumpy outline, wet and darker in the
    middle, a few drops round it; flat on y 0, alpha soft at the rim"""
    import random
    rnd = random.Random(64)
    m = RMesh()
    mid, inner, rim = (112, 6, 10, 236), (92, 2, 8, 228), (70, 0, 6, 150)
    n = 14
    rad = [64.0 * (0.86 + 0.26 * rnd.random()) for _ in range(n)]
    c = m.vert((4.0, 0.0, -3.0), mid)
    ring1 = [m.vert((rad[k] * 0.55 * math.cos(2 * math.pi * k / n), 0.0, rad[k] * 0.55 * math.sin(2 * math.pi * k / n)), inner) for k in range(n)]
    ring2 = [m.vert((rad[k] * math.cos(2 * math.pi * k / n), 0.0, rad[k] * math.sin(2 * math.pi * k / n)), rim) for k in range(n)]
    for k in range(n):
        m.tri(c, ring1[k], ring1[(k + 1) % n], out=(0, 1, 0))
        m.quad(ring1[k], ring2[k], ring2[(k + 1) % n], ring1[(k + 1) % n], out=(0, 1, 0))
    for k in range(4):
        a = 2 * math.pi * (k + 0.3 * rnd.random()) / 4 + 0.4
        d = 74.0 + 10.0 * rnd.random()
        r = 7.0 + 5.0 * rnd.random()
        cc = m.vert((d * math.cos(a), 0.0, d * math.sin(a)), inner)
        rr = [m.vert((d * math.cos(a) + r * math.cos(2 * math.pi * j / 6), 0.0, d * math.sin(a) + r * math.sin(2 * math.pi * j / 6)), rim) for j in range(6)]
        for j in range(6):
            m.tri(cc, rr[j], rr[(j + 1) % 6], out=(0, 1, 0))
    return m


def blood_chunk():
    """a chunky red drop (an octahedron, radius 5; scaled per particle): N64 blood, lit faceted"""
    m = CMesh()
    red = (0.78, 0.05, 0.06)
    P = [(5, 0, 0), (-5, 0, 0), (0, 6, 0), (0, -5, 0), (0, 0, 5), (0, 0, -5)]
    for (a, b, c) in ((0, 2, 4), (4, 2, 1), (1, 2, 5), (5, 2, 0), (0, 4, 3), (4, 1, 3), (1, 5, 3), (5, 0, 3)):
        n = norm(add(add(P[a], P[b]), P[c]))
        q = [m.vert(P[i], red, n) for i in (a, b, c)]
        m.tri(q[0], q[1], q[2], centre=(0, 0, 0))
    return m


# ------------------------------------------------------------------------------------------------- birds

class CMesh(Mesh):
    """a vertex-coloured mesh: tone is an (r, g, b) colour"""

    def colours(self, two_sided=True):
        acc = [(0.0, 0.0, 0.0)] * len(self.v)
        for a, b, c in self.t:
            n = cross(sub(self.v[b][0], self.v[a][0]), sub(self.v[c][0], self.v[a][0]))
            for k in (a, b, c):
                acc[k] = add(acc[k], n)
        out = []
        for k, (p, col) in enumerate(self.v):
            n = norm(self.flat[k] or acc[k])
            d = abs(dot(n, LIGHT)) if two_sided else max(0.0, dot(n, LIGHT))
            lit = 0.62 + 0.4 * d
            out.append(tuple(max(0.0, min(1.0, c * lit)) for c in col))
        return out


def pigeon(pose):
    """~26 long (z forward). pose: stand, peck, fly0 (wings up), fly1 (wings down)"""
    m = CMesh()
    grey, dark, neck, beak = (0.55, 0.57, 0.66), (0.36, 0.37, 0.44), (0.42, 0.56, 0.50), (0.85, 0.6, 0.45)
    flying = pose.startswith("fly")
    # body: a spindle
    body = [(0.0, 8.0, 9.0), (0.0, 8.0, -12.0)]
    rr = ring((0.0, 8.5, -1.0), (1, 0, 0), (0, 1, 0), 5.4, 5.8, n=4, phase=0)
    ids = [m.vert(p, grey) for p in rr]
    f = m.vert(body[0], neck)
    b = m.vert(body[1], dark)
    c = (0.0, 8.5, -1.0)
    for k in range(4):
        m.tri(ids[k], ids[(k + 1) % 4], f, centre=c)
        m.tri(ids[k], ids[(k + 1) % 4], b, centre=c)
    # head
    hy, hz = (14.5, 9.5) if pose != "peck" else (4.0, 14.0)
    if flying:
        hy, hz = 10.0, 12.0
    hc = (0.0, hy, hz)
    hr = ring(hc, (1, 0, 0), (0, 1, 0), 2.6, 2.8, n=3, phase=90)
    hid = [m.vert(p, grey) for p in hr]
    tip = m.vert(add(hc, (0, -0.8 if pose != "peck" else -2.0, 5.0)), beak)
    back = m.vert(add(hc, (0, 0.5, -3.0)), neck)
    for k in range(3):
        m.tri(hid[k], hid[(k + 1) % 3], tip, centre=hc)
        m.tri(hid[k], hid[(k + 1) % 3], back, centre=hc)
    # wings
    up = {"stand": 0.0, "peck": 0.0, "fly0": 55.0, "fly1": -35.0}[pose]
    for side in (1, -1):
        if flying:
            root0, root1 = (side * 3.0, 10.5, 5.0), (side * 3.0, 10.5, -6.0)
            tip_ = rot_z((side * 22.0, 0.0, -4.0), side * up)
            tipp = add((side * 3.0, 10.5, 0.0), tip_)
            a, bb, cc = m.vert(root0, grey), m.vert(root1, grey), m.vert(tipp, dark)
            m.tri(a, bb, cc, out=(0, 1, 0))
            m.tri(a, cc, bb, out=(0, -1, 0))
        else:
            a = m.vert((side * 5.2, 10.0, 3.0), dark)
            bb = m.vert((side * 5.0, 9.5, -13.0), dark)
            cc = m.vert((side * 4.6, 6.0, -4.0), dark)
            m.tri(a, bb, cc, out=(side, 0, 0))
    # legs (standing only): two short pink sticks
    if not flying:
        for side in (1, -1):
            a = m.vert((side * 1.6, 4.0, 0.5), beak)
            bb = m.vert((side * 2.6, 0.0, 1.5), beak)
            cc = m.vert((side * 0.8, 0.0, 2.5), beak)
            m.tri(a, bb, cc, out=(0, 0, 1))
            m.tri(a, cc, bb, out=(0, 0, -1))
    return m


def gull(pose):
    """a gull, ~46 long, wingspan ~120. pose: glide, flap0, flap1"""
    m = CMesh()
    white, grey, black, beak = (0.96, 0.96, 0.95), (0.66, 0.69, 0.74), (0.12, 0.12, 0.14), (0.95, 0.80, 0.25)
    rr = ring((0.0, 0.0, 2.0), (1, 0, 0), (0, 1, 0), 6.0, 6.2, n=4, phase=0)
    ids = [m.vert(p, white) for p in rr]
    f = m.vert((0.0, 1.0, 20.0), white)
    b = m.vert((0.0, 0.5, -22.0), grey)
    c = (0.0, 0.0, 2.0)
    for k in range(4):
        m.tri(ids[k], ids[(k + 1) % 4], f, centre=c)
        m.tri(ids[k], ids[(k + 1) % 4], b, centre=c)
    bk = m.vert((0.0, 0.0, 27.0), beak)
    m.tri(f, bk, m.vert((0.0, -1.5, 19.0), beak), out=(1, 0, 0))
    m.tri(f, m.vert((0.0, -1.5, 19.0), beak), bk, out=(-1, 0, 0))
    up = {"glide": 6.0, "flap0": 40.0, "flap1": -28.0}[pose]
    for side in (1, -1):
        r0, r1 = (side * 4.0, 3.0, 9.0), (side * 4.0, 3.0, -6.0)
        elbow = add((side * 4.0, 3.0, 2.0), rot_z((side * 30.0, 0.0, 2.0), side * up * 0.6))
        tip_ = add(elbow, rot_z((side * 32.0, 0.0, -10.0), side * up))
        a, bb, e, e2, t = m.vert(r0, grey), m.vert(r1, grey), m.vert(add(elbow, (0, 0, 5.0)), grey), m.vert(add(elbow, (0, 0, -6.0)), grey), m.vert(tip_, black)
        for q in ((a, bb, e2, e),):
            m.quad(*q, out=(0, 1, 0))
            m.quad(q[0], q[3], q[2], q[1], out=(0, -1, 0))
        m.tri(e, e2, t, out=(0, 1, 0))
        m.tri(e, t, e2, out=(0, -1, 0))
    return m


# ------------------------------------------------------------------------------------------------- output

class Writer:
    def __init__(self):
        self.lines = []
        self.vtx_total = 0
        self.tri_total = {}

    def emit(self, name, mesh, coloured=False, alpha_tone=False, scale=1.0):
        cols = mesh.colours()
        verts = []
        for k, (p, tone) in enumerate(mesh.v):
            if isinstance(mesh, RMesh):
                r, g, b, a = cols[k]
            elif coloured:
                r, g, b = (round(255 * c) for c in cols[k])
                a = 255
            elif alpha_tone:
                r = g = b = 0
                a = round(150 * tone)
            else:
                r = g = b = round(255 * cols[k])
                a = 255
            verts.append((tuple(round(c * scale) for c in p), (r, g, b, a)))
        # vertex loads of <= 32, triangles grouped by the load that holds all their vertices
        loads = []
        remaining = list(mesh.t)
        while remaining:
            used, tris = [], []
            rest = []
            for t in remaining:
                need = [i for i in t if i not in used]
                if len(used) + len(need) <= 32:
                    used += need
                    tris.append(t)
                else:
                    rest.append(t)
            remaining = rest
            loads.append((used, tris))
        L = self.lines
        L.append("static const Vtx %s_vtx[] = {" % name)
        order = []
        for used, _ in loads:
            order += used
        for i in order:
            (x, y, z), (r, g, b, a) = verts[i]
            L.append("    {{{%6d, %6d, %6d}, 0, {0, 0}, {0x%02x, 0x%02x, 0x%02x, 0x%02x}}}," % (x, y, z, r, g, b, a))
        L.append("};")
        L.append("static const Gfx %s_dl[] = {" % name)
        base = 0
        for used, tris in loads:
            L.append("    gsSPVertex(%s_vtx + %d, %d, 0)," % (name, base, len(used)))
            idx = [[used.index(i) for i in t] for t in tris]
            for k in range(0, len(idx), 2):
                if k + 1 < len(idx):
                    a, b = idx[k], idx[k + 1]
                    L.append("    gsSP2Triangles(%d, %d, %d, 0x0, %d, %d, %d, 0x0)," % (a[0], a[1], a[2], b[0], b[1], b[2]))
                else:
                    a = idx[k]
                    L.append("    gsSP1Triangle(%d, %d, %d, 0x0)," % (a[0], a[1], a[2]))
            base += len(used)
        L.append("    gsSPEndDisplayList(),")
        L.append("};")
        L.append("")
        self.vtx_total += len(order)
        self.tri_total[name] = len(mesh.t)




def main():
    w = Writer()
    w.lines += [
        "/* Earth 64's townsfolk and birds: written by base/tools/life_model.py (do not edit). Original models. */",
        "",
    ]
    P = dict(scale=K)
    for t in TORSOS:
        w.emit("life_torso_%s" % t, body_torso(t), **P)
        w.emit("life_hips_%s" % t, body_hips(t), **P)
    w.emit("life_skirt", body_skirt(), **P)
    w.emit("life_coat", body_skirt(hem_y=46.0, hem_w=21.6, hem_d=16.6, top_y=70.0), **P)
    w.emit("life_robe", body_robe(), **P)
    w.emit("life_bell", body_bell(), **P)
    for t in TORSOS:
        w.emit("life_obi_%s" % t, obi(t), **P)
        w.emit("life_braces_%s" % t, braces(t), **P)
        w.emit("life_pallu_%s" % t, pallu(t), **P)
    w.emit("life_apron", apron(), **P)
    w.emit("life_sporran", sporran(), **P)
    w.emit("life_agal", agal(), **P)
    w.emit("life_homburg", homburg(), **P)
    w.emit("life_kippa", kippa(), **P)
    w.emit("life_beard", beard(), **P)
    w.emit("life_head", body_head(), **P)
    w.emit("life_face", face(), coloured=True, **P)
    w.emit("life_face_dead", face_dead(), coloured=True, **P)
    for k, st in enumerate(HAIR_STYLES):
        w.emit("life_hair_%s" % st, hair(st), **P)
    parts = ("thigh", "shin", "shoe", "sleeveL", "sleeveR", "foreL", "foreR", "handL", "handR")
    for p in POSES:
        for part, mesh in zip(parts, pose_meshes(p)):
            w.emit("life_%s_%s" % (p[0], part), mesh, **P)
    for nm, arm in (("hold", ARM_HOLD), ("carry", ARM_CARRY)):
        S, F, H = right_arm(*arm)
        w.emit("life_%s_sleeveR" % nm, S, **P)
        w.emit("life_%s_foreR" % nm, F, **P)
        w.emit("life_%s_handR" % nm, H, **P)
    for a_ in ACCS[1:]:
        w.emit("life_acc_%s" % a_, acc(a_), **P)
    # agents (FBI, Secret Service)
    for t in TORSOS:
        w.emit("life_fbi_%s" % t, fbi_letters(t), **P)
        w.emit("life_jacket_%s" % t, jacket(t), **P)
    w.emit("life_shirtv", shirt_v("regular"), **P)
    w.emit("life_tie", tie("regular"), **P)
    w.emit("life_shades", shades(), coloured=True, **P)
    w.emit("life_earpiece", earpiece(), coloured=True, **P)
    for nm, arm, bp in (("wind", ARM_WIND, BATON_WIND), ("strike", ARM_STRIKE, BATON_STRIKE)):
        S, F, H = right_arm(*arm)
        w.emit("life_%s_sleeveR" % nm, S, **P)
        w.emit("life_%s_foreR" % nm, F, **P)
        w.emit("life_%s_handR" % nm, H, **P)
        w.emit("life_baton_%s" % nm, baton(arm, bp), **P)
    H, HA, T = far_parts()
    w.emit("life_far_head", H, **P)
    w.emit("life_far_hair", HA, **P)
    w.emit("life_far_top", T, **P)
    w.emit("life_far_legs0", far_legs(3.0), **P)
    w.emit("life_far_legs1", far_legs(20.0), **P)
    w.emit("life_shadow", shadow(), alpha_tone=True)
    w.emit("life_blood_pool", blood_pool())
    w.emit("life_blood_chunk", blood_chunk(), coloured=True)
    for p in ("stand", "peck", "fly0", "fly1"):
        w.emit("life_pigeon_%s" % p, pigeon(p), coloured=True)
    for p in ("glide", "flap0", "flap1"):
        w.emit("life_gull_%s" % p, gull(p), coloured=True)
    names = [p[0] for p in POSES]
    L = w.lines
    L.append("#define LIFE_WALK_FRAMES %d" % WALK_FRAMES)
    L.append("#define LIFE_NECK_Y %.1ff  /* (a child's head scales about this height) */" % (NECK_Y * K))
    L.append("#define LIFE_KID_HEAD %.2ff /* (... by this) */" % KID_HEAD)
    # sitting: the hips (the thighs' underside) on a bench's seat
    sitT = pose_meshes([p for p in POSES if p[0] == "sit"][0])[0]
    under = min(v[0][1] for v in sitT.v if v[0][2] > 8.0)
    L.append("#define LIFE_SIT_DROP %.1ff /* (a sitter's origin is this far under the bench's ground: thighs on the seat) */" % ((under - SEAT) * K))
    L.append("enum LifePose {")
    for k, n in enumerate(names):
        L.append("    LIFE_POSE_%s = %d," % (n.upper(), k))
    L.append("    LIFE_POSES = %d" % len(names))
    L.append("};")
    # every pose but sitting: the body's height so the lowest shoe is on the ground (walking: the bob)
    lifts = []
    for p in POSES:
        F = pose_meshes(p)[2]
        low = min(v[0][1] for v in F.v)
        lifts.append(0.0 if p[0] == "sit" or p[0] in LIE_POSES else -low * K)
    L.append("static const f32 sLifePoseLift[LIFE_POSES] = { %s };" % ", ".join("%.2ff" % v for v in lifts))
    # lying on the back: the body turned over about its feet; lifted so its back (the torso's, the head's) is on the
    # ground
    back = min(v[0][2] for M in [body_torso(t) for t in TORSOS] + [body_head()] for v in M.v)
    L.append("#define LIFE_LIE_LIFT %.1ff /* (a body lying on its back: its origin this far over the ground) */" % (-back * K))
    for part in ("thigh", "shin", "shoe"):
        L.append("static const Gfx *const sLife_%s[LIFE_POSES] = { %s };" % (part, ", ".join("life_%s_%s_dl" % (n, part) for n in names)))
    for part in ("sleeve", "fore", "hand"):
        L.append("static const Gfx *const sLife_%s[LIFE_POSES][2] = { %s };" % (part, ", ".join(
            "{ life_%s_%sL_dl, life_%s_%sR_dl }" % (n, part, n, part) for n in names)))
    L.append("enum LifeTorso { %s, LIFE_TORSOS };" % ", ".join("LIFE_TORSO_%s" % t.upper() for t in TORSOS))
    L.append("static const Gfx *const sLifeTorso[LIFE_TORSOS] = { %s };" % ", ".join("life_torso_%s_dl" % t for t in TORSOS))
    L.append("static const Gfx *const sLifeHips[LIFE_TORSOS] = { %s };" % ", ".join("life_hips_%s_dl" % t for t in TORSOS))
    for nm in ("obi", "braces", "pallu", "fbi", "jacket"):
        L.append("static const Gfx *const sLife%s[LIFE_TORSOS] = { %s };" % (nm.capitalize(), ", ".join("life_%s_%s_dl" % (nm, t) for t in TORSOS)))
    L.append("enum LifeHair { %s, LIFE_HAIRS };" % ", ".join("LIFE_HAIR_%s" % h.upper() for h in HAIR_STYLES))
    L.append("static const Gfx *const sLifeHair[LIFE_HAIRS] = { %s };" % ", ".join("life_hair_%s_dl" % h for h in HAIR_STYLES))
    L.append("enum LifeAcc { %s, LIFE_ACCS };" % ", ".join("LIFE_ACC_%s" % a_.upper() for a_ in ACCS))
    L.append("static const Gfx *const sLifeAcc[LIFE_ACCS] = { NULL, %s };" % ", ".join("life_acc_%s_dl" % a_ for a_ in ACCS[1:]))
    L.append("static const Gfx *const sLifePigeon[4] = { life_pigeon_stand_dl, life_pigeon_peck_dl, life_pigeon_fly0_dl, life_pigeon_fly1_dl };")
    L.append("static const Gfx *const sLifeGull[3] = { life_gull_glide_dl, life_gull_flap0_dl, life_gull_flap1_dl };")
    L.append("")
    L.append("/* looks: palettes and the regional mixes (E64Life.folk: %s) */" % ", ".join("%d %s" % (k, f) for k, f in enumerate(FOLKS)))
    L.append("#define LIFE_FOLKS %d" % len(FOLKS))
    for nm, rows in (("sLifeSkins", SKINS), ("sLifeHairs", HAIRS), ("sLifeTops", TOPS), ("sLifeJackets", JACKETS),
                     ("sLifeCoats", COATS), ("sLifeBottoms", BOTTOMS), ("sLifeSkirts", SKIRTS), ("sLifeTights", TIGHTS),
                     ("sLifeShoes", SHOES), ("sLifeAccCols", ACCCOLS), ("sLifeUmbrellas", UMBRELLAS),
                     ("sLifeKimonosW", KIMONOS_W), ("sLifeKimonosM", KIMONOS_M), ("sLifeObis", OBIS),
                     ("sLifeFelts", FELTS), ("sLifeLeders", LEDERS), ("sLifeShirtsAlp", SHIRTS_ALP), ("sLifeSocks", SOCKS),
                     ("sLifeBodices", BODICES), ("sLifeAprons", APRONS), ("sLifeSaris", SARIS), ("sLifeKurtas", KURTAS),
                     ("sLifeWax", WAX), ("sLifeGhutras", GHUTRAS), ("sLifeThobes", THOBES), ("sLifeTartans", TARTANS),
                     ("sLifeSporrans", SPORRANS)):
        L.append(c_table(nm, rows))
    L.append(c_weights("sLifeFolkSkin", FOLK_SKIN))
    L.append(c_weights("sLifeFolkHair", FOLK_HAIR))
    tt = w.tri_total
    near = sum(tt["life_%s" % k] for k in ("torso_regular", "hips_regular", "head", "face", "hair_short")) + sum(
        tt["life_walk0_%s" % k] for k in parts)
    far = sum(tt[k] for k in ("life_far_top", "life_far_head", "life_far_hair", "life_far_legs0"))
    L.append("/* triangles: a near person ~%d (+ skirt %d, coat %d, long hair %d, umbrella %d), a far one %d, a pigeon %d, a gull %d; %d vertices in all */" % (
        near, tt["life_skirt"], tt["life_coat"], tt["life_hair_long"] - tt["life_hair_short"], tt["life_acc_umbrella"], far,
        tt["life_pigeon_stand"], tt["life_gull_glide"], w.vtx_total))
    with open(OUT, "w") as f:
        f.write("\n".join(L) + "\n")
    print("wrote", OUT, "near", near, "far", far, "vertices", w.vtx_total, "(%d bytes)" % (16 * w.vtx_total))
    print("  tris", {k: v for k, v in tt.items() if not k.startswith("life_walk") or k.startswith("life_walk0")})


if __name__ == "__main__":
    main()
