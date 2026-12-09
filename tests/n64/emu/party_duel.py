#!/usr/bin/env python3
"""The party's duel (e64t_party.c), played start to finish by a scripted player on a map ROM with the lsj_temple door
(out/roms/lsj.z64): the normal way in (the temple door, the lodge's altar pushed, down its hole), the whole intro,
the blade pulled with B, then the couples and the host -- no test bits that change the AI.

   python3 tests/n64/emu/party_duel.py ROM OUT --mode avg|mash

  avg   an average player: reads the fight from RAM but acts on what it saw 10 game frames ago (a human's reaction);
        waits at a distance, gets out of the way of a raised blade, goes in when a fighter is open (recovering from
        his own swing, staggered, kneeling by the fallen, the host after his slam), 2-3 cuts, backs off; picks up the
        fallen guests' coins when nothing threatens. No frame-perfect input. It must win the whole duel with more than
        half of Mario's power left (> 4 of 8 wedges when the host falls).
  mash  a button-masher: holds toward the nearest fighter and presses B every few frames, no defence, no coins.
        It must win (narrowly is fine).
  leap  the average player through the couples, then wary of the host: kept across the room from him with no cuts,
        so he leaps; the leap and its slam must be dodged (the duel is not finished: the run ends after the slam).

Prints the run's numbers (Mario's power at the win, the duel's length, hits taken, by the host) and writes
OUT/party_duel_<mode>.json. Exit 0 and "RESULT PASS" when the checks pass."""
import json
import math
import os
import struct
import sys
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "base"))
ROM, OUT = sys.argv[1], sys.argv[2]
MODE = sys.argv[sys.argv.index("--mode") + 1] if "--mode" in sys.argv else "avg"
# --delay N: N frames more before the pull -- another timing, other dice (the run is deterministic for one timing)
DELAY = int(sys.argv[sys.argv.index("--delay") + 1]) if "--delay" in sys.argv else 0
TAG = MODE + ("_d%d" % DELAY if DELAY else "")
REACT = 10              # the average player's reaction (game frames)
FIGHT_MAX = 9000        # game frames (5 min) for the whole duel
os.makedirs(OUT, exist_ok=True)
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

res = E.Result("party duel (%s)" % TAG)
LEVEL_TEMPLE = 24
P_INTRO, P_WAIT, P_PULL, P_FIGHT, P_FINALE, P_OPEN = range(6)
(G_KISS, G_TURN, G_STAND, G_DRAW, G_RING, G_CIRCLE, G_WINDUP, G_STRIKE, G_RECOVER, G_BLOCK, G_STAGGER, G_HURT,
 G_GRIEF, G_DOWN, G_LEAP, G_SLAM, G_RAGE) = range(17)
NAMES = "kiss turn stand draw ring circle windup strike recover block stagger hurt grief down leap slam rage".split()
WAVE_OF = [0, 0, 1, 1, 1, 1, 2]     # the guests' waves by index (e64t_party.c sDefs); 6 is the host
HOST = 6

data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)
assert door is not None, "the ROM has no temple door (make it from out/scenes/special/little_st_james)"
_, dx, dy, dz, dyaw, k = door
s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def P(h, off):
    return h.s32(h.syms["gTParty"] + off)


def health(h):
    return h.s16(h.syms["gMarioStates"] + 0xAE)


def gframe(h):
    return h.u32(h.syms["gGlobalTimer"])


def bhv_addr(h, name):
    a = h.syms[name]
    if a >= 0x80000000:
        return a
    return ((h.u32(h.syms["sSegmentTable"] + 4 * (a >> 24)) + (a & 0xFFFFFF)) | 0x80000000) & 0xFFFFFFFF


def scan(h, bhv):
    pool = h.syms["gObjectPool"]
    return [pool + 0x260 * i for i in range(240) if h.u16(pool + 0x260 * i + 0x74) & 1 and h.u32(pool + 0x260 * i + 0x20C) == bhv]


