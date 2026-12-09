#!/usr/bin/env python3
"""FBI and Secret Service agents (life.md "FBI and Secret Service"; Mario sword fighting the FBI at the Capitol,
FBI and Secret Service looking pedestrians at the government buildings):
  - looksOf: Washington's government district gives garb 8 (Capitol, Mall, Federal Triangle: FBI-heavy) or 9 (the
    White House: Secret Service-heavy); Manhattan, Vienna, the Gulf nothing of the kind;
  - place 8 / 9 (make_test_blob.py --life --looks 2,8 / 2,9): some adults are agents (garb 10 FBI / 11 Secret Service,
    the place's kind the more common one), some are plain tourists, no kid is an agent; places 0 and 3 have none;
  - the fight (place 8): four agents round Mario, a tourist killed by a katana cut beside them: every agent takes up
    the fight (P_FIGHT), the other tourists run; Mario standing still: at most 2 strike at once, every wind-up lasts
    >= 20 frames before the swing (the whoosh sounds), a strike that lands costs exactly 1 wedge and Mario blinks
    (no second hit while he does); a katana cut kills an agent (the agent kill counter);
  - fair: a simple katana bot (walk at the nearest agent, cut when near) beats a fresh group of 4 losing at most 3
    wedges (the numbers are printed: wedges, frames);
  - screenshots OUTDIR/fbi_*.png.
usage: test_fbi.py ROM [OUTDIR]"""
import math
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E  # noqa: E402
from e64lib import H, T  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else os.path.join(E.OUT, "tests", "fbi")
os.makedirs(out, exist_ok=True)
res = E.Result("fbi")
P_STAND, P_FLEE, P_DEAD, P_DOWN, P_FIGHT = 2, 7, 8, 9, 10
G_FBI, G_SS = 10, 11
KATANA = 1
FR_CLOSE, FR_WIND, FR_SWING = 1, 2, 3
# struct Person (e64_life.c, MIPS alignment): mode 0, kid 8, yaw 16, timer 18, garb 22, x/y/z 24/28/32, hp 116,
# fightArm 172, fightRole 173, fightT 174, fightCool 176
O_HP, O_ARM, O_ROLE = 116, 172, 173
# struct MarioState: invincTimer 0x26, faceAngle 0x2C, pos 0x3C, forwardVel 0x54, health 0xAE, hurtCounter 0xB2
M_INV, M_FACE, M_POS, M_HEALTH, M_HURT = 0x26, 0x2E, 0x3C, 0xAE, 0xB2
SND_SABRE_EV = 0x98 + 2 * 4      # gE64Sound.evCount[E64_DUEL_SABRE]


def life(h):
    b = h.syms["gE64Life"]
    v = lambda o: h.s32(b + o)
    return dict(hits=v(0x88), kills=v(0x8C), starts=v(0x100), fighting=v(0x104), strikers=v(0x108),
                maxStrikers=v(0x10C), windups=v(0x110), swings=v(0x114), marioHits=v(0x118), misses=v(0x11C),
                agentKills=v(0x120), minWindup=v(0x124), blocks=v(0x128))


def people(h):
    b = h.syms["gE64Life"]
    at, size, n = h.u32(b + 0x78), h.u16(b + 0x7C), h.u16(b + 0x7E)
    outp = []
    for k in range(n):
        a = at + k * size
        if h.u8(a):
            outp.append(dict(k=k, a=a, mode=h.u8(a), kid=h.u8(a + 8), garb=h.u8(a + 22), x=h.f32(a + 24),
                             y=h.f32(a + 28), z=h.f32(a + 32), hp=h.u8(a + O_HP), arm=h.u8(a + O_ARM),
                             role=h.u8(a + O_ROLE)))
    return outp


def person(h, k):
    for p in people(h):
        if p["k"] == k:
            return p
    return dict(k=k, mode=0, arm=0, role=0, x=0.0, z=0.0, garb=0)


def mario(h):
    ms = h.syms["gMarioStates"]
    return dict(x=h.f32(ms + M_POS), y=h.f32(ms + M_POS + 4), z=h.f32(ms + M_POS + 8), health=h.s16(ms + M_HEALTH),
                inv=h.s16(ms + M_INV), hurt=h.u8(ms + M_HURT), yaw=h.s16(ms + M_FACE))


