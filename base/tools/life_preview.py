#!/usr/bin/env python3
"""A lineup of 24 townsfolk (life_model.py) with the look rules of e64_life.c person_looks, software rendered
(z-buffer, the baked vertex light): for judging the models and palettes without the emulator.

    python3 base/tools/life_preview.py OUT.png [folk warmth seed] [pose]

folk: life_model.FOLKS index (0 mixed .. 9 oceania), warmth 0 temperate / 1 hot / 2 cold, pose e.g. stand or walk3
(default: mixed walking and standing). Needs numpy and Pillow."""
import os, sys, math, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import life_model as LM
from PIL import Image, ImageDraw

OUT = sys.argv[1]
FOLK = int(sys.argv[2]) if len(sys.argv) > 2 else 0
WARM = int(sys.argv[3]) if len(sys.argv) > 3 else 0
SEED = int(sys.argv[4]) if len(sys.argv) > 4 else 1
POSE = sys.argv[5] if len(sys.argv) > 5 else None
FARMODE = len(sys.argv) > 6 and sys.argv[6] == 'far'
GARB_REGION = int(os.environ.get('GARB', '0'))    # e64_life.c GR_* (1 Japan .. 7 Pakistan); GARB_ALL=1: everyone
GARB_ALL = os.environ.get('GARB_ALL') == '1'
GARB_SHARE = [0, 18, 30, 55, 42, 42, 16, 40]
R = random.Random(SEED)


def wpick(weights):
    t = R.random() * sum(weights)
    for k, w in enumerate(weights):
        t -= w
        if t <= 0:
            return k
    return len(weights) - 1


OUTFIT = {0: [26, 30, 10, 10, 12, 12], 1: [42, 10, 0, 16, 12, 20], 2: [4, 32, 52, 2, 10, 0]}
HAIR_SKIRT = [10, 35, 2, 18, 23, 8, 4, 0, 0, 0]
HAIR_OTHER = [40, 10, 7, 4, 8, 12, 19, 0, 0, 0]


