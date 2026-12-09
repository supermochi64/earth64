#!/usr/bin/env python3
"""An average player fights Moloch (base/src/earth64/e64t_boss.c) with real inputs only, and says how it went.

   play_moloch.py ROM OUT [--profile average|masher] [--seed N] [--runs N] [--jobs J] [--tries T] [--check]

It enters the temple (test_temple_moloch.py's enter()), jumps to the pit with the debug warp (bits 8-11 of
gE64Temple.test: a shortcut to get there), then plays from the pit's entrance like a player: walks in, watches the
awakening, fights. From then on: the pad only -- no health writes, no test bits, no set_pos, no teleports.

Its eyes are game memory, but late and coarse like a person's:
  - every decision is made from the state ~10 game frames old (a ring buffer of snapshots; the delay drifts 8..12);
    motion that is steady (a ring running out, a fireball flying) is extrapolated to now, the way a player reads it;
    the onset of anything (a tell, a charge, a mark on the floor, the furnace opening) is seen only that late
  - hazards are judged by what is DRAWN (the flame sprite's size, the ring's band), not by the hit boxes
  - no frame-perfect input: A held 5-9 frames, B 3, the stick turns at most ~35 deg a frame, the jump's timing has a
    random error (--seed), and the bot learns a tell's length only by having seen it (the first is a guess)
average: keeps ~9.5 m off the idol and circles; backs off the slam's impact, jumps the rings as they arrive, keeps
         out of the drawn fire (landed fireballs, where flying ones will land, column marks and pillars), sidesteps a
         charge across its line, runs in when the furnace opens and punches it; picks up hearts / coins when hurt.
masher:  runs at the idol mashing B (and A now and then); jumps a ring only when it is right at him, runs sideways
         when it charges; never heals on purpose.

A death in the pit reloads the room (the idol back at full life): the try is lost; with --tries > 1 it walks in again.
Per run it logs: win / loss per try, deaths, the fight's time, the wedges (health >> 8) at the end, every hit taken
(its cause: ring / slam / charge / bulk / fireball / column / rain, the boss's action, the distance to what was drawn),
every stagger window (how long, whether Mario got there, hits landed), the phase timeline, every attack's wind-up as
the game ran it. OUT/play_moloch.json (all runs) and OUT/run_<profile>_<seed>.json.

--runs N runs seeds seed..seed+N-1 as separate emulators, --jobs at once. --check adds the suite's pass / fail checks
(test_moloch_bot.py uses them): see checks() below.
"""
import argparse
import json
import math
import os
import random
import struct
import subprocess
import sys
import time
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))

# ------------------------------------------------------------------------------------------------ the game's numbers
A_WALK, A_SLAM_UP, A_SLAM_DOWN, A_STAGGER, A_BREATH_IN, A_BREATH, A_SUMMON, A_CHARGE_PREP, A_CHARGE, A_STUN, A_HIT, \
    A_ROAR, A_FURY = range(13)
ANAME = "walk slam_up slam_down stagger breath_in breath summon charge_prep charge stun hit roar fury".split()
B_ASLEEP, B_INTRO, B_P1, B_P2, B_P3, B_DYING, B_DEAD = range(7)
BS = 1.35
IMPACT = 380.0 * BS             # a slam's impact point in front of the idol
IMPACT_R = 320.0                # ... hurts within this
CHARGE_R = 300.0 * BS           # a charge hurts within this of the idol's middle
BULK_R = 240.0 * BS             # touching the idol
FLAME_R = 25.0                  # the red flame sprite's half size at scale 1 (actors/flame: +-25)
LEVEL_TEMPLE = 24
BRAZIERS = ((-800, -600), (800, -600), (-800, 600), (800, 600))   # (t_layout.h T_PIT_BRAZIER*)
M = "gMarioStates"
ACT_FLAG_AIR, ACT_FLAG_INVULNERABLE, ACT_FLAG_ATTACKING = 0x800, 0x20000, 0x800000
ACT_HARD_BACKWARD_AIR_KB, ACT_BACKWARD_AIR_KB = 0x010208B3, 0x010208B0
BURNING = {0x010208B4, 0x010208B5, 0x00020449}
DEATHS = {0x00021311, 0x00021312, 0x00021313, 0x00021314, 0x00021315, 0x00021316, 0x00021317, 0x300032C7, 0x300032C4}
KB = {ACT_HARD_BACKWARD_AIR_KB, ACT_BACKWARD_AIR_KB, 0x00020460, 0x00020462, 0x00020461, 0x00020463, 0x0002020F, 0x00020466,
      0x00020467, 0x00020464, 0x00020465} | BURNING
OBJ_SIZE, N_OBJS = 0x260, 240
PAD_A, PAD_B = 0x80, 0x40


def parse():
    p = argparse.ArgumentParser()
    p.add_argument("rom")
    p.add_argument("out")
    p.add_argument("--profile", default="average", choices=("average", "masher"))
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--runs", type=int, default=1)
    p.add_argument("--jobs", type=int, default=4)
    p.add_argument("--tries", type=int, default=2)
    p.add_argument("--check", action="store_true")
    p.add_argument("--child", action="store_true")
    p.add_argument("--trace", action="store_true")
    p.add_argument("--max-frames", type=int, default=9000, help="game frames per try before it counts as a timeout")
    return p.parse_args()


# ------------------------------------------------------------------------------------------------ the eyes
class Mem:
    """one frame's view of a block of RDRAM (the harness's words are little-endian u32s)"""

    def __init__(self, h, base, size):
        a = base & 0x7FFFFF
        self.buf, self.base = bytes(h.rdram[a:a + size]), base

    def u32(self, a):
        return struct.unpack_from("<I", self.buf, a - self.base)[0]

    def s32(self, a):
        return struct.unpack_from("<i", self.buf, a - self.base)[0]

    def f32(self, a):
        return struct.unpack("<f", self.buf[a - self.base:a - self.base + 4])[0]

    def s16(self, a):
        w = self.u32(a & ~3)
        v = (w >> 16) if not (a & 2) else (w & 0xFFFF)
        return v - 0x10000 if v & 0x8000 else v


