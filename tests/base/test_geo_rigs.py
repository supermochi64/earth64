#!/usr/bin/env python3
"""The temple's generated geo layouts (base/tools/temple/build.mjs -> base/src/earth64/temple/t_*.inc.c), read as
text, no emulator:
  - every layout's GEO_OPEN_NODE / GEO_CLOSE_NODE balance (an unclosed node nests the rest of the model under it);
  - a rig with a far version (GEO_ASM(at, e64t_geo_lod) + two GEO_RENDER_RANGE trees): both trees have the same joints
    in the same order at the same depth -- the far fighter moves exactly like the near one.
The far guests once had 8 nodes left open (a `near` strap's costume switch): in a normal walk-in, past 1300 units,
every guest's limbs and body were flung about, while every close shot looked right.

   python3 tests/base/test_geo_rigs.py      Exit 0 and "RESULT PASS" when every check passes."""
import glob
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
fails, checks = 0, 0


def check(name, ok, detail=""):
    global fails, checks
    checks += 1
    fails += 0 if ok else 1
    print("%s %s%s" % ("PASS" if ok else "FAIL", name, (" -- " + detail) if detail else ""))


for path in sorted(glob.glob(os.path.join(ROOT, "base", "src", "earth64", "temple", "t_*.inc.c"))):
    text = open(path).read()
    for m in re.finditer(r"const GeoLayout (\w+)\[\] = \{(.*?)GEO_END\(\)", text, re.S):
        name, body = m.group(1), m.group(2)
        lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
        depth, low = 0, 0
        for ln in lines:
            if ln.startswith("GEO_OPEN_NODE"):
                depth += 1
            elif ln.startswith("GEO_CLOSE_NODE"):
                depth -= 1
                low = min(low, depth)
        check("%s: its nodes open and close in pairs" % name, depth == 0 and low >= 0, "left open %d, lowest %d" % (depth, low))
        if not any(ln.startswith("GEO_ASM(") and "e64t_geo_lod" in ln for ln in lines):
            continue
        # the two trees: each GEO_RENDER_RANGE right after the lod hook's level opens one
        trees, depth, cur, base = [], 0, None, None
        for ln in lines:
            if ln.startswith("GEO_RENDER_RANGE") and cur is None and base is None:
                base = depth
                continue
            if ln.startswith("GEO_OPEN_NODE"):
                depth += 1
                if base is not None and cur is None and depth == base + 1:
                    cur = []
                continue
            if ln.startswith("GEO_CLOSE_NODE"):
                depth -= 1
                if cur is not None and depth == base:
                    trees.append(cur)
                    cur, base = None, None
                continue
            j = re.match(r"GEO_ASM\((\w+), e64t_geo_joint(?:_tr)?\)", ln)
            if j and cur is not None:
                cur.append((j.group(1), depth - base))
        ok = len(trees) == 2 and trees[0] == trees[1]
        diff = ""
        if len(trees) == 2 and not ok:
            k = next((i for i, (a, b) in enumerate(zip(trees[0], trees[1])) if a != b), min(len(trees[0]), len(trees[1])))
            diff = "near %s, far %s at joint %d" % (trees[0][k:k + 2], trees[1][k:k + 2], k)
        check("%s: the far version's joints nest as the near one's" % name, ok,
              diff or "%d trees, %d joints" % (len(trees), len(trees[0]) if trees else 0))

print("%d checks, %d failed" % (checks, fails))
print("RESULT", "PASS" if fails == 0 and checks > 0 else "FAIL")
sys.exit(0 if fails == 0 and checks > 0 else 1)