def garb(L, c, skin):
    """e64_life.c garb_looks"""
    L['garb'] = None
    if L['kid'] or not GARB_REGION or (not GARB_ALL and R.random() * 100 >= GARB_SHARE[GARB_REGION]):
        return
    r = R.random() * 100
    fem = r < 50
    g = {1: 'kimono', 2: 'dirndl' if fem else 'lederhosen', 3: 'thobe', 4: 'sari' if r < 55 else 'kurta', 5: 'wrapper' if fem else 'wax',
         6: 'kilt', 7: 'kurta'}[GARB_REGION]
    if GARB_REGION == 1:
        fem = r < 62
    if GARB_REGION in (3, 6):
        fem = False
    if GARB_REGION == 4:
        fem = r < 55
    L['garb'] = g
    if L['acc'] in ('backpack', 'shoulderbag'):
        L['acc'] = 'none'
    blouse, pyj = (244, 242, 236), (240, 236, 224)
    ch = R.choice
    if g == 'kimono':
        k = ch(LM.KIMONOS_W if fem else LM.KIMONOS_M)
        o = ch([x for x in LM.OBIS if x != k])
        L['outfit'] = 'robe'
        c.update(top=k, sleeve=k, fore=k, over=k, thigh=k, shin=k, shoe=ch([(236, 226, 200), (60, 42, 30)]), extra=o if fem else ch(LM.KIMONOS_M))
        if not L['elder']:
            L['hair'] = 'bun' if fem else 'short'
    elif g == 'lederhosen':
        k = ch(LM.LEDERS); t = ch(LM.SHIRTS_ALP)
        L['outfit'] = 'shorts'
        c.update(thigh=k, shin=ch(LM.SOCKS), top=t, sleeve=t, fore=t if R.random() < .5 else skin, over=None, shoe=ch(LM.LEDERS), extra=k)
        if R.random() < .6:
            L['hair'] = 'tyrol'; c['hair'] = ch(LM.FELTS)
        elif L['hair'] != 'buzz' and not L['elder']:
            L['hair'] = 'short'
    elif g == 'dirndl':
        k = ch(LM.BODICES)
        L['outfit'] = 'bell'
        legs = skin if R.random() < .67 else blouse
        c.update(top=k, sleeve=blouse, fore=skin, over=k if R.random() < .5 else ch(LM.BODICES), thigh=legs, shin=legs, shoe=LM.SHOES[0], extra=ch(LM.APRONS))
        if not L['elder']:
            L['hair'] = ch(['bun', 'bun', 'long', 'ponytail'])
    elif g == 'thobe':
        k = ch(LM.THOBES)
        L['outfit'] = 'robe'
        c.update(top=k, sleeve=k, fore=k, over=k, thigh=k, shin=k, shoe=ch(LM.SHOES[:2]))
        L['hair'] = 'ghutra'; c['hair'] = ch(LM.GHUTRAS)
    elif g == 'sari':
        k = ch(LM.SARIS); t = k if R.random() < .5 else ch(LM.SARIS)
        L['outfit'] = 'robe'
        c.update(over=k, thigh=k, shin=k, top=t, sleeve=t, fore=skin, shoe=LM.SHOES[2], extra=k)
        if not L['elder']:
            L['hair'] = ch(['bun', 'bun', 'long', 'ponytail'])
    elif g == 'kurta':
        k = ch(LM.SARIS) if fem else ch(LM.KURTAS)
        L['outfit'] = 'coat'
        t = k if fem else pyj
        c.update(top=k, sleeve=k, fore=k, over=k, thigh=t, shin=t, shoe=ch(LM.SHOES[1:3]))
        if not L['elder']:
            L['hair'] = ch(['long', 'ponytail']) if fem else ch(['short', 'buzz'])
    elif g == 'wax':
        k = ch(LM.WAX)
        L['outfit'] = ch(['tee', 'long'])
        c.update(top=k, sleeve=k, fore=k if L['outfit'] == 'long' else skin, over=None)
        if R.random() < .4:
            c.update(thigh=k, shin=k)
        if L['hair'] not in ('buzz', 'hat') and not L['elder']:
            L['hair'] = ch(['buzz', 'short'])
    elif g == 'wrapper':
        k = ch(LM.WAX); t = k if R.random() < .6 else ch(LM.WAX)
        L['outfit'] = 'robe'
        c.update(over=k, thigh=k, shin=k, top=t, sleeve=t, fore=skin, shoe=ch([LM.SHOES[0], LM.SHOES[2]]))
        if R.random() < .7:
            L['hair'] = 'gele'; c['hair'] = k if R.random() < .7 else ch(LM.WAX)
        elif not L['elder']:
            L['hair'] = ch(['curly', 'bun'])
    elif g == 'kilt':
        k = ch(LM.TARTANS); t = blouse if R.random() < .5 else ch(LM.JACKETS[:2])
        L['outfit'] = 'skirt'
        c.update(over=k, top=t, sleeve=t, fore=t, thigh=skin, shin=ch(LM.SOCKS), shoe=LM.SHOES[0], extra=ch(LM.SPORRANS))
        if L['hair'] != 'buzz' and not L['elder']:
            L['hair'] = 'short'


def look():
    L = {}
    L['kid'] = R.random() < 1 / 9
    L['elder'] = not L['kid'] and R.random() < 1 / 7
    skin = LM.SKINS[wpick(LM.FOLK_SKIN[FOLK])]
    if L['elder']:
        hc = LM.HAIRS[6 + (R.random() < 0.4)]
    else:
        k = wpick(LM.FOLK_HAIR[FOLK][:6])
        hc = LM.HAIRS[k]
    o = wpick(OUTFIT[WARM])
    L['outfit'] = ['tee', 'long', 'coat', 'dress', 'skirt', 'shorts'][o]
    hs = wpick(HAIR_SKIRT if L['outfit'] in ('dress', 'skirt') else HAIR_OTHER)
    L['hair'] = LM.HAIR_STYLES[hs]
    top = R.choice(LM.TOPS)
    bottom = R.choice(LM.BOTTOMS)
    c = dict(thigh=bottom, shin=bottom, top=top, sleeve=top, fore=skin, skin=skin, hair=hc, shoe=R.choice(LM.SHOES), over=None)
    if L['hair'] == 'hat':
        c['hair'] = R.choice(LM.COATS + LM.JACKETS)
    if L['outfit'] == 'long':
        if R.random() < 0.5:
            c['fore'] = top
        else:
            j = R.choice(LM.JACKETS)
            c['top'] = c['sleeve'] = c['fore'] = j
    elif L['outfit'] == 'coat':
        j = R.choice(LM.COATS)
        c['top'] = c['sleeve'] = c['fore'] = c['over'] = j
    elif L['outfit'] in ('dress', 'skirt'):
        c['over'] = top if L['outfit'] == 'dress' else R.choice(LM.SKIRTS)
        legs = R.choice(LM.TIGHTS) if R.random() < (0.8 if WARM == 2 else 0.35) else skin
        c['thigh'] = c['shin'] = legs
    elif L['outfit'] == 'shorts':
        c['shin'] = skin
    a = wpick([48, 12, 14, 10, 8, {0: 8, 1: 4, 2: 12}[WARM]])
    if L['kid']:
        a = 2 if R.random() < 0.4 else 0
    L['acc'] = LM.ACCS[a]
    garb(L, c, skin)
    c['acc'] = R.choice(LM.UMBRELLAS) if L['acc'] == 'umbrella' else R.choice(LM.ACCCOLS)
    L['c'] = c
    L['scale'] = (0.58 + R.random() * 0.14) if L['kid'] else (0.9 + (R.random() + R.random()) * 0.1)
    L['body'] = 'regular' if L['kid'] else LM.TORSOS[wpick([50, 28, 22])]
    return L