def heal(h):
    ms = h.syms["gMarioStates"]
    h.w16(ms + M_HEALTH, 0x880)
    h.w8(ms + M_HURT, 0)


AGENT_HP = 5


def place(h, p, x, z, y=0.0, hp=3):
    """a person standing still at (x, z), full of life (test_runover.py's)"""
    a = p["a"]
    h.w8(a, P_STAND)
    h.w8(a + 7, 0)
    h.w16(a + 18, 30000)
    h.wf32(a + 24, x)
    h.wf32(a + 32, z)
    h.wf32(a + 28, y)
    h.wf32(a + 104, y)
    h.wf32(a + 108, y)
    h.w8(a + 116, hp)
    h.w8(a + 117, 0)
    h.w8(a + 118, 1)
    h.wf32(a + 124, 0.0)
    h.wf32(a + 128, 0.0)
    h.wf32(a + 56, 0.0)
    h.wf32(a + 60, 0.0)
    h.w8(a + O_ARM, 0)


def face_to(h, p, x, z):
    h.w16(p["a"] + 16, int(math.atan2(x - p["x"], z - p["z"]) / math.pi * 0x8000) & 0xFFFF)


def katana_req(h, x, y, z, r=40.0):
    b = h.syms["gE64Life"]
    for i, v in enumerate((x, y + 80.0, z)):
        h.wf32(b + 0xA0 + 4 * i, v)
    h.wf32(b + 0xB8, r)
    h.w32(b + 0xC0, 0)
    h.w32(b + 0xC4, KATANA)
    h.w32(b + 0x9C, 1)


def select_weapon(h, w):
    b = h.syms["gE64Weapons"]
    for _ in range(4):
        if h.s32(b) == w:
            break
        yield from T.tap(h, H.R_DPAD, 2, 3)
    yield 24


def setup_group(h, n_agents=4, ring=480.0, garb=G_FBI):
    """n agents in a ring round Mario (plain adults made agents if the map has too few), one tourist beside him, one
    further out, the rest parked far away; returns (agents, tourist, onlooker)"""
    m = mario(h)
    ps = [p for p in people(h) if not p["kid"] and p["mode"] not in (P_DEAD, P_DOWN)]
    agents = [p for p in ps if p["garb"] in (G_FBI, G_SS)][:n_agents]
    plain = [p for p in ps if p["garb"] not in (G_FBI, G_SS)]
    while len(agents) < n_agents and plain:
        p = plain.pop()
        h.w8(p["a"] + 22, garb)
        agents.append(p)
    tourist, onlooker = plain[0], plain[1]
    used = {p["k"] for p in agents} | {tourist["k"], onlooker["k"]}
    for i, p in enumerate(people(h)):
        if p["k"] not in used and p["mode"] != P_DEAD:
            place(h, p, m["x"] - 5000.0 - 150 * i, m["z"] - 5000.0, m["y"])
    for i, p in enumerate(agents):
        a = 2 * math.pi * i / len(agents) + 0.4
        place(h, p, m["x"] + math.sin(a) * ring, m["z"] + math.cos(a) * ring, m["y"], hp=AGENT_HP)
    yaw = m["yaw"] / 32768 * math.pi
    place(h, tourist, m["x"] + math.sin(yaw) * 160, m["z"] + math.cos(yaw) * 160, m["y"])
    place(h, onlooker, m["x"] - math.sin(yaw) * 700, m["z"] - math.cos(yaw) * 700, m["y"])
    return [p["k"] for p in agents], tourist["k"], onlooker["k"]


