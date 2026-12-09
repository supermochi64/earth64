#!/usr/bin/env python3
"""A ROM copy with only some channels of one sequence audible (the others: chan_setvol 0), to record a stem with
tests/n64/emu/music_check.py and compare levels (docs/knowledge/engineering/sound.md "Measuring a stem").

   python3 tools/music/stem_rom.py ROM SEQ.m64 OUT.z64 KEEP     (KEEP: channel indexes, e.g. 0,1,2,3,4)"""
import sys
rom = bytearray(open(sys.argv[1], 'rb').read()); seq = open(sys.argv[2], 'rb').read(); out = sys.argv[3]
keep = set(int(x) for x in sys.argv[4].split(','))
pos = rom.find(seq); assert pos > 0 and rom.find(seq, pos + 1) < 0, 'seq not found once'
p = 0; chans = []
while True:
    c = seq[p]
    if c == 0xd3: p += 2
    elif c == 0xd7: p += 3
    elif c & 0xf0 == 0x90: chans.append((seq[p + 1] << 8) | seq[p + 2]); p += 3
    elif c in (0xdd, 0xdb): p += 2
    else: break
ln = {0xc4: 1, 0xc6: 2, 0xc1: 2, 0xda: 3, 0xd9: 2, 0xd8: 2, 0xd7: 2, 0xd3: 2}
for i, a in enumerate(chans):
    q = a
    while seq[q] != 0xdf: q += ln[seq[q]]
    if i not in keep: rom[pos + q + 1] = 0
print('channels', len(chans), 'kept', sorted(keep))
open(out, 'wb').write(rom)
