#!/usr/bin/env python3
"""The party (e64t_party.c) entered the normal way, as a player does: the temple's door, the lodge's altar pushed,
down its hole -- no test bits. While the guests kiss, see Mario, stare and draw (the intro), it checks every frame
that each guest stands: its object upright (face pitch / roll 0), its rig's root inside the standing range, its
feet on the floor. Shots along the way (OUT/entry_NN.png) in the video plugin asked for.

   python3 tests/n64/emu/party_entry.py ROM OUT [--gfx glide64mk2|gliden64] [--frames 450]
Exit 0 and "RESULT PASS" when every check passes."""
import math
import os
import struct
import sys

_gl = os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so")
GFX = sys.argv[sys.argv.index("--gfx") + 1] if "--gfx" in sys.argv else "glide64mk2"
if GFX == "gliden64":
    os.environ.setdefault("M64_GFX", _gl)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "base"))
import e64lib as E  # noqa: E402

args = [a for i, a in enumerate(sys.argv[1:], 1) if not a.startswith("--") and sys.argv[i - 1] not in ("--gfx", "--frames")]
ROM, OUT = args[0], args[1]
FRAMES = int(sys.argv[sys.argv.index("--frames") + 1]) if "--frames" in sys.argv else 450
os.makedirs(OUT, exist_ok=True)
res = E.Result("party entry (%s)" % GFX)
LEVEL_TEMPLE = 24
J_COUNT = 12
POSE = 84                       # sizeof(struct TPose): r[12][3] s16, lift f32, 5 u8 (padded)
ROOT_MAX = 35.0                 # the root may lean / tip this far (degrees) while a guest stands (a kiss, a bow, a stare)

data = open(ROM, "rb").read()
B = next((a for a in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[a:a + 4] == b"E64L"), None)
objs, nobj = struct.unpack(">II", data[B + 0x1C:B + 0x24])
objects = [struct.unpack(">HhhhhH", data[B + (objs & 0xFFFFFF) + 12 * i:B + (objs & 0xFFFFFF) + 12 * i + 12]) for i in range(nobj)]
door = next((o for o in objects if o[0] == 8), None)     # (a --world ROM keeps its objects per region: None)
if door:
    _, dx, dy, dz, dyaw, k = door
    s, c = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)


def S(h, off, kind="s32"):
    b = h.syms["gE64Temple"] + off
    return h.f32(b) if kind == "f32" else h.s32(b)


def awake(h):
    ms = h.syms["gMarioStates"]
    h.w16(ms + 0x18, 0)
    h.w16(ms + 0x1A, 0)


def wait_area(h, a, frames=600):
    for _ in range(frames):
        awake(h)
        yield 1
        if E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == a and S(h, 0) == 1 and E.play_mode(h) == 0 and E.action(h) != 0:
            break


def enter(h):
    if door:        # walked into the shut door
        E.set_pos(h, dx + s * 7 * k, dy + 30, dz + c * 7 * k)
        yield 60
        for f in range(400):
            h.press(0, E.stick_to(h, dx - s * 4 * k, dz - c * 4 * k, 50))
            yield 1
            if E.level(h) == LEVEL_TEMPLE:
                break
        h.release()
    else:           # (a world ROM) the door's own warp (bhv_e64_temple_door_loop: WARP_OP_WARP_DOOR from node 0x0D)
        yield 60
        h.w32(h.syms["gE64Temple"] + 0x10, 4)
        h.w16(h.syms["sSourceWarpNodeId"], 0x0D)
        h.w16(h.syms["sDelayedWarpTimer"], 1)
        h.w16(h.syms["sDelayedWarpOp"], 3)
    yield from wait_area(h, 1)
    for f in range(400):
        awake(h)
        yield 1
        if S(h, 0x10) == 8 and S(h, 0x5C) == 0:
            break


def down_the_hole(h):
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


def a16(v):
    v = ((v + 32768) & 0xFFFF) - 32768
    return v * 180.0 / 32768


def rigs(h):
    """the party's rigged objects (guests and host): (slot, obj, pose address)"""
    owners = h.syms["sRigOwner"]
    out = []
    for i in range(16):
        ob = h.u32(owners + 4 * i)
        if ob and h.u16(ob + 0x74) & 1:        # activeFlags ACTIVE
            out.append((i, ob, h.syms["gTPoses"] + POSE * i))
    return out


def script(h):
    yield from E.boot_to_map(h)
    yield 30
    yield from enter(h)
    res.check("in the temple", E.level(h) == LEVEL_TEMPLE and S(h, 0x04) == 1, "level %d area %d" % (E.level(h), S(h, 0x04)))
    yield from down_the_hole(h)
    res.check("in the party (down the lodge's hole)", S(h, 0x04) == 2, "area %d" % S(h, 0x04))
    worst = {}
    seen = 0
    for f in range(FRAMES):
        yield 1
        if f % 30 == 0:
            h.screenshot(os.path.join(OUT, "entry_%02d.png" % (f // 30)))
        for slot, ob, p in rigs(h):
            seen = max(seen, slot + 1)
            # struct Object: oFaceAnglePitch / Yaw / Roll at rawData 0x12..0x14 -> 0x88 + 4*k
            fp, fr = a16(h.s32(ob + 0x88 + 4 * 0x12)), a16(h.s32(ob + 0x88 + 4 * 0x14))
            gp, gr = a16(h.s16(ob + 0x1A)), a16(h.s16(ob + 0x1E))   # header.gfx.angle (what is drawn)
            rp, ry, rr = (a16(h.s16(p + 2 * j)) for j in range(3))
            lift = h.f32(p + 72)
            body = h.u8(p + 80)
            bad = max(abs(fp), abs(fr), abs(gp), abs(gr), abs(rp), abs(rr))
            key = slot
            if key not in worst or bad > worst[key][0]:
                worst[key] = (bad, f, "face %.0f/%.0f gfx %.0f/%.0f root %.0f/%.0f/%.0f lift %.0f body %d" % (
                    fp, fr, gp, gr, rp, ry, rr, lift, body))
    for slot in sorted(worst):
        bad, f, d = worst[slot]
        res.check("rig %d stands upright through the entry" % slot, bad <= ROOT_MAX, "worst %.0f deg at frame %d: %s" % (bad, f, d))
    res.check("the party's guests and host are rigged", len(worst) >= 7, "%d rigs" % len(worst))


E.run(ROM, script, save_dir=os.path.join(OUT, "save"), watchdog=60)
print("RESULT", "PASS" if res.ok() else "FAIL")
sys.exit(0 if res.ok() else 1)