def snapshot(h, sy):
    """everything the bot or the log may look at, this frame"""
    m, t = sy[M], sy["gE64Temple"]
    s = dict(f=h.u32(sy["gGlobalTimer"]))
    s["pos"] = [h.f32(m + 0x3C + 4 * i) for i in range(3)]
    s["vel"] = [h.f32(m + 0x48 + 4 * i) for i in range(3)]
    s["act"] = h.u32(m + 0x0C)
    s["hp"] = h.s16(m + 0xAE)
    s["inv"] = h.s16(m + 0x26)
    s["hurt"] = h.u8(m + 0xB2)
    s["coins"] = h.s16(m + 0xA8)
    s["fwd"] = h.f32(m + 0x54)
    s["area"] = h.s32(t + 0x04)
    s["phase"] = h.s32(t + 0x3C)
    s["bhp"] = h.s32(t + 0x40)
    s["bact"] = h.s32(t + 0x44)
    s["btime"] = h.s32(t + 0x48)
    s["boss"] = [h.f32(t + 0x4C + 4 * i) for i in range(3)]
    s["frames"] = h.s32(t + 0x64)
    s["weak"] = [h.f32(t + 0x68 + 4 * i) for i in range(3)]
    s["stag"] = h.s32(t + 0x74)
    s["hits"] = h.s32(t + 0x78)
    s["mode"] = h.s16(sy["sCurrPlayMode"])
    bo = h.u32(sy["sB"])
    s["byaw"] = h.s16(bo + 0xD6) if bo >> 24 == 0x80 else 0
    pool = Mem(h, sy["gObjectPool"], OBJ_SIZE * N_OBJS)
    fires, waves, picks = [], [], []
    for i in range(N_OBJS):
        o = sy["gObjectPool"] + i * OBJ_SIZE
        if not pool.s16(o + 0x74) & 1:
            continue
        b = pool.u32(o + 0x20C)
        if b == sy["bhvE64tFire"]:
            fires.append(dict(id=o, kind=pool.s32(o + 0xFC), x=pool.f32(o + 0xA0), y=pool.f32(o + 0xA4), z=pool.f32(o + 0xA8),
                              vx=pool.f32(o + 0xAC), vy=pool.f32(o + 0xB0), vz=pool.f32(o + 0xB4), a=pool.s32(o + 0x14C),
                              t=pool.s32(o + 0x154), sc=pool.f32(o + 0x2C), intang=pool.s32(o + 0x9C),
                              hr=pool.f32(o + 0x1F8), hh=pool.f32(o + 0x1FC)))
        elif b == sy["bhvE64tWave"]:
            waves.append(dict(id=o, x=pool.f32(o + 0xA0), y=pool.f32(o + 0xA4), z=pool.f32(o + 0xA8), t=pool.s32(o + 0x154),
                              v=pool.f32(o + 0x10C), a=pool.s32(o + 0x14C)))
        elif b in sy["_picks"]:
            picks.append(dict(id=o, kind=sy["_picks"][b], x=pool.f32(o + 0xA0), y=pool.f32(o + 0xA4), z=pool.f32(o + 0xA8)))
    s["fires"], s["waves"], s["picks"] = fires, waves, picks
    return s


def wedges(hp):
    return max(0, hp) >> 8


def d2(a, b):
    return math.hypot(a[0] - b[0], a[2] - b[2])


def fwd(yaw):
    a = yaw / 32768.0 * math.pi
    return math.sin(a), math.cos(a)


# ------------------------------------------------------------------------------------------------ the hands
class Pad:
    """a person's thumbs: buttons held for whole frames, the stick turned and pushed with some lag"""

    def __init__(self, rng):
        self.rng = rng
        self.ang, self.mag = 0.0, 0.0
        self.hold = {PAD_A: 0, PAD_B: 0}
        self.cool = {PAD_A: 0, PAD_B: 0}

    def press(self, btn, lo, hi, cool):
        if self.hold[btn] == 0 and self.cool[btn] == 0:
            self.hold[btn] = self.rng.randint(lo, hi)
            self.cool[btn] = self.hold[btn] + cool
            return True
        return False

    def frame(self, want_ang, want_mag, cam_yaw):
        """-> (keys, stick) for this frame: want_ang the world direction (radians, atan2(dx, dz)), want_mag 0..1"""
        turn = math.radians(35)
        if want_mag > 0.05:
            da = (want_ang - self.ang + math.pi) % (2 * math.pi) - math.pi
            if self.mag < 0.1:
                self.ang = want_ang          # (from rest the thumb goes straight there)
            else:
                self.ang += max(-turn, min(turn, da))
        self.mag += max(-0.34, min(0.34, want_mag - self.mag))
        keys = 0
        for b in (PAD_A, PAD_B):
            if self.hold[b] > 0:
                keys |= b
                self.hold[b] -= 1
            if self.cool[b] > 0:
                self.cool[b] -= 1
        rel = self.ang - cam_yaw / 65536.0 * 2 * math.pi
        mag = 80 * max(0.0, min(1.0, self.mag))
        stick = (int(math.sin(rel) * mag), int(-math.cos(rel) * mag)) if mag > 4 else (0, 0)
        return keys, stick