def census(g):
    def script(h):
        yield from E.boot_to_map(h, None, res)
        yield 60
        ps = people(h)
        adults = [p for p in ps if not p["kid"]]
        fbi = [p for p in ps if p["garb"] == G_FBI]
        ss = [p for p in ps if p["garb"] == G_SS]
        res.check("place %d: townspeople" % g, len(adults) >= 6, "%d people, %d adults" % (len(ps), len(adults)))
        if g in (8, 9):
            res.check("place %d: agents among the people" % g, len(fbi) + len(ss) >= 2,
                      "FBI %d, Secret Service %d of %d" % (len(fbi), len(ss), len(ps)))
            res.check("place %d: plain tourists too" % g, len(adults) - len(fbi) - len(ss) >= 2, "")
            res.check("place %d: no kid is an agent" % g, not [p for p in fbi + ss if p["kid"]], "")
        else:
            res.check("place %d: no agents" % g, not fbi and not ss, "FBI %d, Secret Service %d" % (len(fbi), len(ss)))
        return fbi, ss
    return script


# the place's mix over several boots would need several emulators: the first boot's people are what we see
def place_script(g):
    def script(h):
        fbi, ss = yield from census(g)(h)
        if g == 9:
            res.check("place 9 (the White House): more Secret Service than FBI", len(ss) >= len(fbi),
                      "FBI %d, Secret Service %d" % (len(fbi), len(ss)))
        if g in (8, 9):
            # the look: the agents lined up before Mario, then turned away (the FBI letters on the back)
            m = mario(h)
            yaw = m["yaw"] / 32768 * math.pi
            fx, fz, rx, rz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
            row = (ss + fbi if g == 9 else fbi + ss)[:5]
            for turn, name in ((0x8000, "front"), (0, "back")):
                for _ in range(12):
                    for i, p in enumerate(row):
                        s = (i - (len(row) - 1) / 2) * 110
                        place(h, p, m["x"] + fx * 520 + rx * s, m["z"] + fz * 520 + rz * s, m["y"])
                        h.w16(p["a"] + 16, (m["yaw"] + turn) & 0xFFFF)
                    yield 2
                h.screenshot(os.path.join(out, "fbi_place%d_%s.png" % (g, name)))
        yield 20
        res.check("place %d: runs on" % g, E.in_level(h), "")
    return script


