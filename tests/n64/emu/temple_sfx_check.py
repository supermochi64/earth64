#!/usr/bin/env python3
"""The checks of tests/n64/emu/temple_sfx.py on its OUT/temple_sfx.json (also standalone: a report).

   python3 tests/n64/emu/temple_sfx_check.py OUT/temple_sfx.json [--all]   (--all: every request, not only the bad)"""
import json
import sys

BANKS = ["ACTION", "MOVING", "VOICE", "GENERAL", "ENV", "OBJ", "AIR", "MENU", "GENERAL2", "OBJ2"]
START_WITHIN = 4        # frames: a request takes its bank's channel within this
HOLD_MIN = 4            # frames on the channel (or until its notes end by themselves)
GAIN_MIN = 2500         # its notes' peak gain (targetVol, 0..32767) in its first frames
RATIO_MIN = 0.55        # ... against the music's loudest note at the time


class Rep:
    """the analysis: each request's fate"""

    def __init__(self, path):
        d = json.load(open(path))
        self.d = d
        self.rows, self.reqs, self.events, self.names = d["rows"], d["reqs"], d["events"], d["names"]
        self.ev = {}
        for f, n in self.events:
            self.ev.setdefault(n, []).append(f)
        self.asked = set((r[0], r[1]) for r in self.reqs)
        self.fate = [self.judge(r) for r in self.reqs]

    def name(self, bits):
        return self.names.get("%08x" % bits, "%08x" % bits)

    def judge(self, r):
        f, bits = r[0], r[1]
        b, sid = bits >> 28 & 0xF, bits >> 16 & 0xFF
        rows = self.rows
        if not bits & 0x80 and (f - 1, bits) in self.asked:
            # (a continuous sound asked for again: its run is judged at its first request)
            return dict(ok=True, why="", hold=0, gain=0, music=0, cont=True)
        start = None
        for g in range(f, min(len(rows), f + START_WITHIN + 1)):
            if rows[g][4][b] == sid:
                start = g
                break
        if start is None:
            # (who held the channel)
            holder = [rows[g][4][b] for g in range(f, min(len(rows), f + START_WITHIN + 1))]
            return dict(ok=False, why="dropped (bank %s held by %s)" % (BANKS[b], sorted(set(holder))), hold=0, gain=0, music=0)
        hold, end_by = 0, "end"
        for g in range(start, min(len(rows), start + 90)):
            if rows[g][4][b] != sid:
                end_by = "cut by %s" % ("%02X" % rows[g][4][b] if rows[g][4][b] >= 0 else "stop")
                if rows[g][4][b] < 0:
                    end_by = "stopped"
                break
            hold += 1
        win = range(start, min(len(rows), start + max(2, min(hold, 12))))
        gain = max((rows[g][3][b] for g in win), default=0)
        music = max((rows[g][2] for g in win), default=0)
        why = []
        if hold < HOLD_MIN and end_by.startswith("cut"):
            why.append("cut short after %d frames (%s)" % (hold, end_by))
        if gain < GAIN_MIN:
            why.append("too quiet (gain %d)" % gain)
        elif music and gain < RATIO_MIN * music:
            why.append("under the music (gain %d vs music %d)" % (gain, music))
        return dict(ok=not why, why="; ".join(why), hold=hold, end=end_by, gain=gain, music=music, start=start - f)

    def report(self, every=False):
        out = []
        for r, fa in zip(self.reqs, self.fate):
            if every or not fa["ok"]:
                out.append("f%5d %-7s %-34s %-6s d%5d  %s hold %d gain %d music %d %s" % (
                    r[0], r[4], self.name(r[1]), r[2], r[3], "OK " if fa["ok"] else "BAD", fa["hold"], fa["gain"],
                    fa["music"], fa["why"]))
        return out

    def silences(self, a, b, level=600):
        """stretches (frames) where nothing sounds: no music note and no SFX note over `level`"""
        out, run = [], 0
        for g in range(a, b):
            row = self.rows[g]
            loud = max([row[2]] + row[3])
            if loud < level:
                run += 1
            else:
                if run:
                    out.append((g - run, run))
                run = 0
        if run:
            out.append((b - run, run))
        return out