# ------------------------------------------------------------------------------------------------ the player
class Player:
    def __init__(self, profile, rng):
        self.profile, self.rng = profile, rng
        self.pad = Pad(rng)
        self.delay = 10.0
        self.orbit = 1 if rng.random() < 0.5 else -1
        self.learn = {}             # what it has seen: tell lengths per (phase, action), ring speeds per phase
        self.seen_start = {}        # (perceived) the frame an action began
        self.last_pact = None
        self.vrings = []            # rings it expects (from a slam it saw coming), not yet seen
        self.jump_err = {}          # a ring's own timing error (frames)
        self.punch_t = 0
        self.side = 0               # the side it sidesteps a charge to (kept for the whole charge)

    # -- perception
    def perceive(self, buf):
        self.delay += self.rng.uniform(-0.6, 0.6)
        self.delay = max(8.0, min(12.0, self.delay))
        k = int(round(self.delay))
        return buf[-1 - k] if len(buf) > k else buf[0], k

    def note(self, P, k):
        """learn tells and speeds from what it sees (late, but durations are right)"""
        key = (P["phase"], P["bact"])
        if self.last_pact != key:
            if self.last_pact is not None and self.last_pact in self.seen_start:
                dur = P["f"] - self.seen_start[self.last_pact]
                if self.last_pact[1] in (A_SLAM_UP, A_BREATH_IN, A_CHARGE_PREP) and 5 < dur < 120:
                    self.learn[self.last_pact] = dur
            self.seen_start[key] = P["f"] - P["btime"]      # (the timer says how long it has run)
            self.last_pact = key
        for w in P["waves"]:
            ph = P["phase"]
            self.learn[("v", ph)] = max(self.learn.get(("v", ph), 0.0), w["v"])

    # -- the hazards, as the player believes they are NOW
    def rings(self, P, k, now):
        out = []
        for w in P["waves"]:
            if w["a"] != 0:
                continue
            r = 60.0 + (w["t"] + k) * w["v"]
            out.append(((w["x"], w["z"]), r, w["v"], w["id"]))
        # the slam it saw coming: a ring it expects from the impact (until the real one is seen)
        keep = []
        for (c, t0, v, vid) in self.vrings:
            if any(abs(w["x"] - c[0]) < 80 and abs(w["z"] - c[1]) < 80 for w in P["waves"]) or now - t0 > 90:
                continue
            keep.append((c, t0, v, vid))
            if now >= t0:
                out.append((c, 60.0 + (now - t0) * v, v, vid))
        self.vrings = keep
        return out

    def fire_spots(self, P, k):
        """(x, z, radius, frames until it burns) of what is drawn: landed fireballs, where flying ones will land,
        column marks (a pillar will rise there) and pillars"""
        out = []
        for f in P["fires"]:
            if f["kind"] == 2:
                continue
            sc = max(f["sc"], 0.2)
            if f["kind"] == 0 and f["a"] == 0:
                # flying: where it lands (its arc, as the eye follows it)
                x, y, z, vy = f["x"] + f["vx"] * k, f["y"], f["z"] + f["vz"] * k, f["vy"]
                for _ in range(k):
                    y += vy
                    vy -= 1.2
                n = 0
                while y > 0 and n < 80:
                    x += f["vx"]
                    z += f["vz"]
                    y += vy
                    vy -= 1.2
                    n += 1
                if n < 40:
                    out.append((x, z, FLAME_R * 3.2 + 60, n))
            elif f["kind"] == 0:
                if f["t"] + k < 66:
                    out.append((f["x"], f["z"], FLAME_R * sc + 50, 0))
            else:
                # a mark grows into a pillar: drawn up to 25 x 8 = 200 wide
                out.append((f["x"], f["z"], FLAME_R * 8 + 70, 0))
        return out

    # -- the decision
    def act(self, buf, now_s):
        P, k = self.perceive(buf)
        self.note(P, k)
        prof = self.profile
        me = now_s["pos"]                     # (its own Mario: the player is steering him, he knows where he is)
        vel = now_s["vel"]
        onground = not (now_s["act"] & ACT_FLAG_AIR)
        B, yaw = P["boss"], P["byaw"]
        fx, fz = fwd(yaw)
        dB = d2(me, B)
        ph, ba, bt = P["phase"], P["bact"], P["btime"]
        now = now_s["f"]
        goal, mag = None, 1.0
        rep = [0.0, 0.0]
        jump = False
        punch = False

        def toward(p, dist_keep=None):
            dx, dz = p[0] - me[0], p[1] - me[2]
            n = math.hypot(dx, dz) or 1.0
            return dx / n, dz / n, n

        # the slam it sees coming: it expects the ring at the impact
        if ba in (A_SLAM_UP, A_SLAM_DOWN) and prof == "average":
            L = self.learn.get((ph, A_SLAM_UP), 20)
            left = (L - bt) + 5 if ba == A_SLAM_UP else 5 - bt
            t0 = P["f"] + left + k - k      # (real frame of the impact: perceived frame + what is left)
            c = (B[0] + fx * IMPACT, B[2] + fz * IMPACT)
            v = self.learn.get(("v", ph), self.learn.get(("v", ph - 1), 24.0))
            if not any(abs(vc[0][0] - c[0]) < 120 and abs(vc[0][1] - c[1]) < 120 for vc in self.vrings) and left >= -2:
                self.vrings.append((c, t0, v, ("v", t0)))
        rings = self.rings(P, k, now)

        # ---------------- the masher
        if prof == "masher":
            if P["stag"]:
                tgt = (P["weak"][0], P["weak"][2])
            else:
                tgt = (B[0], B[2])
            ux, uz, n = toward(tgt)
            if ba in (A_CHARGE_PREP, A_CHARGE) and n < 1400:
                lat = (me[0] - B[0]) * fz - (me[2] - B[2]) * fx
                s = 1 if lat >= 0 else -1
                ux, uz = fz * s, -fx * s
            if n < 420 and self.rng.random() < 0.5:
                self.pad.press(PAD_B, 2, 3, 2)
            if self.rng.random() < 0.02:
                self.pad.press(PAD_A, 3, 8, 10)
            for (c, r, v, _) in rings:
                dd = math.hypot(me[0] - c[0], me[2] - c[1])
                if 0 < dd - r < 110 and onground:
                    self.pad.press(PAD_A, 4, 8, 6)
            return self.pad.frame(math.atan2(ux, uz), 1.0, now_s["camyaw"])

        # ---------------- the average player
        # where it wants to be
        wounded = wedges(now_s["hp"]) <= 5 or (wedges(now_s["hp"]) <= 6 and ph == B_P3)
        calm = ba in (A_WALK, A_HIT, A_FURY, A_ROAR) or (ba == A_BREATH and dB < 1300)
        pick = None
        if now_s["picks"] and wedges(now_s["hp"]) < 8 and (wounded or calm) and not P["stag"]:
            pick = min(now_s["picks"], key=lambda p: math.hypot(p["x"] - me[0], p["z"] - me[2]))
            if math.hypot(pick["x"] - B[0], pick["z"] - B[2]) < BULK_R + 120 or not (wounded or calm):
                pick = None
        if P["stag"] and ph >= B_P1:
            # the furnace is open: in, and punch it
            wx, wz = P["weak"][0], P["weak"][2]
            # (from its front side, the way Mario comes: a point 90 short of the furnace)
            ox, oz = me[0] - wx + fx * 150, me[2] - wz + fz * 150
            on = math.hypot(ox, oz) or 1.0
            stand = (wx + ox / on * 90, wz + oz / on * 90)
            ux, uz, n = toward(stand)
            dw = math.hypot(wx - me[0], wz - me[2])
            goal, mag = (ux, uz), 1.0 if n > 200 else 0.6
            if dw < 175 and onground:
                punch = True
            if n < 50:
                mag = 0.0
        elif pick is not None:
            ux, uz, n = toward((pick["x"], pick["z"]))
            if pick["kind"] == "heart" and n < 70:
                # (a heart heals while he runs through it: back and forth)
                self.heart_flip = getattr(self, "heart_flip", 0) + 1
                a = (self.heart_flip // 25) * 2.4
                ux, uz = math.sin(a), math.cos(a)
            goal, mag = (ux, uz), 1.0 if n > 120 else 0.5
            if n < 70 and pick["y"] - me[1] > 120 and onground:
                jump = True
        else:
            # ~9.5 m off, circling; further when a slam is coming at it
            keep = 950.0
            if ba in (A_SLAM_UP, A_SLAM_DOWN):
                keep = 1050.0
            if ba in (A_BREATH_IN, A_BREATH):
                keep = 800.0          # (the breath's fire flies over a near Mario and lands ~19 m out)
            rx, rz = (me[0] - B[0]) / max(dB, 1), (me[2] - B[2]) / max(dB, 1)
            radial = (keep - dB) / 250.0
            radial = max(-1.0, min(1.0, radial))
            tang = 0.75 * self.orbit      # (circling at a run: ready to dodge)
            gx, gz = rx * radial + (-rz) * tang, rz * radial + rx * tang
            # stay off the cavern's wall (and out of its corners: the throne behind the idol's start)
            rc = math.hypot(me[0], me[2])
            if rc > 1700:
                gx -= me[0] / rc * (rc - 1700) / 200.0
                gz -= me[2] / rc * (rc - 1700) / 200.0
                if rc > 1850:
                    self.orbit = -self.orbit if self.rng.random() < 0.02 else self.orbit
            n = math.hypot(gx, gz)
            goal = (gx / n, gz / n) if n > 0.05 else None
            mag = min(1.0, max(0.8, n))

        # its body: not into it (unless the furnace is open)
        if not P["stag"] and dB < BULK_R + 160 and ba not in (A_HIT,):
            w = (BULK_R + 160 - dB) / 80.0
            rep[0] += (me[0] - B[0]) / max(dB, 1) * w
            rep[1] += (me[2] - B[2]) / max(dB, 1) * w

        # the slam's impact: straight off it (the arms going up are the cue)
        if ba == A_SLAM_UP and not P["stag"]:
            ix, iz = B[0] + fx * IMPACT, B[2] + fz * IMPACT
            di = math.hypot(me[0] - ix, me[2] - iz)
            if di < IMPACT_R + 200:
                ax, az = (me[0] - ix) / max(di, 1), (me[2] - iz) / max(di, 1)
                if math.hypot(me[0] + ax * 300, me[2] + az * 300) > 2000:
                    # (the wall behind: out of its lane sideways instead)
                    sd = 1 if (me[0] - B[0]) * fz - (me[2] - B[2]) * fx >= 0 else -1
                    ax, az = fz * sd, -fx * sd
                goal, mag = (ax, az), 1.0
                rep = [0.0, 0.0]

        # the throne's block behind the idol's start (solid: no way through)
        if abs(me[0]) < 760 and me[2] < -1150:
            rep[0] += (1 if me[0] >= 0 else -1) * 0.8
            rep[1] += 0.8

        # the braziers (solid, flames on top): round them
        for (x, z) in BRAZIERS:
            dd = math.hypot(me[0] - x, me[2] - z)
            if dd < 400:
                w = (400 - dd) / 90.0
                rep[0] += (me[0] - x) / max(dd, 1) * w
                rep[1] += (me[2] - z) / max(dd, 1) * w

        # the fire it sees: keep out
        for (x, z, R, eta) in self.fire_spots(P, k):
            dd = math.hypot(me[0] - x, me[2] - z)
            if dd < R + 120:
                w = (R + 120 - dd) / 90.0
                rep[0] += (me[0] - x) / max(dd, 1) * w
                rep[1] += (me[2] - z) / max(dd, 1) * w

        # a charge: across its line (the side it is on, or the open side)
        charge = ba in (A_CHARGE_PREP, A_CHARGE)
        if charge:
            Lp = self.learn.get((ph, A_CHARGE_PREP), 24)
            lat = (me[0] - B[0]) * fz - (me[2] - B[2]) * fx
            along = (me[0] - B[0]) * fx + (me[2] - B[2]) * fz
            soon = True     # (it paws the floor: get running across its line now -- Mario needs ~20 frames to reach speed)
            if self.side == 0:
                s = 1 if lat > 0 else -1
                # (towards the pit's open middle when the wall is close on that side)
                ex, ez = me[0] + fz * s * 600, me[2] - fx * s * 600
                if math.hypot(ex, ez) > 1900:
                    s = -s
                self.side = s
            if soon and along > -200 and abs(lat) < CHARGE_R + 450:
                goal, mag = (fz * self.side, -fx * self.side), 1.0
                rep = [rep[0] * 0.3, rep[1] * 0.3]
                self.orbit = -self.side     # (and circle on the same way: (-rz, rx) is -(fz, -fx) in front of it)
        else:
            self.side = 0

        # the rings: jump as each arrives (its own small timing error)
        self.dbg_eta = 99
        self.dbg_rings = len(rings)
        if onground and now_s["act"] not in KB:
            for (c, r, v, rid) in rings:
                dd = math.hypot(me[0] - c[0], me[2] - c[1])
                if dd < r - 75:
                    continue
                rx, rz = (me[0] - c[0]) / max(dd, 1), (me[2] - c[1]) / max(dd, 1)
                closing = v - (vel[0] * rx + vel[2] * rz)
                eta = (dd - 40 - r) / max(closing, 4.0)
                if rid not in self.jump_err:
                    self.jump_err[rid] = self.rng.gauss(0, 1.1)
                lead = max(3.0, min(8.0, 5.0 + self.jump_err[rid]))
                self.dbg_eta = min(getattr(self, "dbg_eta", 99), eta)
                if eta <= lead:
                    jump = True

        # the stick
        if goal is None:
            gx, gz, mag = rep[0], rep[1], min(1.0, math.hypot(*rep))
        else:
            gx, gz = goal[0] * mag + rep[0], goal[1] * mag + rep[1]
            mag = min(1.0, max(mag, math.hypot(gx, gz)))
        ang = math.atan2(gx, gz) if math.hypot(gx, gz) > 0.02 else self.pad.ang
        if jump:
            self.pad.press(PAD_A, 5, 9, 4)
        if punch:
            self.pad.press(PAD_B, 3, 3, 3 + self.rng.randint(0, 3))
        return self.pad.frame(ang, mag if math.hypot(gx, gz) > 0.02 else 0.0, now_s["camyaw"])


# ------------------------------------------------------------------------------------------------ the log
class Log:
    def __init__(self):
        self.tries = []
        self.cur = None

    def start(self, s):
        self.cur = dict(start=s["f"], result=None, hits=[], windows=[], phases=[(0, s["phase"], s["bhp"])], windups=[],
                        hp_start=s["hp"], heals=0, punches_landed=0, chained=0)
        self.tries.append(self.cur)
        self.prev = s
        self.open_w = None
        self.act_start = {}
        self.cols = {}
        self.last_ctrl = s["f"]
        self.pending = []
        self.col_ctx = {}

    def frame(self, s):
        c, p = self.cur, self.prev
        t = s["f"] - c["start"]
        if s["phase"] != p["phase"]:
            c["phases"].append((t, s["phase"], s["bhp"]))
        # Mario back in control (not knocked back / burning, no blink): the clock for "chained" hits
        if s["act"] not in KB and p["act"] in KB:
            self.last_ctrl = s["f"]
        # the hits
        hit = None
        if s["act"] in BURNING and p["act"] not in BURNING:
            best = None
            for f in s["fires"]:
                if f["kind"] == 2 or f["intang"] != 0:
                    continue
                dd = d2(s["pos"], (f["x"], f["y"], f["z"]))
                if best is None or dd < best[0]:
                    best = (dd, f)
            nb = min(math.hypot(s["pos"][0] - x, s["pos"][2] - z) for (x, z) in BRAZIERS)
            if nb < 200 and (best is None or best[0] > nb):
                hit = dict(cause="brazier", dist=round(nb))
            elif best:
                f = best[1]
                kind = "fireball" if f["kind"] == 0 else self.col_ctx.get(f["id"], "rain")
                hit = dict(cause=kind, dist=round(best[0]), drawn_r=round(FLAME_R * f["sc"]), hitbox_r=round(f["hr"]),
                           fire_y=round(f["y"]), flying=f["kind"] == 0 and f["a"] == 0)
            else:
                hit = dict(cause="fire?")
        elif (s["act"] in (ACT_HARD_BACKWARD_AIR_KB, ACT_BACKWARD_AIR_KB) and s["inv"] > p["inv"] + 5 and s["hits"] == p["hits"]
              and (s["hurt"] > 0 or s["hp"] < p["hp"])):
            # (hurt_mario: the knock-back and the blink start together; the furnace's own bounce comes with a hit on it)
            wv = [w for w in s["waves"] if w["a"] == 1 and w["id"] not in [q["id"] for q in p["waves"] if q["a"] == 1]]
            if wv:
                hit = dict(cause="ring", ring_v=round(wv[0]["v"], 1))
            elif p["bact"] == A_SLAM_DOWN or s["bact"] == A_SLAM_DOWN and s["btime"] <= 7:
                hit = dict(cause="slam")
            elif s["bact"] == A_CHARGE or p["bact"] == A_CHARGE:
                hit = dict(cause="charge")
            else:
                hit = dict(cause="bulk")
            hit["dist"] = round(d2(s["pos"], s["boss"]))
        elif s["hp"] < p["hp"] - 0x40 and s["act"] not in BURNING and s["hurt"] == 0 and p["hurt"] == 0:
            hit = dict(cause="other")
        if hit:
            hit.update(t=t, phase=s["phase"], boss=ANAME[s["bact"]] if 0 <= s["bact"] < 13 else s["bact"],
                       hp_before=round(p["hp"] / 256, 2), since_control=s["f"] - self.last_ctrl if p["act"] not in KB else -1,
                       in_recovery=p["act"] in KB)
            # (stacked: while he was still knocked back / burning, or within 10 frames of getting control back)
            hit["chained"] = hit["in_recovery"] or (0 <= hit["since_control"] < 10)
            c["chained"] += 1 if hit["chained"] else 0
            c["hits"].append(hit)
            self.pending = [(hit, p["hp"], s["f"])]     # (an earlier hit's loss stops counting at this one)
        for (hh, hp0, f0) in list(self.pending):
            hh["lost"] = round(max(0, hp0 - min(s["hp"], hp0)) / 256, 2) if s["hp"] > 0 else round(hp0 / 256, 2)
            if s["f"] - f0 > 90:
                self.pending.remove((hh, hp0, f0))
        if s["hp"] > p["hp"] and s["hp"] > 0xFF and p["hp"] > 0xFF:
            c["heals"] += (s["hp"] - p["hp"])
        # the windows
        if s["stag"] and not p["stag"]:
            self.open_w = dict(t=t, phase=s["phase"], kind=ANAME[s["bact"]], hits0=s["hits"], near=False, len=0)
        if self.open_w is not None:
            self.open_w["len"] += 1
            if d2(s["pos"], s["weak"]) < 200:
                self.open_w["near"] = True
            if not s["stag"] or s["phase"] >= B_DYING:
                self.open_w["landed"] = s["hits"] - self.open_w["hits0"]
                c["windows"].append(self.open_w)
                c["punches_landed"] += self.open_w["landed"]
                self.open_w = None
        # the wind-ups, as the game ran them
        if s["bact"] != p["bact"] or s["phase"] != p["phase"]:
            self.act_start[s["bact"]] = s["f"] - s["btime"] + (1 if s["btime"] > 0 else 0)
            if p["bact"] in (A_SLAM_UP, A_BREATH_IN, A_CHARGE_PREP) and p["bact"] in self.act_start:
                dur = s["f"] - self.act_start[p["bact"]]
                extra = 5 if p["bact"] == A_SLAM_UP else 0      # (the fists land on the slam's 5th frame)
                c["windups"].append(dict(attack=ANAME[p["bact"]], phase=p["phase"], frames=dur + extra))
        for f in s["fires"]:
            if f["kind"] != 1:
                continue
            if f["id"] not in self.cols:
                self.cols[f["id"]] = [s["f"] - f["t"], None]
                self.col_ctx[f["id"]] = "column" if s["bact"] == A_SUMMON else "rain"
            if self.cols[f["id"]][1] is None and f["intang"] == 0 and f["hr"] > 0:
                self.cols[f["id"]][1] = s["f"]
                c["windups"].append(dict(attack=self.col_ctx[f["id"]], phase=s["phase"],
                                         frames=self.cols[f["id"]][1] - self.cols[f["id"]][0], hitbox_r=round(f["hr"]),
                                         drawn_r=round(FLAME_R * f["sc"])))
        self.prev = s

    def end(self, s, result):
        c = self.cur
        c["result"] = result
        c["time_s"] = round((s["f"] - c["start"]) / 30.0, 1)
        c["wedges_end"] = wedges(s["hp"]) if result == "win" else 0
        c["hp_end"] = round(s["hp"] / 256, 2) if result == "win" else 0
        c["boss_hp_end"] = s["bhp"]
        c["heals"] = round(c["heals"] / 256, 2)
        if self.open_w is not None:
            self.open_w["landed"] = s["hits"] - self.open_w["hits0"]
            c["windows"].append(self.open_w)


# ------------------------------------------------------------------------------------------------ one run (one emulator)
def child(a):
    sys.path.insert(0, HERE)
    import e64lib as E
    from e64lib import H, T
    # the temple's door on the island (the blob's type-8 object, as test_temple_moloch.py)
    data = open(a.rom, "rb").read()
    bb = next((x for x in (0x00A80000, 0x00A20000, 0x00A00000, 0x00900000) if data[x:x + 4] == b"E64L"), None)
    _, _, _, _, _, objs, nobj = struct.unpack(">IIIIIII", data[bb + 8:bb + 0x24])
    door = next(o for o in (struct.unpack(">HhhhhH", data[bb + (objs & 0xFFFFFF) + 12 * i:bb + (objs & 0xFFFFFF) + 12 * i + 12])
                            for i in range(nobj)) if o[0] == 8)
    _, dx, dy, dz, dyaw, dk = door
    ds, dc = math.sin(dyaw / 32768 * math.pi), math.cos(dyaw / 32768 * math.pi)

    def wait_area(h, ar, frames=900):
        for _ in range(frames):
            yield 1
            if (E.level(h) == LEVEL_TEMPLE and h.s32(h.syms["gE64Temple"] + 4) == ar and h.s32(h.syms["gE64Temple"]) == 1
                    and E.play_mode(h) == 0 and E.action(h) != 0):
                break
        yield 30

    def enter(h):
        """into the temple: Mario walks into the shut door, the lodge's entrance plays (test_temple_moloch.py)"""
        E.set_pos(h, dx + ds * 7 * dk, dy + 30, dz + dc * 7 * dk)
        yield 60
        for _ in range(400):
            h.press(0, E.stick_to(h, dx - ds * 4 * dk, dz - dc * 4 * dk, 50))
            yield 1
            if E.level(h) == LEVEL_TEMPLE:
                break
        h.release()
        yield from wait_area(h, 1)
        for _ in range(500):
            yield 1
            if h.s32(h.syms["gE64Temple"] + 0x10) == 8 and h.s32(h.syms["gE64Temple"] + 0x5C) == 0:
                break
        yield 40
    rng = random.Random(a.seed * 7919 + (0 if a.profile == "average" else 101))
    rec = dict(profile=a.profile, seed=a.seed, tries=[], ok=False)
    log = Log()
    tr = open(os.path.join(a.out, "trace_%s_%d.jsonl" % (a.profile, a.seed)), "w") if a.trace else None

    def script(h):
        sy = dict(h.syms)
        sy["_picks"] = {}

        def pick_bhvs():
            # (SM64's own behaviours live in segment 0x13: an object holds the virtual address)
            seg = h.u32(sy["sSegmentTable"] + 4 * 0x13)
            for name, kind in (("bhvRecoveryHeart", "heart"), ("bhvYellowCoin", "coin"), ("bhvMovingYellowCoin", "coin"),
                               ("bhvSingleCoinGetsSpawned", "coin"), ("bhvMovingBlueCoin", "coin")):
                if name in sy:
                    a = sy[name]
                    sy["_picks"][(0x80000000 | (seg + (a & 0xFFFFFF))) if a >> 24 == 0x13 else a] = kind
        yield from E.boot_to_map(h)
        yield 30
        yield from enter(h)
        h.w8(sy[M] + 0xAD, 9)                 # (lives for the retries: set before the fight, not health)
        h.w32(sy["gE64Temple"] + 0x60, 5 << 8)  # (the debug warp to the pit: a shortcut to get there)
        yield from wait_area(h, 5)
        rec["start_wedges"] = wedges(h.s16(sy[M] + 0xAE))
        pick_bhvs()
        # ---- from here on: the pad only
        for tri in range(a.tries):
            player = Player(a.profile, rng)
            buf = deque(maxlen=40)
            # walk in from the entrance until the idol wakes, then watch the intro
            for _ in range(1800):
                s = snapshot(h, sy)
                if s["phase"] >= B_INTRO:
                    break
                ang = math.atan2(0 - s["pos"][0], -400 - s["pos"][2])
                keys, stick = player.pad.frame(ang, 1.0, T.camera_yaw(h) or 0)
                h.press(keys, stick)
                yield 1
            h.release()
            for _ in range(2400):
                yield 1
                if h.s32(sy["gE64Temple"] + 0x3C) >= B_P1:
                    break
            s = snapshot(h, sy)
            log.start(s)
            result = None
            for f in range(a.max_frames):
                s = snapshot(h, sy)
                s["camyaw"] = T.camera_yaw(h) or 0
                buf.append(s)
                log.frame(s)
                if tr:
                    tr.write(json.dumps(dict(f=f, me=[round(v) for v in s["pos"]], hp=s["hp"], b=ANAME[s["bact"]] if 0 <= s["bact"] < 13 else s["bact"],
                                             bt=s["btime"], boss=[round(v) for v in s["boss"]], ph=s["phase"], bhp=s["bhp"], st=s["stag"],
                                             act=hex(s["act"]), pk=[(p["kind"][0], round(p["x"]), round(p["y"]), round(p["z"])) for p in s["picks"]])) + "\n")
                if s["phase"] >= B_DYING:
                    result = "win"
                    break
                if s["act"] in DEATHS or s["hp"] <= 0xFF or s["mode"] != 0 or s["phase"] == B_ASLEEP:
                    result = "loss"
                    break
                keys, stick = player.act(buf, s)
                if tr:
                    tr.write(json.dumps(dict(k=keys, st=stick, eta=round(getattr(player, "dbg_eta", 99), 1), nr=getattr(player, "dbg_rings", 0))) + "\n")
                h.press(keys, stick)
                yield 1
            h.release()
            log.end(s, result or "timeout")
            print("try %d: %s in %.0f s, %d wedges, boss hp %d, %d hits taken" % (
                tri + 1, log.cur["result"], log.cur["time_s"], log.cur["wedges_end"], s["bhp"], len(log.cur["hits"])), flush=True)
            if result == "win" or result is None:
                break
            # a death: the room reloads, Mario at the arch again, the idol asleep
            for _ in range(1800):
                yield 1
                if (h.s32(sy["gE64Temple"] + 0x3C) == B_ASLEEP and h.s16(sy["sCurrPlayMode"]) == 0
                        and h.u32(sy[M] + 0x0C) not in DEATHS and h.s16(sy[M] + 0xAE) > 0x800):
                    break
            for _ in range(120):
                yield 1
                if not (h.u32(sy[M] + 0x0C) & ACT_FLAG_AIR) and h.u32(sy[M] + 0x0C) not in (0x0000192A, 0x00020467):
                    break
        rec["ok"] = True

    E.run(a.rom, script, save_dir=os.path.join(a.out, "save_%s_%d" % (a.profile, a.seed)), watchdog=60)
    rec["tries"] = log.tries
    json.dump(rec, open(os.path.join(a.out, "run_%s_%d.json" % (a.profile, a.seed)), "w"), indent=1)


# ------------------------------------------------------------------------------------------------ the summary
def summary(runs):
    lines = []
    for r in runs:
        tries = r.get("tries", [])
        res = " ".join("%s%s" % (t["result"], "(%dw)" % t["wedges_end"] if t["result"] == "win" else "(boss %d)" % t.get("boss_hp_end", -1))
                       for t in tries) or "no fight (%s)" % ("ran" if r.get("ok") else "crashed")
        lines.append("%-8s seed %-3d %s" % (r["profile"], r["seed"], res))
        for i, t in enumerate(tries):
            causes = {}
            lost = {}
            for hh in t["hits"]:
                causes[hh["cause"]] = causes.get(hh["cause"], 0) + 1
                lost[hh["cause"]] = round(lost.get(hh["cause"], 0) + hh.get("lost", 0), 2)
            wins = t["windows"]
            lines.append("   try %d: %s, %.0f s, end %s wedges, hits %s (wedges lost %s), chained %d, healed %.1f, windows %d (reached %d, landed %d), phases %s"
                         % (i + 1, t["result"], t["time_s"], t["wedges_end"], causes, lost, t["chained"], t["heals"], len(wins),
                            sum(1 for w in wins if w["near"]), t["punches_landed"], [(p[0], p[1]) for p in t["phases"]]))
    return "\n".join(lines)


def windups(runs):
    w = {}
    for r in runs:
        for t in r.get("tries", []):
            for u in t["windups"]:
                k = (u["attack"], u["phase"])
                w[k] = min(w.get(k, 999), u["frames"])
    return w


def checks(runs, profile):
    """the suite's: the average player wins the first try with more than half his health; every wind-up >= 15 frames;
    no hit stacked on the last one's recovery; no fire hit from further than its drawn flame"""
    out = []
    av = [r for r in runs if r["profile"] == "average"]
    for r in av:
        t = r.get("tries") or [{}]
        first = t[0]
        out.append(("average seed %d: wins the first try with > 4 wedges left" % r["seed"],
                    first.get("result") == "win" and first.get("wedges_end", 0) > 4,
                    "%s, %s wedges, boss hp %s, hits %s" % (first.get("result"), first.get("wedges_end"), first.get("boss_hp_end"),
                                                            [h["cause"] for h in first.get("hits", [])])))
    wu = windups(runs)
    bad = {"%s/%d" % k: v for k, v in wu.items() if v < 15}
    out.append(("every attack's wind-up >= 15 game frames (0.5 s), as the game ran it", wu and not bad,
                "shortest: %s" % {"%s/%d" % k: v for k, v in sorted(wu.items())} if not bad else "too short: %s" % bad))
    ch = [(r["seed"], h["cause"], h["t"]) for r in av for t in r.get("tries", []) for h in t["hits"] if h.get("chained")]
    out.append(("no hit taken during or right after the last hit's knock-back (stacked hits)", not ch, str(ch[:6])))
    far = [(r["seed"], h["cause"], h["dist"], h["drawn_r"]) for r in runs for t in r.get("tries", []) for h in t["hits"]
           if h["cause"] in ("fireball", "column", "rain") and not h.get("flying") and h.get("dist", 0) > h.get("drawn_r", 0) + 90]
    out.append(("no fire burns Mario from beyond its drawn flame (+90 units)", not far, str(far[:6])))
    return out


def main():
    a = parse()
    os.makedirs(a.out, exist_ok=True)
    if a.child:
        child(a)
        return 0
    seeds = list(range(a.seed, a.seed + a.runs))
    procs, runs = [], []
    t0 = time.time()
    pending = list(seeds)
    while pending or procs:
        while pending and len(procs) < a.jobs:
            sd = pending.pop(0)
            env = dict(os.environ)
            if a.runs > 1 or a.check:
                env["M64_WORK"] = os.path.join(os.environ.get("M64_WORK", os.path.join(a.out, "work")), "%s_%d" % (a.profile, sd))
            cmd = [sys.executable, os.path.abspath(__file__), a.rom, a.out, "--child", "--profile", a.profile, "--seed", str(sd),
                   "--tries", str(a.tries), "--max-frames", str(a.max_frames)] + (["--trace"] if a.trace else [])
            lf = open(os.path.join(a.out, "run_%s_%d.log" % (a.profile, sd)), "w")
            procs.append((sd, subprocess.Popen(cmd, stdout=lf, stderr=subprocess.STDOUT, env=env), lf))
        time.sleep(0.5)
        for p in list(procs):
            if p[1].poll() is not None:
                p[2].close()
                procs.remove(p)
                try:
                    runs.append(json.load(open(os.path.join(a.out, "run_%s_%d.json" % (a.profile, p[0])))))
                except (OSError, ValueError):
                    runs.append(dict(profile=a.profile, seed=p[0], tries=[], ok=False))
                print("seed %d done (rc %d, %.0f s)" % (p[0], p[1].returncode, time.time() - t0), flush=True)
    runs.sort(key=lambda r: r["seed"])
    print(summary(runs), flush=True)
    wu = windups(runs)
    print("shortest wind-ups (attack/phase: game frames):", {"%s/%d" % k: v for k, v in sorted(wu.items())}, flush=True)
    path = os.path.join(a.out, "play_moloch.json")
    old = []
    try:
        old = [r for r in json.load(open(path))["runs"] if not (r["profile"] == a.profile and r["seed"] in seeds)]
    except (OSError, ValueError, KeyError):
        pass
    json.dump(dict(runs=old + runs, windups={"%s/%d" % k: v for k, v in wu.items()}), open(path, "w"), indent=1)
    if a.check:
        ok = True
        for what, good, detail in checks(runs, a.profile):
            print("%s %s %s" % ("PASS" if good else "FAIL", what, detail), flush=True)
            ok = ok and bool(good)
        print("RESULT", "PASS" if ok else "FAIL", flush=True)
        return 0 if ok else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