def snapshot(h, bg, bc):
    """what a player sees this frame: Mario, the fighters, the coins"""
    x, y, z = E.pos(h)
    guests = {}
    for o in scan(h, bg):
        i = h.s32(o + 0x104)        # oTAux: the guest's index
        if 0 <= i < 7:
            guests[i] = dict(i=i, x=h.f32(o + 0xA0), y=h.f32(o + 0xA4), z=h.f32(o + 0xA8), act=h.s32(o + 0x14C),
                             t=h.s32(o + 0x154), hp=h.s32(o + 0xF8))
    coins = [(h.f32(o + 0xA0), h.f32(o + 0xA8)) for o in scan(h, bc)]
    return dict(tf=gframe(h), x=x, y=y, z=z, hp=health(h), act=E.action(h), phase=P(h, 0), wave=P(h, 8), guests=guests,
                coins=coins, hostHp=P(h, 0x14), hits=P(h, 0x30), wedges=P(h, 0x48))


def wait_area(h, a, frames=600):
    for _ in range(frames):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def enter(h):
    """into the temple: Mario walks into the shut door (as tests/n64/emu/temple_music.py)"""
    E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
    yield 60
    for f in range(400):
        h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
        yield 1
        if E.level(h) == LEVEL_TEMPLE:
            break
    h.release()
    yield from wait_area(h, 1)
    for f in range(400):        # (the lodge's entrance cinematic)
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break


def down_the_hole(h):
    """the lodge's way down, as a player takes it: push the altar east, walk into its hole"""
    gx, gz = S(h, 0x90, "f32"), S(h, 0x98, "f32")
    E.set_pos(h, gx - 180, 0, gz)
    h.w16(h.syms["gMarioStates"] + 0x2E, 0x4000)
    yield 20
    for f in range(400):
        h.press(0, E.stick_to(h, gx + 3000, gz, 80))
        yield 1
        if S(h, 0x28, "f32") >= 170 or S(h, 0x04) != 1:
            break
    h.release()
    yield 60
    for f in range(400):
        x, y, z = E.pos(h)
        if E.level(h) != LEVEL_TEMPLE or S(h, 0x04) != 1:
            break
        h.press(0, E.stick_to(h, gx, gz, 80) if math.hypot(gx - x, gz - z) > 20 else (0, 0))
        yield 1
    h.release()
    for _ in range(600):
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 2 and S(h, 0) == 1:
            break


IN_ROOM = (-1100.0, 950.0, -840.0, 840.0)     # (the party room's floor, the bar's counter at x 1045: e64t_party.c)


TABLES = ((-620, -320), (620, -360), (580, 440), (-540, 240))     # the high tables and their stools (e64t_party.c sTables)


def inside(x, z):
    return IN_ROOM[0] < x < IN_ROOM[1] and IN_ROOM[2] < z < IN_ROOM[3]


STAGE_Z = -560         # (the host's stage, 70 up, from z ~-620: a wall for a runner on the floor)


def clear(x, z, low=True):
    return inside(x, z) and all(math.hypot(x - tx, z - tz) > 200 for tx, tz in TABLES) and (z > STAGE_Z or not low)


def away_from(h, me, threats, sideways=False):
    """the stick out of harm's way: the way (of 16) whose point 300 ahead is in the room and furthest from them"""
    best, bestv = None, -1e9
    low = me["y"] < 35
    for k16 in range(16):
        a = k16 * math.pi / 8
        px, pz = me["x"] + math.sin(a) * 300, me["z"] + math.cos(a) * 300
        if not all(clear(me["x"] + math.sin(a) * r, me["z"] + math.cos(a) * r, low) for r in (80, 160, 300)):
            continue    # (a player does not run into a wall, a table or the stage's front)
        v = min(math.hypot(px - t["x"], pz - t["z"]) for t in threats)
        if sideways:     # (the host's leap: he lands where Mario stood -- any way out, but not past him)
            v = min(v, 600) + 0.1 * v
        if v > bestv:
            best, bestv = (px, pz), v
    if best is None:
        best = (0.0, 0.0)
    return E.stick_to(h, best[0], best[1], 80)


