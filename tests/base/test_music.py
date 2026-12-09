#!/usr/bin/env python3
"""The level's Music choice (web/js/n64/music.js): every song of the list plays in the level, keeps playing (loops)
and leaves the sound effects working (tests/n64/emu/music_check.py, one emulator per song, one after another).
   python3 tests/base/test_music.py ROM OUT [--shard I/N]     (--shard: only the songs with index % N == I; each
   shard writes OUT/music_shard_I.json)
   python3 tests/base/test_music.py ROM OUT --merge N          (the shards' lines in the song order + RESULT: the same
   output as one whole run; the shards can run side by side)"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
ROM, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
seqs = json.loads(subprocess.run(["node", "-e", "import('./web/js/n64/music.js').then((m) => console.log(JSON.stringify(m.MUSIC)))"],
                                 cwd=ROOT, capture_output=True, text=True, check=True).stdout)
SHARD = MERGE = None
if "--shard" in sys.argv:
    SHARD = tuple(int(v) for v in sys.argv[sys.argv.index("--shard") + 1].split("/"))
if "--merge" in sys.argv:
    MERGE = int(sys.argv[sys.argv.index("--merge") + 1])
if MERGE:
    lines = {}
    for i in range(MERGE):
        try:
            lines.update({int(k): v for k, v in json.load(open(os.path.join(OUT, "music_shard_%d.json" % i))).items()})
        except (OSError, ValueError):
            pass
    ok = len(lines) == len(seqs)
    for i in range(len(seqs)):
        if i in lines:
            print(lines[i][1], flush=True)
            ok &= lines[i][0]
        else:
            print("FAIL %s (seq 0x%02x): its shard did not report" % (seqs[i]["name"], seqs[i]["seq"] or 0x23), flush=True)
    print("RESULT", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)
ok = True
mine = {}
for idx, m in enumerate(seqs):
    if SHARD and idx % SHARD[1] != SHARD[0]:
        continue
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tests/n64/emu/music_check.py"), ROM, OUT, str(m["seq"]), "--secs", "40"],
                       capture_output=True, text=True, timeout=300)
    fails = [ln for ln in r.stdout.splitlines() if ln.startswith("FAIL")]
    good = r.returncode == 0 and "RESULT PASS" in r.stdout
    ok &= good
    line = "%s %s (seq 0x%02x) plays, loops, effects still sound %s" % ("PASS" if good else "FAIL", m["name"], m["seq"] or 0x23,
                                                                     "; ".join(fails)[:200] or r.stderr.strip()[-200:] * (not good))
    print(line, flush=True)
    mine[idx] = (good, line)
if SHARD:
    json.dump(mine, open(os.path.join(OUT, "music_shard_%d.json" % SHARD[0]), "w"))
print("RESULT", "PASS" if ok else "FAIL")
