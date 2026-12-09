#!/usr/bin/env python3
"""Mario's jet among the townspeople in normal play on a real generated map (life.md "The plane"): film frames of
(A) the jet running people over on the street and (B) its crash blast among them, for review sheets.

   python3 tests/n64/emu/planekill_look.py [OUT] [--rom ROM] [--kills N] [--cam play|cockpit|side]

ROM: a generated map ROM (default: Manhattan midtown from out/scenes/manhattan_midtown through tests/base/gencache.py,
as test_spawn makes it). Everything goes through the pad as a player would press it: Mario stands at the spawn, L
calls the jet; R turns the assist off for the taxiing (no "Blocked ahead" brake, no take-off by itself); A / B hold a
taxi speed of ~24 units a frame (over the kill speed of 12, under the take-off), the stick steers at the nearest
adult ahead (gE64Life's people array, +0x78) until N are dead (gE64Life +0xE8 planeKills) or the time is up. Then
the jet stopped and turned (a crawl) to the densest crowd 3600 .. 5600 away, the take-off run at them, pulled up past
the rotation speed, the assist on in the air (R), a climb to 650 up, the crowd ahead picked again and, once 27
degrees down, the stick fully forward: the assist's 30-degree dive, the crash and its blast (+0xEC blastKills).
(The take-off run often meets a building corner first: a crash on the ground among the people, also a blast.)
--cam: play (default) the chase camera all the way (nothing teleported, no debug camera); cockpit: C-up once the
jet is there (the game's own cockpit view); side: the chase camera, but for each hit a fixed spectator camera
(gE64DebugCam) beside the victim from ~900 units before it until 1.5 s after, and one beside the crowd for the
dive and the blast (the game is the same, only the view differs). Frames: OUT/frames/A_*.png (every game frame
near a target and after each kill), OUT/frames/B_*.png (the dive, the boom), OUT/frames.json (per frame: the jet,
the target, the counters), OUT/sheet_A*.png / sheet_B.png (contact sheets with captions: 10 frames round each kill;
the last of the dive, the boom), OUT/planekill_look.json. `planekill_look.py --sheets OUT` remakes the sheets only.
The video plugin is the harness default (Glide64mk2 + HLE RSP, a common player setup); M64_GFX / M64_CPO=1 choose others.
E64_WATCHDOG (s, default 120): a game that stops drawing for that long is reported (STALL + the threads' state).
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.append(os.path.join(ROOT, "tests", "base"))   # (gencache; appended: e64lib stays this folder's)
argv = sys.argv[1:]


def sheets(out, label):
    """contact sheets of a run's frames (frames.json): OUT/sheet_A1.., sheet_B.png"""
    from PIL import Image, ImageDraw, ImageFont
    meta = json.load(open(os.path.join(out, "frames.json")))
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 15)
        big = ImageFont.truetype("DejaVuSans-Bold.ttf", 20)
    except OSError:
        font = big = ImageFont.load_default()

    def sheet(items, path, title, cols=4, w=400):
        hh = int(w * 0.75)
        img = Image.new("RGB", (cols * w, 34 + (len(items) + cols - 1) // cols * (hh + 22)), (20, 20, 20))
        d = ImageDraw.Draw(img)
        d.text((8, 6), title, fill=(255, 255, 255), font=big)
        for i, (m, cap) in enumerate(items):
            x, y = (i % cols) * w, 34 + (i // cols) * (hh + 22)
            img.paste(Image.open(os.path.join(out, "frames", m["file"])).convert("RGB").resize((w - 4, hh)), (x + 2, y))
            d.text((x + 4, y + hh + 2), cap, fill=(230, 230, 120), font=font)
        img.save(path)
        print("sheet", path, flush=True)
    A = [m for m in meta if m["phase"] == "A"]
    items = []
    for kn, i in enumerate([i for i in range(1, len(A)) if A[i]["planeKills"] > A[i - 1]["planeKills"]][:4]):
        for off in (-4, -2, -1, 0, 1, 3, 6, 10, 16, 24):
            if 0 <= i + off < len(A):
                m = A[i + off]
                items.append((m, "kill %d %+d  %.0f u/f  %s" % (kn + 1, off, m["speed"], m["file"])))
    for part in range(0, len(items), 20):
        sheet(items[part:part + 20], os.path.join(out, "sheet_A%d.png" % (part // 20 + 1)),
              "%s  (A) the jet runs people over: frames round each kill (game frames from the hit)" % label)
    B = [m for m in meta if m["phase"] == "B"]
    items = [(m, "dive %.0f u/f agl %d  %s" % (m["speed"], m["agl"], m["file"])) for m in [m for m in B if m.get("diving")][-4:]]
    for k in (1, 2, 3, 5, 7, 10, 13, 17, 21, 26, 32, 40, 50, 60):
        m = next((x for x in B if x.get("boom") == k), None)
        if m:
            items.append((m, "boom +%d  blast kills %d downs %d  %s" % (k, m["blastKills"], m["blastDowns"], m["file"])))
    if items:
        sheet(items, os.path.join(out, "sheet_B.png"), "%s  (B) the crash among the people: the boom, the blast" % label)


if "--sheets" in argv:
    o = os.path.abspath(argv[argv.index("--sheets") + 1])
    lg = json.load(open(os.path.join(o, "planekill_look.json")))
    sheets(o, "%s, %s, CountPerOp %s, --cam %s" % (lg["rom"], lg["gfx"], lg["cpo"], lg.get("cam", "?")))
    sys.exit(0)


def opt(name, default=None):
    if name in argv:
        i = argv.index(name)
        v = argv[i + 1]
        del argv[i:i + 2]
        return v
    return default


ROM = opt("--rom")
KILLS = int(opt("--kills", "3"))
CAM = opt("--cam", "play")
OUT = os.path.abspath(argv[0] if argv else os.path.join(ROOT, "out", "tests", "planekill_look"))
if ROM is None:
    import gencache
    ROM = os.path.join(ROOT, "out", "roms", "planekill_midtown.z64")
    usa = os.environ["E64_ROM"]
    ok, msg = gencache.rom(os.path.join(ROOT, "out", "scenes", "manhattan_midtown"), ROM, usa)
    if not ok:
        sys.exit("the midtown ROM: %s" % msg)
    sys.argv = [sys.argv[0], ROM]     # (e64lib picks <rom>.elf / the base ELF from the arguments)
FR = os.path.join(OUT, "frames")
os.makedirs(FR, exist_ok=True)
from e64lib import *  # noqa: E402,F401

P_OFF, P_WALK, P_STAND, P_SIT, P_CHAT, P_DODGE, P_HURT, P_FLEE, P_DEAD, P_DOWN = range(10)
MS_NONE, MS_BOARD, MS_FLY, MS_SKYDIVE, MS_BOOM = range(5)
PS_PARKED, PS_GROUND, PS_AIR, PS_COAST = range(4)
MODE = "off walk stand sit chat dodge hurt flee DEAD DOWN".split()
TAXI = 24.0
meta = []       # one entry per saved frame
log = dict(rom=os.path.basename(ROM), gfx=os.path.basename(os.environ.get("M64_GFX", "mupen64plus-video-glide64mk2.so")),
           cpo=os.environ.get("M64_CPO", "default"), cam=CAM, events=[])


def ev(*a):
    s = " ".join(str(x) for x in a)
    print(s, flush=True)
    log["events"].append(s)


def life(h):
    b = h.syms["gE64Life"]
    return dict(people=h.s32(b + 4), kills=h.s32(b + 0x8C), planeHits=h.s32(b + 0xE4), planeKills=h.s32(b + 0xE8),
                blastKills=h.s32(b + 0xEC), blastDowns=h.s32(b + 0xF0), planeFlees=h.s32(b + 0xF4))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    out = []
    for k in range(n):
        a = at + k * size
        m = h.u8(a)
        if m:
            out.append(dict(k=k, mode=m, kid=h.u8(a + 8), x=h.f32(a + 24), y=h.f32(a + 28), z=h.f32(a + 32), hop=h.f32(a + 64)))
    return out


def plane(h):
    b = h.syms["gE64Plane"]
    v = lambda o: tuple(h.f32(b + o + 4 * i) for i in range(3))
    return dict(pos=v(0x04), dir=v(0x10), speed=h.f32(b + 0x1C), throttle=h.f32(b + 0x20), pstate=h.s32(b + 0x2C),
                mstate=h.s32(b + 0x30), agl=h.f32(b + 0x34), assist=h.s32(b + 0x5C), fwd=v(0x80), left=v(0x98),
                room=h.s32(b + 0xB4), booms=h.s32(b + 0xCC), crashes=h.s32(b + 0x48))


def boom(h):
    b = h.syms["gE64Boom"]
    return dict(frames=h.s32(b), at=(h.f32(b + 8), h.f32(b + 12), h.f32(b + 16)), kind=h.s32(b + 0x14))


def game_frame(h):
    t = h.u32("gGlobalTimer")
    for _ in range(6):
        yield 1
        if h.u32("gGlobalTimer") != t:
            return


def rel(p, q):
    """q seen from the jet p: (ahead, to its left, distance, angle off the nose (radians, + = left))"""
    dx, dz = q["x"] - p["pos"][0], q["z"] - p["pos"][2]
    fl = math.hypot(p["fwd"][0], p["fwd"][2]) or 1.0
    fx, fz = p["fwd"][0] / fl, p["fwd"][2] / fl
    ahead, left = dx * fx + dz * fz, dx * fz - dz * fx      # (left = up x fwd: +x for a nose along +z)
    return ahead, left, math.hypot(dx, dz), math.atan2(left, ahead)


def grab(h, phase, n, p, extra):
    path = os.path.join(FR, "%s_%05d.png" % (phase, n))
    h.screenshot(path)
    L = life(h)
    meta.append(dict(file=os.path.basename(path), phase=phase, n=n, speed=round(p["speed"], 1), agl=round(p["agl"]),
                     pstate=p["pstate"], mstate=p["mstate"], **{k: L[k] for k in ("planeKills", "planeHits", "blastKills", "blastDowns")}, **extra))


def spectator(h, cam=None, foc=None, fov=55.0):
    """the fixed spectator camera (--cam side) at cam looking at foc; None: the game's camera again"""
    d = h.syms["gE64DebugCam"]
    if cam is None:
        h.w32(d, 0)
        return
    h.w32(d, 1 | 8)
    for k in range(3):
        h.wf32(d + 4 + 4 * k, float(cam[k]))
        h.wf32(d + 0x10 + 4 * k, float(foc[k]))
    h.wf32(d + 0x1C, fov)


def side_cam(p, q, side=1.0):
    """beside the victim q, off the jet p's track (the side the victim is not on), a little ahead of them"""
    fl = math.hypot(p["fwd"][0], p["fwd"][2]) or 1.0
    fx, fz = p["fwd"][0] / fl, p["fwd"][2] / fl
    lx, lz = fz, -fx                                     # (the jet's left)
    s = -side if rel(p, q)[1] > 0 else side
    cam = (q["x"] + lx * 1250 * s + fx * 650, q["y"] + 380, q["z"] + lz * 1250 * s + fz * 650)
    return cam, (q["x"] - fx * 80, q["y"] + 110, q["z"] - fz * 80)


def steer(h, ang, keys, sy=0):
    sx = max(-80, min(80, int(-ang * 160)))     # (stick right turns right; ang + = target on the left)
    h.press(keys, (sx, sy))


def script(h):
    yield from boot(h)
    yield 150                                   # (the street fills with people)
    L = life(h)
    ms = h.syms["gMarioStates"]
    ev("spawn: mario", [round(h.f32(ms + 0x3C + 4 * i)) for i in range(3)], "people", L["people"], "alive near",
       len(people(h)))
    # ---- the jet: L, as on the pad
    h.press(L_TRIG if "L_TRIG" in globals() else 0x2000)
    yield 4
    h.release()
    for _ in range(120):
        yield from game_frame(h)
        if plane(h)["mstate"] == MS_FLY:
            break
    p = plane(h)
    ev("called: mstate", p["mstate"], "pstate", p["pstate"], "room", p["room"], "pos", [round(v) for v in p["pos"]])
    grab(h, "A", 0, p, dict(note="the jet called"))
    if p["mstate"] != MS_FLY:
        ev("no jet came")
        h.stop()
        return
    yield 20
    if CAM == "cockpit":
        h.press(0x800)          # C-up: the cockpit view
        yield 4
        h.release()
        yield 4
    if p["pstate"] != PS_GROUND:
        ev("the jet came flying (no room on the ground): phase A skipped")
    else:
        # assist off for the taxiing (R, a fresh press)
        h.press(0x1000)
        yield 4
        h.release()
        yield 4
        ev("assist", plane(h)["assist"])
        yield from hunt(h)
    yield from dive(h)
    h.stop()


def hunt(h):
    """phase A: taxi at the adults ahead until KILLS are dead (or ~70 s)"""
    L0 = life(h)
    target, n, after, last_kills, stuck, said, spec = None, 1, 0, L0["planeKills"], 0, None, None
    for f in range(2100):
        yield from game_frame(h)
        p, L = plane(h), life(h)
        if p["mstate"] != MS_FLY or p["pstate"] != PS_GROUND:
            ev("A: the jet left the ground / blew up at frame", f, "mstate", p["mstate"], "pstate", p["pstate"])
            break
        ppl = [q for q in people(h) if q["mode"] not in (P_DEAD, P_DOWN) and not q["kid"]]
        cur = next((q for q in people(h) if target is not None and q["k"] == target), None)
        if cur is not None and cur["mode"] in (P_DEAD, P_DOWN):
            cur = None
        if cur is not None:
            ahead, left, d, ang = rel(p, cur)
            if ahead < -200 or d > 3500:
                cur = None
        if cur is None:
            best = None
            for q in ppl:
                ahead, left, d, ang = rel(p, q)
                if ahead > 150 and d < 3000 and abs(ang) < 1.3:
                    s = d + 900 * abs(ang)
                    if best is None or s < best[0]:
                        best = (s, q)
            if best is None:                     # nobody ahead: the nearest anywhere (a turn on the spot)
                for q in ppl:
                    d = rel(p, q)[2]
                    if d < 4000 and (best is None or d < best[0]):
                        best = (d, q)
            cur = best[1] if best else None
            target = cur["k"] if cur else None
            if cur and cur["k"] != said:
                said = cur["k"]
                ev("A f%d: target %d (%s) at %.0f, %.0f deg" % (f, cur["k"], MODE[cur["mode"]], rel(p, cur)[2],
                                                                math.degrees(rel(p, cur)[3])))
        want = TAXI
        if cur is None:
            h.press(0x80 if p["speed"] < 10 else 0, (60, 0))     # (look for people: a slow turn)
            ang, d = 0.0, 9999.0
        else:
            ahead, left, d, ang = rel(p, cur)
            if abs(ang) > 0.8:
                want = 14.0                     # (a sharp turn: slower)
            keys = 0x80 if p["speed"] < want - 2 else (0x40 if p["speed"] > want + 6 else 0)
            steer(h, ang, keys)
        # stuck against something (a wall, a step): back off by turning hard
        stuck = stuck + 1 if p["speed"] < 2 and p["throttle"] > 0.3 else 0
        if stuck > 45:
            ev("A f%d: stuck, turning" % f)
            for _ in range(20):
                h.press(0x80, (80, 0))
                yield from game_frame(h)
            stuck = 0
        if CAM == "side":
            if spec is None and cur is not None and d < 900 and abs(ang) < 0.5 and after == 0:
                spec = (cur["k"],) + side_cam(p, cur)
                spectator(h, spec[1], spec[2])
            elif spec is not None and after == 0 and L["planeKills"] == last_kills and (target != spec[0] or d > 1500):
                spec = None                     # (missed them: the game's camera again)
                spectator(h)
        if L["planeKills"] > last_kills:
            ev("A f%d: KILL #%d (planeKills %d, hits %d) speed %.1f" % (f, L["planeKills"] - L0["planeKills"], L["planeKills"],
                                                                         L["planeHits"], p["speed"]))
            last_kills = L["planeKills"]
            after = 45
        if after > 0 or d < 1100 or f % 15 == 0:
            vic = cur or {}
            grab(h, "A", n, p, dict(f=f, target=target, dist=round(d), ang=round(math.degrees(ang)),
                                    vmode=MODE[vic["mode"]] if vic else "-", after=after))
            n += 1
        if after > 0:
            after -= 1
            if after == 0 and spec is not None:
                spec = None
                spectator(h)
            if after == 0 and L["planeKills"] - L0["planeKills"] >= KILLS:
                break
    log["A"] = dict(life0=L0, life1=life(h))
    ev("A done:", life(h))


def crowd(h, p, near=None, lo=1200.0, hi=6000.0, cone=1.2):
    """the densest crowd (people within 900 of each other) lo .. hi away within cone radians off the nose (near: the
    one nearest that point instead, for the dive's corrections)"""
    ppl = [q for q in people(h) if q["mode"] not in (P_DEAD, P_OFF)]
    best = None
    for q in ppl:
        ahead, left, d, ang = rel(p, q)
        c = sum(1 for r in ppl if r["mode"] != P_DOWN and math.hypot(r["x"] - q["x"], r["z"] - q["z"]) < 900)
        if near is not None:
            s = -math.hypot(q["x"] - near[0], q["z"] - near[2]) + 150 * c
        elif d < lo or d > hi or abs(ang) > cone:
            continue
        else:
            s = c - abs(ang) * 3.0
        if best is None or s > best[0]:
            best = (s, c, q)
    return best


def tap_r(h, keys=0, stick=(0, 0)):
    """R (the assist on / off), a fresh press, the other keys held on"""
    h.press(keys | 0x1000, stick)
    yield from game_frame(h)
    yield from game_frame(h)
    h.press(keys, stick)
    yield from game_frame(h)


def dive(h):
    """phase B: the jet stopped, turned (a crawl) to the densest crowd 1800 .. 4500 away; the take-off run straight at
    them (assist off: no "Blocked ahead" brake), pulled up past the rotation speed; in the air the assist on again
    and the stick fully forward: the assist's 30-degree dive into the crowd, the crash and its blast. (The street
    canyons are no place for the assisted climb-out: it flew into a skyscraper, see the report.)"""
    p = plane(h)
    ev("B: start: pstate", p["pstate"], "assist", p["assist"], "speed %.1f" % p["speed"])
    n, b0, L0 = 1, p["booms"], life(h)
    if p["assist"]:
        yield from tap_r(h)
    for _ in range(90):                        # (stop)
        p = plane(h)
        if p["speed"] < 1.5:
            break
        h.press(0x40)
        yield from game_frame(h)
    aim, c = None, None
    for f in range(240):                       # (turn on the spot to the crowd)
        p = plane(h)
        c = crowd(h, p, lo=3600, hi=5600, cone=1.0) or crowd(h, p, lo=2200, hi=5600, cone=3.2) or c
        if c is None:
            h.press(0x80 if p["speed"] < 6 else 0, (80, 0))
        else:
            aim = (c[2]["x"], c[2]["y"], c[2]["z"])
            ang = rel(p, c[2])[3]
            if abs(ang) < 0.08:
                break
            h.press(0x80 if p["speed"] < 6 else (0x40 if p["speed"] > 9 else 0), (80 if ang < 0 else -80, 0))
        yield from game_frame(h)
        if f % 8 == 0:
            grab(h, "B", n, p, dict(f=f, note="turn"))
            n += 1
    ev("B: facing the crowd of %s at %s, %.0f away" % (c[1] if c else "-", [round(v) for v in aim] if aim else None,
                                                     rel(plane(h), c[2])[2] if c else -1))
    diving, spec, air, climbed = False, False, 0, False
    for g in range(900):
        p = plane(h)
        if p["mstate"] == MS_BOOM or p["booms"] > b0:
            break
        if c is not None and not diving:
            cc = crowd(h, p, near=aim)
            if cc is not None and math.hypot(cc[2]["x"] - aim[0], cc[2]["z"] - aim[2]) < 700:
                aim = (cc[2]["x"], cc[2]["y"], cc[2]["z"])
        if climbed and not diving:              # (up there: the crowd ahead to dive on)
            ca = crowd(h, p, lo=500, hi=3500, cone=0.7)
            if ca is not None:
                aim = (ca[2]["x"], ca[2]["y"], ca[2]["z"])
        q = dict(x=aim[0], z=aim[2]) if aim else None
        ang = rel(p, q)[3] if q else 0.0
        d = rel(p, q)[2] if q else 9999.0
        if p["pstate"] == PS_GROUND:
            sy = -60 if p["speed"] > 58 else 0  # (pulled back past the rotation speed: off)
            steer(h, ang, 0x80, sy)
        else:
            air += 1
            if air == 4 and not p["assist"]:
                yield from tap_r(h, 0x80)       # (the assist on: the dive held at 30 degrees, no flare when pushed)
            if not climbed and p["agl"] > 650:
                climbed = air
                ev("B g%d: up at agl %.0f, the crowd %.0f away" % (g, p["agl"], d))
            height = p["pos"][1] - aim[1] if aim else 0.0
            # the dive: from 650 up (low over people the jet's hull kills them before the crash: high, the blast
            # does), once they are 27 degrees down (the assist's dive is 30), or 5 s up there without a crowd
            if not diving and climbed and ((aim and math.atan2(height, d) > math.radians(27)) or air - climbed > 150):
                diving = True
                ev("B g%d: DIVE at (%.0f, %.0f, %.0f): %.0f away, agl %.0f, speed %.0f" % (g, aim[0], aim[1], aim[2], d, p["agl"], p["speed"]) if aim else "B: DIVE (no aim)")
            steer(h, ang, 0x80, 80 if diving else (0 if climbed else -45))
        if CAM == "side" and not spec and aim and diving:
            spec = True
            fl = math.hypot(p["fwd"][0], p["fwd"][2]) or 1.0
            fx, fz = p["fwd"][0] / fl, p["fwd"][2] / fl
            spectator(h, (aim[0] + fz * 1900 + fx * 700, aim[1] + 750, aim[2] - fx * 1900 + fz * 700),
                      (aim[0] - fx * 200, aim[1] + 150, aim[2] - fz * 200), 62.0)
        yield from game_frame(h)
        if p["pstate"] != PS_GROUND or d < 2500 or g % 6 == 0:
            grab(h, "B", n, p, dict(g=g, diving=diving, dist=round(d), aim=[round(v) for v in aim] if aim else None))
            n += 1
    h.release()
    B = boom(h)
    near = sorted((round(math.hypot(q["x"] - B["at"][0], q["z"] - B["at"][2])), MODE[q["mode"]] + ("/kid" if q["kid"] else ""))
                  for q in people(h) if q["mode"] != P_OFF)
    ev("B: boom frames", B["frames"], "at", [round(v) for v in B["at"]], "kind", B["kind"], "aim",
       [round(v) for v in aim] if aim else None, "life", life(h), "people from it", near[:10])
    for k in range(75):
        yield from game_frame(h)
        if k < 45 or k % 3 == 0:
            p = plane(h)
            bb = h.syms["gE64Boom"]
            ev("  boom +%d: quads %d gfxFree %d ticks %d" % (k + 1, h.s32(bb + 0x1C), h.s32(bb + 0x24), h.u32(bb + 0x20)))
            grab(h, "B", n, p, dict(boom=k + 1, dead=sum(1 for q in people(h) if q["mode"] == P_DEAD),
                                    down=sum(1 for q in people(h) if q["mode"] == P_DOWN)))
            n += 1
    spectator(h)
    log["B"] = dict(life0=L0, life1=life(h), boom=B)
    ev("B done:", life(h))


h = Harness(ROM)
h.watchdog = int(os.environ.get("E64_WATCHDOG", "120"))
h.on_stall = lambda hh: (ev("STALL at frame %d: the game stopped drawing (crash or hang)" % hh.frame), dump_state(hh))
try:
    h.run(script)
finally:
    json.dump(meta, open(os.path.join(OUT, "frames.json"), "w"), indent=0)
    json.dump(log, open(os.path.join(OUT, "planekill_look.json"), "w"), indent=1)
print("frames", len(meta), "->", FR)
try:
    sheets(OUT, "%s, %s, CountPerOp %s, --cam %s" % (log["rom"], log["gfx"], log["cpo"], CAM))
except Exception as e:  # noqa (the frames stay; the sheets can be made again with --sheets)
    print("no sheets:", repr(e))