TELL_MIN = 15           # frames: an attack's tell asked for at least this long before it can hurt
SILENCE_MAX = 45        # frames (1.5 s): nothing sounding (no music note, no effect) from the stair to the island
ROAR_MUSIC = 6          # frames: the boss theme playing after the awakening roar
FIGHT = ("intro", "fight", "dying")
# the fight's sounds that must be heard: everything from the idol, the fires and the pit (src obj / global) but its
# footsteps (cut by its own tells, by design) and the menu blips; and Mario's own that carry the fight
NOT_KEY = ("OBJ_BOWSER_WALK", "MENU_", "GENERAL_COIN_SPURT")   # (the blow's coin: its spurt under the blow's own sounds)
MARIO_KEY = ("MARIO_ATTACKED", "GENERAL_SWISH_AIR", "OBJ_POUNDING_CANNON")
# (Mario's own ACTION_HIT_* on a blow: covered by the idol's ACTION_HIT; the katana's HIT_3 is always replaced by its
#  own BOUNCE_OFF_OBJECT, same bank, same frame -- e64_weapons.c kt_on_hit, reported)
A_SLAM_UP, A_SLAM_DOWN, A_BREATH_IN, A_BREATH, A_SUMMON, A_CHARGE_PREP, A_CHARGE, A_STUN = 1, 2, 4, 5, 6, 7, 8, 9


def key(rep, r):
    n = rep.name(r[1])
    if r[2] == "mario":
        return any(n.startswith(k) for k in MARIO_KEY)
    return not any(n.startswith(k) for k in NOT_KEY)


