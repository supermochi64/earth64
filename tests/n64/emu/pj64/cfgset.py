#!/usr/bin/env python3
"""cfgset.py CFG "Section|Key|Value" ...   edits Project64's Config/Project64.cfg (an ini file) in place, keeping its
format; Value "-" deletes the key. A missing file is created."""
import os
import re
import sys

path = sys.argv[1]
secs, order, cur = {}, [], None
text = open(path, encoding="utf-8", errors="replace").read() if os.path.exists(path) else ""
for line in text.splitlines():
    m = re.match(r"^\[(.*)\]\s*$", line)
    if m:
        cur = m.group(1)
        if cur not in secs:
            secs[cur] = {}
            order.append(cur)
    elif "=" in line and cur is not None:
        k, v = line.split("=", 1)
        secs[cur][k] = v
for arg in sys.argv[2:]:
    s, k, v = arg.split("|", 2)
    if s not in secs:
        secs[s] = {}
        order.append(s)
    if v == "-":
        secs[s].pop(k, None)
    else:
        secs[s][k] = v
with open(path, "w") as f:
    for s in order:
        f.write("[%s]\n" % s)
        for k, v in secs[s].items():
            f.write("%s=%s\n" % (k, v))
        f.write("\n")