def project(p, yaw, cx, cy, s):
    a = math.radians(yaw)
    x = p[0] * math.cos(a) + p[2] * math.sin(a)
    z = -p[0] * math.sin(a) + p[2] * math.cos(a)
    e = math.radians(10)
    y = p[1] * math.cos(e) - z * math.sin(e)
    d = z * math.cos(e) + p[1] * math.sin(e)
    return (cx - x * s, cy - y * s, d)


def lift_mesh(mesh, dy):
    if dy == 0.0:
        return mesh
    m = LM.CMesh() if isinstance(mesh, LM.CMesh) else LM.Mesh(ao=None)
    cols = getattr(mesh, '_cols', None) or mesh.colours()
    for (p, t), f in zip(mesh.v, mesh.flat):
        m.v.append(((p[0], p[1] + dy, p[2]), t))
        m.flat.append(f)
    m.t = list(mesh.t)
    m._cols = cols
    return m


def scale_mesh(mesh, k, about_y):
    m = LM.CMesh() if isinstance(mesh, LM.CMesh) else LM.Mesh(ao=None)
    cols = getattr(mesh, '_cols', None) or mesh.colours()
    for (p, t), f in zip(mesh.v, mesh.flat):
        m.v.append(((p[0] * k, about_y + (p[1] - about_y) * k, p[2] * k), t))
        m.flat.append(f)
    m.t = list(mesh.t)
    m._cols = cols
    return m


import numpy as np
W, H = 1800, 1000
ZB = np.full((H, W), -1e9)
CB = np.zeros((H, W, 3))
CB[:] = (150, 180, 210)


def raster(P, C):
    """P: 3 screen points (x, y, depth), C: 3 colours; z-buffered, gouraud"""
    xs = [p[0] for p in P]; ys = [p[1] for p in P]
    x0, x1 = max(0, int(min(xs))), min(W - 1, int(max(xs)) + 1)
    y0, y1 = max(0, int(min(ys))), min(H - 1, int(max(ys)) + 1)
    if x1 < x0 or y1 < y0:
        return
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = P
    d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if abs(d) < 1e-9:
        return
    X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
    l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d
    l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d
    l3 = 1 - l1 - l2
    m = (l1 >= -1e-4) & (l2 >= -1e-4) & (l3 >= -1e-4)
    z = l1 * az + l2 * bz + l3 * cz
    zb = ZB[y0:y1 + 1, x0:x1 + 1]
    m &= z > zb
    zb[m] = z[m]
    cb = CB[y0:y1 + 1, x0:x1 + 1]
    for k in range(3):
        v = l1 * C[0][k] + l2 * C[1][k] + l3 * C[2][k]
        cb[..., k][m] = v[m]


def draw(dr, parts, yaw, cx, cy, s, polys):
    for mesh, col, kind in parts:
        cols = getattr(mesh, '_cols', None) or mesh.colours()
        for a, b, c in mesh.t:
            P = [project(mesh.v[i][0], yaw, cx, cy, s) for i in (a, b, c)]
            ax, ay = P[1][0] - P[0][0], P[1][1] - P[0][1]
            bx, by = P[2][0] - P[0][0], P[2][1] - P[0][1]
            cr = ax * by - ay * bx
            if kind != 'two' and cr < 0:
                continue
            if kind == 'col':
                C = [tuple(255 * v for v in cols[i]) for i in (a, b, c)] if isinstance(cols[a], tuple) else [tuple(v * cols[i] for v in col) for i in (a, b, c)]
            else:
                C = [tuple(v * cols[i] for v in col) for i in (a, b, c)]
            raster(P, C)