def check(path, res=None):
    """the checks (res: an e64lib Result; without, a report). -> the Rep"""
    rep = Rep(path)
    ok = (lambda what, cond, detail="": res.check(what, cond, detail)) if res else \
        (lambda what, cond, detail="": print("%s %s %s" % ("PASS" if cond else "FAIL", what, detail)) or cond)
    reqs, rows, fate, ev = rep.reqs, rep.rows, rep.fate, rep.ev
    print("events:", rep.events)
    first = lambda n: (ev.get(n) or [None])[0]   # noqa: E731
    seqs = rep.d.get("seqs", {})

    def named(r, *names):
        return rep.name(r[1]) in names

    def find(f0, f1, *names, src=None):
        """the requests of these sounds in frames [f0, f1]"""
        return [(r, fa) for r, fa in zip(reqs, fate) if f0 <= r[0] <= f1 and named(r, *names) and (src is None or r[2] == src)]

    def heard(lst):
        return any(fa["ok"] for _, fa in lst)

    # -- every attack's tell, heard, TELL_MIN frames before it can hurt; its impact heard
    starts, prev = [], None
    for g, row in enumerate(rows):
        a = row[8] if row[0] == "fight" else None
        if a != prev and a in (A_SLAM_UP, A_BREATH_IN, A_SUMMON, A_CHARGE_PREP):
            starts.append((g, a))
        prev = a
    bad, kinds = [], set()
    for g, a in starts:
        nm = {A_SLAM_UP: "slam", A_BREATH_IN: "breath", A_SUMMON: "summon", A_CHARGE_PREP: "charge"}[a]
        tell = find(g - 3, g + 3, {A_SLAM_UP: "OBJ_KING_BOBOMB", A_BREATH_IN: "OBJ_BOWSER_INHALING"}.get(a, "OBJ2_BOWSER_ROAR"))
        if a == A_SLAM_UP:
            imp = find(g, g + 120, "OBJ_THWOMP")[:1]
            hurt = imp[0][0][0] if imp else None
            imp += find(hurt or g, (hurt or g) + 1, "GENERAL2_BOBOMB_EXPLOSION")
        elif a == A_BREATH_IN:
            hurt = next((x for x in range(g, min(len(rows), g + 120)) if rows[x][8] == A_BREATH), None)
            imp = find(hurt or g, (hurt or g) + 4, "AIR_BOWSER_SPIT_FIRE")
        elif a == A_SUMMON:
            imp = find(g, g + 200, "AIR_BOWSER_SPIT_FIRE")[:1]
            hurt = imp[0][0][0] if imp else None
        else:
            hurt = next((x for x in range(g, min(len(rows), g + 120)) if rows[x][8] == A_CHARGE), None)
            stun = next((x for x in range(hurt or g, min(len(rows), (hurt or g) + 90)) if rows[x][8] == A_STUN), None)
            imp = find(stun, stun + 1, "GENERAL2_BOBOMB_EXPLOSION", "OBJ_THWOMP") if stun is not None else [(None, dict(ok=True))]
        kinds.add(nm)
        why = []
        if not tell:
            why.append("no tell")
        elif not heard(tell):
            why.append("tell not heard (%s)" % tell[0][1]["why"])
        elif hurt is None or hurt - tell[0][0][0] < TELL_MIN:
            why.append("tell only %s frames before it hurts" % (None if hurt is None else hurt - tell[0][0][0]))
        if not imp or not heard(imp):
            why.append("impact not heard%s" % (" (%s)" % imp[0][1]["why"] if imp else ""))
        if why:
            bad.append("f%d %s: %s" % (g, nm, "; ".join(why)))
    ok("every attack's tell heard >= %d frames before it hurts, its impact heard (%s)" % (TELL_MIN, ", ".join(sorted(kinds))),
       not bad and len(starts) >= 4 and kinds >= {"slam", "breath", "summon", "charge"}, "; ".join(bad[:6]) or "%d attacks" % len(starts))
    # the fire marks (summoned columns, phase III's rain): a mark's sound, heard, then its eruption, heard
    bad, n = [], 0
    for r, fa in zip(reqs, fate):
        if r[4] != "fight" or not named(r, "OBJ_FLAME_BLOWN") or len(r) < 6:
            continue
        n += 1
        er = [(q, qa) for q, qa in zip(reqs, fate) if q[0] > r[0] and len(q) > 5 and q[5] == r[5] and named(q, "AIR_BOWSER_SPIT_FIRE")][:1]
        if not fa["ok"]:
            bad.append("f%d mark %s" % (r[0], fa["why"]))
        elif not er:
            bad.append("f%d mark: no eruption sound" % r[0])
        elif er[0][0][0] - r[0] < TELL_MIN:
            bad.append("f%d mark only %d frames before its eruption" % (r[0], er[0][0][0] - r[0]))
        elif not (er[0][1]["ok"] or any(rows[x][4][6] == 0 for x in range(er[0][0][0], min(len(rows), er[0][0][0] + 4)))):
            bad.append("f%d eruption not heard" % er[0][0][0])
    ok("every fire mark heard >= %d frames before its eruption, the eruption heard" % TELL_MIN, n > 0 and not bad,
       "; ".join(bad[:6]) or "%d marks" % n)
    # -- every blow on Moloch heard (the hit, then its hurt roar), the clang, Mario hurt
    bad, n = [], 0
    for r, fa in zip(reqs, fate):
        if r[4] != "fight" or r[2] != "obj" or not named(r, "ACTION_HIT"):
            continue
        n += 1
        roar = find(r[0], r[0] + 15, "OBJ2_BOWSER_ROAR", src="obj")
        if not fa["ok"]:
            bad.append("f%d hit %s" % (r[0], fa["why"]))
        if not heard(roar):
            bad.append("f%d hurt roar %s" % (r[0], roar[0][1]["why"] if roar else "not asked for"))
    landed = set(e.split("_")[1] for _, e in rep.events if e.startswith("blow_") and e.endswith("_hit"))
    ok("every blow on Moloch heard, each with his hurt roar (%s)" % ", ".join(sorted(landed)),
       n >= 3 and not bad and {"katana", "shotgun"} <= landed and landed & {"punch", "kick", "pound"},
       "; ".join(bad[:6]) or "%d hits" % n)
    c = first("clang_try")
    cl = find(c, c + 30, "GENERAL_METAL_POUND", "ACTION_METAL_BONK") if c is not None else []
    ok("the clang on the closed bronze heard", heard(cl), "f%s: %s" % (c, ", ".join("%s %s" % (rep.name(r[1]), fa["why"] or "heard")
                                                                       for r, fa in cl) or "no clang asked for"))
    hurt = [(r, fa) for r, fa in find(0, len(rows), "MARIO_ATTACKED") if r[4] in FIGHT]
    ok("Mario's hurt heard", hurt and all(fa["ok"] for _, fa in hurt), "%d, %d heard" % (len(hurt), sum(fa["ok"] for _, fa in hurt)))
    # -- nothing that carries the fight dropped or cut short
    def replaced(r, fa):
        """cut by another sound of the fight that matters (a blade's swing by its clang): a replacement"""
        if "cut by" not in fa.get("end", ""):
            return False
        sid = int(fa["end"].split()[-1], 16)
        return any(q[1] >> 28 == r[1] >> 28 and (q[1] >> 16) & 0xFF == sid and key(rep, q)
                   for q in reqs if r[0] <= q[0] <= r[0] + fa["hold"] + 2)
    def carried(r):
        """dropped, but its moment heard: the same source asked for another sound in another bank in that frame, heard
        (a charge's crash: its THWOMP may yield OBJ to a fire's mark lit that frame, its boom in GENERAL2 sounds)"""
        return len(r) > 5 and any(q[0] == r[0] and len(q) > 5 and q[5] == r[5] and q[1] >> 28 != r[1] >> 28 and qa["ok"]
                                  for q, qa in zip(reqs, fate))
    bad = ["f%d %s %s" % (r[0], rep.name(r[1]), fa["why"]) for r, fa in zip(reqs, fate)
           if r[4] in FIGHT and key(rep, r) and not fa["ok"]
           and (("dropped" in fa["why"] and not carried(r)) or ("cut" in fa["why"] and not replaced(r, fa)))]
    ok("no sound of the fight dropped or cut short (the intro to the tapes)", not bad, "; ".join(bad[:8]))
    # -- no silence over SILENCE_MAX from the stair to the island's end
    a0, a1 = first("stair") or 0, first("end") or len(rows)
    sil = [s_ for s_ in rep.silences(a0, a1) if s_[1] > SILENCE_MAX]
    ok("no silence over %.1f s from the stair to the island" % (SILENCE_MAX / 30.0), not sil, str(sil[:6]))
    # -- the music's cues
    sq = lambda g: rows[g][5] if 0 <= g < len(rows) else -1   # noqa: E731
    if seqs:
        stair = [g for g in range(len(rows)) if rows[g][0] in ("stair", "pit")]
        on = sum(sq(g) == seqs["SEQ_E64_STAIR"] for g in stair)
        ok("the stair's music on the stair and in the pit", stair and on > 0.9 * len(stair), "%d of %d frames" % (on, len(stair)))
        roar = [r for r in reqs if r[4] == "intro" and r[2] == "global" and named(r, "OBJ2_BOWSER_ROAR")][:1]
        at = next((g for g in range(roar[0][0], min(len(rows), roar[0][0] + 60)) if sq(g) == seqs["SEQ_E64_MOLOCH"]), None) if roar else None
        ok("the boss theme with the awakening roar", at is not None and at - roar[0][0] <= ROAR_MUSIC,
           "roar f%s, theme f%s" % (roar[0][0] if roar else None, at))
        p3 = [g for g in range(len(rows)) if rows[g][7] == 4]
        fin = next((g for g in p3 if sq(g) == seqs["SEQ_E64_MOLOCH_FINAL"]), None)
        ok("the final theme in phase III", fin is not None and fin - p3[0] <= 70, "phase III f%s, theme f%s" % (p3[0] if p3 else None, fin))
        fb = first("final_blow")
        vic = next((g for g in range(fb or 0, len(rows)) if sq(g) == seqs["SEQ_EVENT_CUTSCENE_VICTORY"]), None) if fb else None
        ok("the victory sting after the final blow", vic is not None and vic - fb < 300, "blow f%s, sting f%s" % (fb, vic))
        isl = first("island")
        mus = [g for g in range(isl or 0, len(rows)) if rows[g][2] > 600] if isl else []
        ok("music on the island after", isl and len(mus) > 0.7 * (len(rows) - isl), "%d of %d frames" % (len(mus), len(rows) - (isl or 0)))
    for ln in rep.report():
        if any(ln.split()[2] == L for L in FIGHT):
            print(ln)
    return rep


if __name__ == "__main__":
    if "--all" in sys.argv:
        rep = Rep(sys.argv[1])
        for ln in rep.report(True):
            print(ln)
        print("silences > 20 frames:", [s for s in rep.silences(0, len(rep.rows)) if s[1] > 20])
    else:
        check(sys.argv[1])