def fight_script(h):
    yield from census(8)(h)
    heal(h)
    agents, tourist, onlooker = setup_group(h)
    yield 6
    m = mario(h)
    t = person(h, tourist)
    l0 = life(h)
    # 1. a katana cut kills the tourist beside Mario: the agents come for him, the others run
    katana_req(h, t["x"], t["y"], t["z"])
    yield 8
    l1 = life(h)
    res.check("1: the tourist killed (a katana cut)", person(h, tourist)["mode"] == P_DEAD, "mode %d" % person(h, tourist)["mode"])
    modes = [person(h, k)["mode"] for k in agents]
    res.check("1: every agent takes up the fight", all(md == P_FIGHT for md in modes) and l1["starts"] >= l0["starts"] + 4,
              "modes %s starts %d -> %d" % (modes, l0["starts"], l1["starts"]))
    res.check("1: a plain onlooker runs", person(h, onlooker)["mode"] == P_FLEE, "mode %d" % person(h, onlooker)["mode"])
    # 2. Mario stands still: the agents take turns, wind up (>= 20 frames), swing; a hit costs one wedge
    wind = {k: 0 for k in agents}
    winds, maxs, hits = [], 0, []
    snd0 = h.u16(h.syms["gE64Sound"] + SND_SABRE_EV)
    shot_wind = shot_hit = False
    h0 = mario(h)["health"]
    inv_hits = 0
    for f in range(1400):
        yield 1
        L = life(h)
        maxs = max(maxs, L["strikers"])
        for k in agents:
            p = person(h, k)
            if p["arm"] == 1:
                wind[k] += 1
                if wind[k] == 22 and not shot_wind:
                    h.screenshot(os.path.join(out, "fbi_windup.png"))
                    shot_wind = True
            elif p["arm"] == 2 and wind[k] > 0:
                winds.append(wind[k])
                wind[k] = 0
            elif p["arm"] == 0:
                wind[k] = 0
        mm = mario(h)
        if L["marioHits"] > len(hits) + l1["marioHits"]:
            hits.append((f, mm["inv"]))
            if not shot_hit:
                h.screenshot(os.path.join(out, "fbi_hit.png"))
                shot_hit = True
        if len(hits) >= 2:
            break
    yield 40
    mm = mario(h)
    L = life(h)
    snd1 = h.u16(h.syms["gE64Sound"] + SND_SABRE_EV)
    res.check("2: strikes come (Mario standing still)", L["swings"] > l1["swings"] and len(hits) >= 1,
              "swings %d hits %d" % (L["swings"] - l1["swings"], len(hits)))
    res.check("2: at most 2 agents close in / strike at once", maxs <= 2 and L["maxStrikers"] <= 2,
              "max %d (counter %d)" % (maxs, L["maxStrikers"]))
    res.check("2: every swing telegraphed by a wind-up of 20+ frames", winds and min(winds) >= 20 and L["minWindup"] >= 20,
              "wind-ups (game frames) %s, min counter %d" % (winds, L["minWindup"]))
    res.check("2: the whoosh sounds with each swing", snd1 - snd0 >= L["swings"] - l1["swings"] - 1 and snd1 > snd0,
              "sabre events %d -> %d for %d swings" % (snd0, snd1, L["swings"] - l1["swings"]))
    lost = (h0 - mm["health"]) / 0x100
    res.check("2: each hit costs exactly one wedge", len(hits) >= 1 and abs(lost - len(hits)) < 0.01,
              "health %#x -> %#x (%.2f wedges) for %d hits" % (h0, mm["health"], lost, len(hits)))
    res.check("2: Mario blinks after a hit (invulnerable)", hits and all(inv > 0 for _, inv in hits), str(hits))
    if len(hits) >= 2:
        res.check("2: no second hit while he blinks", hits[1][0] - hits[0][0] >= 60, "frames %d, %d" % (hits[0][0], hits[1][0]))
    # 3. a katana cut on an agent kills it
    heal(h)
    k = agents[0]
    p = person(h, k)
    h.w8(p["a"] + O_ROLE, FR_WIND)      # (open: winding up -- ready, it might parry)
    katana_req(h, p["x"], p["y"], p["z"])
    yield 12
    p = person(h, k)
    res.check("3: the first katana cut staggers an agent (tougher than a tourist)", p["mode"] != P_DEAD and p["hp"] == AGENT_HP - 3,
              "mode %d hp %d" % (p["mode"], p["hp"]))
    if p["mode"] == P_FIGHT:
        h.w8(p["a"] + O_ROLE, FR_WIND)
    katana_req(h, p["x"], p["y"], p["z"])
    yield 8
    L2 = life(h)
    res.check("3: the second katana cut kills it", person(h, k)["mode"] == P_DEAD and L2["agentKills"] == L["agentKills"] + 1,
              "mode %d agent kills %d -> %d" % (person(h, k)["mode"], L["agentKills"], L2["agentKills"]))
    yield 30
    res.check("3: runs on", E.in_level(h), "")


def bot_script(h):
    """a fresh group of 4 and Mario with the katana (the real weapon): walk at the nearest agent, cut when near"""
    yield from census(8)(h)
    yield from select_weapon(h, KATANA)
    heal(h)
    agents, tourist, onlooker = setup_group(h, ring=520.0)
    yield 6
    t = person(h, tourist)
    katana_req(h, t["x"], t["y"], t["z"])     # (the provocation)
    yield 8
    l0 = life(h)
    h0 = mario(h)["health"]
    f = 0
    shots = 0
    for f in range(2400):
        alive = [person(h, k) for k in agents]
        alive = [p for p in alive if p["mode"] not in (0, P_DEAD)]
        if not alive:
            break
        mm = mario(h)
        near = min(alive, key=lambda p: math.hypot(p["x"] - mm["x"], p["z"] - mm["z"]))
        d = math.hypot(near["x"] - mm["x"], near["z"] - mm["z"])
        stick = T.stick_towards(h, near["x"], near["z"], 80 if d > 170 else 30)
        if d < 190 and (f % 4) < 2:
            h.press(H.B, stick)
        else:
            h.press(0, stick)
        yield 2
        if f % 30 == 0:
            print("BOT f %d d %.0f hp %d agents %s" % (f, d, mario(h)["health"] >> 8,
                  [(p["mode"], p["role"], p["arm"], p["hp"]) for p in alive]), flush=True)
        if shots < 3 and d < 260 and f % 40 == 0:
            h.screenshot(os.path.join(out, "fbi_bot_%d.png" % shots))
            shots += 1
        if mario(h)["health"] < 0x200:
            break
    h.release()
    yield 30
    L = life(h)
    lost = (h0 - mario(h)["health"]) / 0x100
    killed = L["agentKills"] - l0["agentKills"]
    print("DIFFICULTY katana bot vs 4 agents: %d killed in %d game frames, %d wedges lost (%d hits, %d swings, %d misses, %d parries)"
          % (killed, 2 * f, round(lost), L["marioHits"] - l0["marioHits"], L["swings"] - l0["swings"], L["misses"] - l0["misses"],
             L["blocks"] - l0["blocks"]), flush=True)
    res.check("4: the agents parry some cuts", L["blocks"] > l0["blocks"], "%d parries" % (L["blocks"] - l0["blocks"]))
    res.check("4: the katana bot beats a group of 4", killed >= 4, "%d killed" % killed)
    res.check("4: ... losing at most 3 wedges", lost <= 3.01, "%.2f wedges" % lost)
    res.check("4: runs on", E.in_level(h), "")