poses = {p[0]: p for p in LM.POSES}
img = Image.new('RGB', (1800, 1000), (150, 180, 210))
dr = ImageDraw.Draw(img)
HEAD = LM.body_head(); FACE = LM.face()
HAIRM = {h: LM.hair(h) for h in LM.HAIR_STYLES}
TORSOM = {t: LM.body_torso(t) for t in LM.TORSOS}
HIPSM = {t: LM.body_hips(t) for t in LM.TORSOS}
SKIRT = LM.body_skirt(); COAT = LM.body_skirt(hem_y=46.0, hem_w=21.6, hem_d=16.6, top_y=70.0)
ROBE = LM.body_robe(); BELL = LM.body_bell(); APRON = LM.apron(); SPORRAN = LM.sporran(); AGAL = LM.agal()
OBI = {t: LM.obi(t) for t in LM.TORSOS}; BRACES = {t: LM.braces(t) for t in LM.TORSOS}; PALLU = {t: LM.pallu(t) for t in LM.TORSOS}
ACCM = {a: LM.acc(a) for a in LM.ACCS[1:]}
ARMS = {nm: LM.right_arm(*arm) for nm, arm in (("hold", LM.ARM_HOLD), ("carry", LM.ARM_CARRY))}
FAR = LM.far_parts(); FARLEGS = [LM.far_legs(3.0), LM.far_legs(20.0)]
WHITE = (255, 255, 255)
TEXTS = []
for k in range(24):
    L = look()
    c = L['c']
    pn = POSE or ('walk%d' % ((k * 5) % 12) if k % 4 else 'stand')
    pk = [p[0] for p in LM.POSES].index(pn)
    lift = 0.0 if pn == 'sit' else -min(v[0][1] for v in LM.pose_meshes(poses[pn])[2].v)
    col = k % 12; row = k // 12
    s = 2.2 * L['scale'] * LM.K
    yaw = [0, 30, -35, 160][k % 4]
    if FARMODE:
        FH, HA, T = FAR
        parts = [(FARLEGS[1 if pn.startswith('walk') and 2 <= int(pn[4:]) % 6 <= 4 else 0], c['thigh'], 'n'), (T, c["top"], "n"), (FH, c["skin"], "n"), (HA, c['hair'], 'n')]
    else:
        T, S, F, SL, SR, FL, FR, HL, HR = LM.pose_meshes(poses[pn])
        arm = LM.ACC_ARM.get(L['acc'])
        if arm:
            SR, FR, HR = ARMS[arm]
        parts = [(T, c['thigh'], 'n'), (S, c['shin'], 'n'), (F, c['shoe'], 'n'), (TORSOM[L['body']], c['top'], 'n'), (HIPSM[L['body']], c['thigh'], 'n'),
                 (SL, c['sleeve'], 'n'), (SR, c['sleeve'], 'n'), (FL, c['fore'], 'n'), (FR, c['fore'], 'n'), (HL, c['skin'], 'n'), (HR, c['skin'], 'n')]
        if c['over'] is not None and L['outfit'] in ('coat', 'dress', 'skirt', 'robe', 'bell'):
            parts.append(({'coat': COAT, 'robe': ROBE, 'bell': BELL}.get(L['outfit'], SKIRT), c['over'], 'two'))
        gx = {'kimono': OBI[L['body']], 'lederhosen': BRACES[L['body']], 'dirndl': APRON, 'sari': PALLU[L['body']], 'kilt': SPORRAN}.get(L.get('garb'))
        if gx is not None:
            parts.append((gx, c['extra'], 'two'))
        hk = LM.KID_HEAD if L['kid'] else 1.0
        head = [(HEAD, c['skin'], 'n'), (FACE, WHITE, 'col'), (HAIRM[L['hair']], c['hair'], 'two')]
        if L['hair'] == 'ghutra':
            head.append((AGAL, (24, 22, 22), 'n'))
        if hk != 1.0:
            head = [(scale_mesh(m, hk, LM.NECK_Y), col_, kd) for m, col_, kd in head]
        parts += head
        if L['acc'] != 'none':
            parts.append((ACCM[L['acc']], c['acc'], 'two' if L['acc'] == 'umbrella' else 'n'))
    parts = [(lift_mesh(m, lift), col_, kd) for m, col_, kd in parts]
    draw(dr, parts, yaw, 80 + col * 148, 440 + row * 480, s, [])
    TEXTS.append(((40 + col * 148, 455 + row * 480), "%s %s %s\n%s" % (L.get('garb') or L['outfit'], L['hair'], L['body'], L['acc']), (20, 20, 30)))
img2 = Image.fromarray(CB.clip(0, 255).astype('uint8'))
d2 = ImageDraw.Draw(img2)
for t in TEXTS:
    d2.text(*t)
img2.save(OUT)
print(OUT)