def foes(snap):
    """the fighters Mario is fighting now: the wave's guests standing (the host once he is down off his stage)"""
    out = []
    for g in snap["guests"].values():
        if g["act"] == G_DOWN or WAVE_OF[g["i"]] != snap["wave"]:
            continue
        if g["i"] == HOST and g["act"] in (G_STAND,):
            continue
        out.append(g)
    return out


def dist(a, b):
    return math.hypot(a["x"] - b["x"], a["z"] - b["z"])


def is_open(g):
    a, t = g["act"], g["t"]
    return ((a == G_RECOVER and t <= 34) or (a == G_SLAM and g["i"] == HOST and 4 <= t <= 40) or (a == G_STAGGER and t <= 14)
            or (a == G_GRIEF and t <= 40))


def threat(g, me):
    """a blade coming: raised (the tell), swinging, the host's leap; a parry (its answer follows: get out)"""
    return g["act"] in (G_WINDUP, G_STRIKE, G_LEAP) or (g["act"] == G_BLOCK and dist(me, g) < 320)


def duel(h):
    bg, bc = bhv_addr(h, "bhvE64tGuest"), bhv_addr(h, "bhvSingleCoinGetsSpawned")
    hist = deque(maxlen=64)
    st = dict(mode="wait", target=None, cuts=0, lastB=-99, since=0, flee_until=-1)
    t_fight, last_tf, host_hits, hits0, low = None, -1, 0, P(h, 0x30), health(h)
    leaps, prev_host, slam_hits, host_at = 0, None, 0, None
    log = []
    while True:
        yield 1
        tf = gframe(h)
        if tf == last_tf:
            continue        # (the game runs at 30: every other VI)
        last_tf = tf
        now = snapshot(h, bg, bc)
        hist.append(now)
        low = min(low, now["hp"])
        hg = now["guests"].get(HOST)
        if hg is not None and now["wave"] == 2 and hg["act"] == G_LEAP and prev_host not in (None, G_LEAP) and prev_host != G_STAND:
            leaps += 1
        prev_host = hg["act"] if hg is not None else None
        if now["hits"] > hits0:
            if now["wave"] == 2:
                host_hits += now["hits"] - hits0
                hg = now["guests"].get(HOST)
                if hg is not None and hg["act"] in (G_LEAP, G_SLAM):
                    slam_hits += 1
            ctx = []
            for back in (1, 4, 8, 12, 16, 24):
                old = hist[-1 - back] if len(hist) > back else hist[0]
                ctx.append("-%d: M %x (%.0f %.0f) %s" % (back, old["act"], old["x"], old["z"], " ".join("%d:%s@%d d%.0f" % (g["i"], NAMES[g["act"]], g["t"], dist(old, g)) for g in foes(old))))
            log.append("f%d hit on Mario (wave %d) power %d, Mario %s act %x | %s" % (
                tf - (t_fight or tf), now["wave"], now["hp"] >> 8, st["mode"], now["act"], " | ".join(ctx)))
            hits0 = now["hits"]
        if now["phase"] == P_FIGHT and t_fight is None:
            t_fight = tf
        if now["phase"] >= P_FINALE or E.level(h) != LEVEL_TEMPLE or S(h, 0x04) != 2 or now["phase"] < P_FIGHT or now["hp"] <= 0xFF:
            break
        if tf - t_fight > FIGHT_MAX:
            break
        if (tf - t_fight) % 300 == 0:
            gs = " ".join("%d:%s/%d(%.0f %.0f %.0f)" % (g["i"], NAMES[g["act"]], g["hp"], g["x"], g["y"], g["z"]) for g in sorted(now["guests"].values(), key=lambda g: g["i"]) if WAVE_OF[g["i"]] == now["wave"])
            print("f%d wave %d power %d hits %d host %d Mario (%.0f %.0f %.0f) act %x mode %s | %s" % (
                tf - t_fight, now["wave"], now["hp"] >> 8, now["hits"], now["hostHp"], now["x"], now["y"], now["z"], now["act"],
                st["mode"], gs), flush=True)
        if MODE == "mash":
            fs = foes(now)
            if not fs:
                h.release()
                continue
            t = min(fs, key=lambda g: dist(now, g))
            press = H.B if tf % 4 < 2 else 0
            h.press(press, E.stick_to(h, t["x"], t["z"], 80 if dist(now, t) > 110 else 30))
            continue
        # the average player: decisions on what was on the screen REACT frames ago
        seen = next((sn for sn in reversed(hist) if sn["tf"] <= tf - REACT), hist[0])
        fs = foes(seen)
        me = now        # (where Mario is: the player knows)
        if not fs:
            h.release()
            st["mode"] = "wait"
            continue
        near = [g for g in fs if dist(me, g) < 460]
        danger = [g for g in near if threat(g, me)]
        leap = [g for g in fs if g["act"] == G_LEAP]
        if leap and dist(me, leap[0]) < 1400:
            danger = leap
        if danger:
            st["mode"], st["since"] = "flee", tf      # (and a few frames more once it is over)
            h.press(0, away_from(h, me, danger, sideways=bool(leap)))
            continue
        if st["mode"] == "flee" and tf - st["since"] < 8:
            continue    # (a few frames more out of the way)
        if st["mode"] == "backoff":
            if tf - st["since"] < 14:
                h.press(0, away_from(h, me, fs))
                continue
            st["mode"] = "wait"
        if st["mode"] == "attack":
            t = seen["guests"].get(st["target"])
            still = t is not None and (is_open(t) or t["act"] == G_HURT)    # (reeling from the cuts: go on)
            if t is None or t["act"] == G_DOWN or tf - st["since"] > 75 or (st["cuts"] >= 3 or not still) and tf - st["lastB"] > 10:
                st["mode"], st["since"] = "backoff", tf
                h.release()
                continue
            d = dist(me, t)
            if d > 150:
                h.press(0, E.stick_to(h, t["x"], t["z"], 80))
            elif st["cuts"] < 3 and tf - st["lastB"] >= 8 and still:
                h.press(H.B, E.stick_to(h, t["x"], t["z"], 40))
                st["cuts"] += 1
                st["lastB"] = tf
            elif tf - st["lastB"] >= 2:
                h.press(0, E.stick_to(h, t["x"], t["z"], 20) if d > 120 else (0, 0))
            continue
        host = seen["guests"].get(HOST)
        if seen["wave"] == 2 and host is not None and host["act"] == G_CIRCLE and host_at is None:
            host_at = tf
        if MODE == "leap" and seen["wave"] == 2 and host_at is not None:
            # (--mode leap: wary of the host, kept across the room from him, no cuts -- out there he leaps, and the leap
            #  is dodged like a blow; over after his first slam)
            if leaps >= 1 and host["act"] not in (G_LEAP, G_SLAM) or tf - host_at > 1500:
                break
            st["mode"] = "wait"
            if dist(me, host) < 650:
                h.press(0, away_from(h, me, [host]))
            else:
                h.release()
            continue
        opened = sorted([g for g in fs if is_open(g)], key=lambda g: dist(me, g))
        if opened and dist(me, opened[0]) < 700:
            st.update(mode="attack", target=opened[0]["i"], cuts=0, since=tf)
            h.press(0, E.stick_to(h, opened[0]["x"], opened[0]["z"], 80))
            continue
        # nothing to do: pick up a coin when no fighter is near it, else wait at a distance
        st["mode"] = "wait"
        nearest = min(fs, key=lambda g: dist(me, g))
        safe = [cn for cn in seen["coins"] if min(math.hypot(cn[0] - g["x"], cn[1] - g["z"]) for g in fs) > 300
                and math.hypot(cn[0] - me["x"], cn[1] - me["z"]) < 900 and inside(cn[0], cn[1])]
        if safe and me["hp"] < 0x880:
            cn = min(safe, key=lambda cn: math.hypot(cn[0] - me["x"], cn[1] - me["z"]))
            h.press(0, E.stick_to(h, cn[0], cn[1], 80))
            continue
        d = dist(me, nearest)
        quiet = tf - max(st.get("busy", 0), t_fight)       # (nothing has happened for a while: go to it)
        if any(threat(g, me) or is_open(g) for g in fs):
            st["busy"] = tf
        if d > (520 if quiet < 150 else 260):
            h.press(0, E.stick_to(h, nearest["x"], nearest["z"], 60))
        else:
            h.release()
    h.release()
    return dict(t_fight=t_fight, end=last_tf, host_hits=host_hits, low=low, log=log, leaps=leaps, slam_hits=slam_hits)


