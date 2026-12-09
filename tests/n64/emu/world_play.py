#!/usr/bin/env python3
"""Seamless worlds (docs/WORLD_STREAMING.md): gameplay across region borders in the emulator.
   python3 tests/n64/emu/world_play.py out/roms/<world>.z64 out/worldtest/<name>

1. coins: Mario touches the nearest yellow coin; gE64World.collected counts it. He is then teleported to the far side
   of the world (its region unloads) and back: the coin must not be there again.
2. car: Mario gets into the nearest car, and the car is carried 80 units a frame high over the city across two
   region borders. He must still drive the same car, the car must keep up with him (no jump), the region it came
   from unloads without taking it along, and after he gets out far away the car stays where it was.
3. death: Mario falls below the death plane; after the death warp the world is back (on, the start frame, surfaces,
   Mario on a floor).
Writes OUT/result.json."""
import os
import sys
import json
import math
from e64lib import *

ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
res = dict(coin={}, car={}, death={}, problems=[])


def problem(msg):
    print("PROBLEM", msg, flush=True)
    res["problems"].append(msg)


def ws(h):
    b = h.syms["gE64World"]
    return dict(on=h.s32(b), fi=h.s32(b + 4), fj=h.s32(b + 8), cx=h.f32(b + 0xC), cz=h.f32(b + 0x10),
                rebases=h.s32(b + 0x14), recentres=h.s32(b + 0x18), surfaces=h.s32(b + 0x24), nodes=h.s32(b + 0x28),
                objects=h.s32(b + 0x2C), collected=h.s32(b + 0x30), dropped=h.s32(b + 0x4C))


def tp_world(h, x, y, z):
    b = h.syms["gE64World"]
    h.wf32(b + 0x40, float(x))
    h.wf32(b + 0x44, float(y))
    h.wf32(b + 0x48, float(z))
    h.w32(b + 0x3C, 1)


def to_world(h, p):
    s = ws(h)
    return (p[0] + s["cx"], p[1], p[2] + s["cz"])


def settle(h, frames=200):
    yield 2
    fl = floor_height(h)
    if fl > NO_FLOOR and mario_pos(h)[1] > fl + 400:  # (a teleport high up: straight onto the floor below)
        mx, _, mz = mario_pos(h)
        set_mario_pos(h, mx, fl + 200, mz)
    for _ in range(frames):
        yield 1
        if action(h) & 0x800 == 0 and floor_height(h) > NO_FLOOR and abs(mario_pos(h)[1] - floor_height(h)) < 5:
            break
    yield 10


def nearest(h, bhv):
    m = mario_pos(h)
    objs = objects(h, bhv)
    objs.sort(key=lambda o: math.hypot(o["pos"][0] - m[0], o["pos"][2] - m[2]))
    return objs[0] if objs else None


def coins(h):
    c = nearest(h, "bhvYellowCoin")
    if c is None:
        problem("coin: no yellow coin in the window")
        return
    wpos = to_world(h, c["pos"])
    s0 = ws(h)
    set_mario_pos(h, c["pos"][0], c["pos"][1] + 30, c["pos"][2])
    yield 20
    s1 = ws(h)
    res["coin"].update(world=[round(v) for v in wpos], collected=s1["collected"] - s0["collected"])
    if s1["collected"] <= s0["collected"]:
        problem("coin: touching it did not count it (collected %d -> %d)" % (s0["collected"], s1["collected"]))
    # far away (its region unloads) and back
    tp_world(h, -wpos[0] if abs(wpos[0]) > 20000 else wpos[0] + (30000 if wpos[0] < 0 else -30000), 20000, wpos[2])
    yield 30
    far = ws(h)
    tp_world(h, wpos[0] + 300, 20000, wpos[2])
    yield 30
    yield from settle(h)
    back = ws(h)
    again = [o for o in objects(h, "bhvYellowCoin")
             if math.hypot(o["pos"][0] + back["cx"] - wpos[0], o["pos"][2] + back["cz"] - wpos[2]) < 40]
    res["coin"].update(regionAway=[far["fi"], far["fj"]], regionBack=[back["fi"], back["fj"]], respawned=len(again))
    print("coin", res["coin"], flush=True)
    if far["fi"] == back["fi"] and far["fj"] == back["fj"]:
        problem("coin: the far teleport did not leave the coin's region")
    if again:
        problem("coin: the collected coin came back after its region reloaded")
    yield from settle(h)