def looks_of_check():
    js = ("import { looksOf } from './web/js/n64/life.js';"
          "const q = (lat, lon, country) => looksOf({ lat, lon, country }).garb;"
          "console.log(JSON.stringify([q(38.8897, -77.0092, 'us'), q(38.8977, -77.0365, 'us'), q(38.8895, -77.035, 'us'),"
          " q(38.8933, -77.028, 'us'), q(40.758, -73.985, 'us'), q(48.2085, 16.373, 'eu'), q(25.2, 55.27, 'mena')]));")
    try:
        r = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, timeout=60)
        got = [int(v) for v in r.stdout.strip().split("\n")[-1].strip("[]").split(",")]
    except Exception as e:  # noqa
        res.check("looksOf: Washington's government district", False, repr(e))
        return
    res.check("looksOf: the Capitol 8, the White House 9, the Mall 8, the Federal Triangle 8", got[:4] == [8, 9, 8, 8], str(got[:4]))
    res.check("looksOf: Manhattan, Vienna, Dubai: no agents", got[4] not in (8, 9) and got[5] not in (8, 9) and got[6] not in (8, 9),
              str(got[4:]))


PARTS = {"8": place_script(8), "9": place_script(9), "0": place_script(0), "3": place_script(3),
         "fight": fight_script, "bot": bot_script}
if "--part" in sys.argv:
    part = sys.argv[sys.argv.index("--part") + 1]
    g = 8 if part in ("fight", "bot") else int(part)
    life_rom = os.path.join(out, "e64_test_fbi%d.z64" % g)
    if not os.path.exists(life_rom) or os.path.getmtime(life_rom) < os.path.getmtime(rom):   # (a new base: a new ROM)
        subprocess.check_call([sys.executable, os.path.join(HERE, "make_test_blob.py"), rom, life_rom + ".tmp%d" % os.getpid(),
                               "--life", "--looks", "%d,%d" % (2 if g in (8, 9, 0) else 7, g)], stdout=subprocess.DEVNULL)
        os.replace(life_rom + ".tmp%d" % os.getpid(), life_rom)
    E.run(life_rom, PARTS[part], save_dir=os.path.join(out, "save_" + part))
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
looks_of_check()
fails = [] if res.ok() else ["looksOf"]
# (one emulator a process, one at a time: the box's emulator slots are shared)
for part in ("8", "9", "0", "3", "fight", "bot"):
    pr = subprocess.run([sys.executable, os.path.abspath(__file__), rom, out, "--part", part],
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for line in pr.stdout.splitlines():
        if line.startswith(("PASS", "FAIL", "DIFFICULTY", "the script raised")) and not line.startswith("BOT"):
            print("[%s] %s" % (part, line), flush=True)
    if pr.returncode:
        fails.append(part)
print("RESULT", "FAIL" if fails else "PASS")
sys.exit(1 if fails else 0)