result = {}


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple", E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1, "level %d area %d" % (E.level(h), S(h, 0x04)))
    yield from down_the_hole(h)
    res.check("down the lodge's hole into the party", S(h, 0x04) == 2, "area %d" % S(h, 0x04))
    # the intro plays out (Mario held); then the blade waits
    for f in range(3000):
        yield 1
        if P(h, 0) == P_WAIT:
            break
    res.check("the intro ends with the blade waiting", P(h, 0) == P_WAIT, "phase %d" % P(h, 0))
    # walk to the blade, stop, B (a player's pull)
    for f in range(900):
        x, y, z = E.pos(h)
        if math.hypot(x - 0, z - 100) < 50:
            break
        h.press(0, E.stick_to(h, 0, 100, 80 if math.hypot(x, z - 100) > 200 else 40))
        yield 1
    h.release()
    yield 20 + DELAY
    for _ in range(3):
        if P(h, 0) != P_WAIT:
            break
        yield from T.tap(h, H.B, 4, 20)
    for f in range(600):
        yield 1
        if P(h, 0) == P_FIGHT:
            break
    res.check("B at the blade pulls it: the duel starts", P(h, 0) == P_FIGHT, "phase %d" % P(h, 0))
    r = yield from duel(h)
    won = P(h, 0) >= P_FINALE and P(h, 0x10) == 7
    yield 40        # (the last blow's damage drained: Mario is held in the finale)
    hp = health(h)
    secs = (r["end"] - r["t_fight"]) / 30.0 if r["t_fight"] else 0
    result.update(mode=MODE, won=won, power=hp >> 8, health=hp, lowest=r["low"] >> 8, seconds=round(secs, 1),
                  hits=P(h, 0x30), wedges=P(h, 0x48), host_hits=r["host_hits"], kills=P(h, 0x10), host_hp=P(h, 0x14),
                  strikes=P(h, 0x2C), blocks=P(h, 0x24), clashes=P(h, 0x28), phase=P(h, 0), leaps=r["leaps"], slam_hits=r["slam_hits"], log=r["log"])
    print("duel %s: %s in %.1f s, Mario's power %d/8 (lowest %d), hits taken %d (%d wedges), by the host %d; guests' strikes %d, "
          "parries %d, clashes %d, the host's leaps %d, kills %d, host hp %d" % (
              TAG, "WON" if won else "ENDED after the host's leap" if MODE == "leap" else "LOST", secs, hp >> 8, r["low"] >> 8, P(h, 0x30), P(h, 0x48), r["host_hits"],
              P(h, 0x2C), P(h, 0x24), P(h, 0x28), r["leaps"], P(h, 0x10), P(h, 0x14)), flush=True)
    for ln in r["log"]:
        print("  ", ln)
    if MODE != "leap":
        res.check("%s: the duel is won (the couples, then the host)" % MODE, won,
                  "phase %d kills %d host hp %d" % (P(h, 0), P(h, 0x10), P(h, 0x14)))
    if MODE == "avg":
        res.check("avg: Mario keeps more than half his power (> 4 of 8 wedges) at the win", won and hp >> 8 > 4, "power %d/8" % (hp >> 8))
    if MODE == "leap":
        res.check("leap: the host leaps at a Mario keeping away from him and the slam is dodged",
                  r["leaps"] >= 1 and r["slam_hits"] == 0, "leaps %d, hits in a leap / slam %d" % (r["leaps"], r["slam_hits"]))


E.run(ROM, script, save_dir=os.path.join(OUT, "save_%s" % TAG), watchdog=60)
json.dump(result, open(os.path.join(OUT, "party_duel_%s.json" % TAG), "w"), indent=1)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