def car(h):
    c = nearest(h, "bhvE64Car")
    if c is None:
        problem("car: no car in the window")
        return
    # next to its door (172 to the side, along its yaw), walk at it until the prompt shows, then B
    cp = c["pos"]
    yaw = h.s32(c["addr"] + 0xD4) / 65536.0 * 2 * math.pi
    for side in (1, -1):
        sx, sz = cp[0] + side * math.cos(yaw) * 172 * 1.6, cp[2] - side * math.sin(yaw) * 172 * 1.6
        yield from teleport(h, sx, cp[1] + 100, sz, settle=40)
        for _ in range(45):
            h.press(0, stick_towards(h, cp[0], cp[2], 40))
            yield 1
            if h.s32(h.syms["gE64Car"] + 0x9C) != 0:
                break
        h.release()
        yield 4
        yield from tap(h, B, 4, 60)
        if h.u32(h.syms["gE64Car"]) == c["addr"] and action(h) == 0x28830178:
            break
    act = action(h)
    gc = h.syms["gE64Car"]
    res["car"]["in"] = hex(act)
    if h.u32(gc) != c["addr"]:
        problem("car: Mario did not get into the car (action %s)" % hex(act))
        return
    s0 = ws(h)
    jumps = 0
    for f in range(260):
        x, y, z = h.f32(gc + 4), h.f32(gc + 8), h.f32(gc + 12)
        h.wf32(gc + 4, x + 80)
        h.wf32(gc + 8, 9000.0)
        for k in range(3):
            h.wf32(gc + 0x10 + 4 * k, 0.0)
        h.wf32(gc + 0x1C, 0.0)
        yield 1
        m = mario_pos(h)
        cx = h.f32(gc + 4)
        if abs(m[0] - cx) > 400:
            jumps += 1
    s1 = ws(h)
    obj = h.u32(gc)
    live = h.s16(c["addr"] + 0x74) & 1
    res["car"].update(rebases=s1["rebases"] - s0["rebases"], sameCar=obj == c["addr"], active=bool(live), action=hex(action(h)),
                      apart=jumps, region=[s1["fi"], s1["fj"]])
    print("car", res["car"], flush=True)
    if s1["rebases"] - s0["rebases"] < 2:
        problem("car: carried 20000 units but only %d rebases" % (s1["rebases"] - s0["rebases"]))
    if obj != c["addr"] or not live:
        problem("car: the car Mario drives was lost in a rebase")
    if jumps:
        problem("car: Mario and the car came apart in %d frames" % jumps)
    # let it fall onto the city, get out, walk off a little: the car stays where it was
    for _ in range(120):
        yield 1
    park = to_world(h, (h.f32(gc + 4), h.f32(gc + 8), h.f32(gc + 12)))
    h.press(Z, (0, 0))
    yield 4
    h.release()
    yield 90
    res["car"]["out"] = hex(action(h))
    still = [o for o in objects(h, "bhvE64Car")
             if math.hypot(o["pos"][0] + ws(h)["cx"] - park[0], o["pos"][2] + ws(h)["cz"] - park[2]) < 600]
    res["car"]["parkedThere"] = len(still)
    print("car out", res["car"]["out"], "parked cars there", len(still), flush=True)
    if not still:
        problem("car: the car was gone after Mario got out")
    yield from settle(h)


def death(h):
    s0 = ws(h)
    hb = blob_header(ROM)
    m = mario_pos(h)
    set_mario_pos(h, m[0], hb.get("deathY", -8000) - 500 if isinstance(hb, dict) else -12000, m[2])
    for _ in range(600):
        yield 1
        if h.s16("sCurrPlayMode") == 0 and action(h) != 0 and ws(h)["recentres"] > s0["recentres"]:
            break
    yield from settle(h, 300)
    s1 = ws(h)
    st = e64_state(h)
    res["death"] = dict(on=s1["on"], region=[s1["fi"], s1["fj"]], recentres=s1["recentres"] - s0["recentres"],
                        surfaces=s1["surfaces"], floor=round(floor_height(h)), mario=[round(v) for v in mario_pos(h)],
                        chunksDrawn=st["chunksDrawn"], dropped=s1["dropped"])
    print("death", res["death"], flush=True)
    if not s1["on"] or s1["surfaces"] == 0:
        problem("death: the world did not come back after the death warp")
    if floor_height(h) < NO_FLOOR:
        problem("death: no floor under Mario after the death warp")
    if st["chunksDrawn"] == 0:
        problem("death: nothing drawn after the death warp")


def script(h):
    yield from boot(h)
    yield 30
    yield from coins(h)
    yield from car(h)
    yield from death(h)
    s = ws(h)
    res["end"] = s
    if s["dropped"]:
        problem("dropped %d" % s["dropped"])
    h.stop()


h = Harness(ROM)
h.watchdog = 120
h.on_stall = dump_state
h.run(script)
json.dump(res, open(os.path.join(OUT, "result.json"), "w"), indent=1)
print("problems:", len(res["problems"]), flush=True)
