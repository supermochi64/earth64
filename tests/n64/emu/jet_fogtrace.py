"""(cw_jet_look.py) the state the flown jet's lists are called with: walks the frame's F3DEX2 root list from RDRAM and,
at each call of one of the jet's lists, records the last fog (G_MW_FOG: multiplier / offset), its colour, the
perspective normalisation and which list set the fog last."""
RDRAM = 0x800000


def trace(h, targets):
    """targets: {phys addr: name} -> [dict(name, fog=(fm, fo), fogColor, persp, fogBy, geomFog)]"""
    seg = [0] * 16
    st = dict(fog=None, fogColor=None, persp=None, fogBy=None, geom=0)
    out = []
    names = {}
    for k, v in h.syms.items():
        if (v >> 24) == 0x80:
            names.setdefault(v & 0x1FFFFFFF, k)

    def phys(a):
        s = (a >> 24) & 0x0F
        if (a >> 24) in (0x80, 0xA0):
            return a & 0x1FFFFFFF
        return (seg[s] + (a & 0x00FFFFFF)) & 0x1FFFFFFF

    task = h.u32("gGfxSPTask")
    root = phys(h.u32(task + 0x30))
    stack, heads = [root], [root]
    steps = 0
    while stack and steps < 800000:
        steps += 1
        pc = stack[-1]
        if pc is None or pc + 8 > RDRAM:
            stack.pop(); heads.pop()
            continue
        w0, w1 = h.u32(0x80000000 | pc), h.u32(0x80000000 | (pc + 4))
        stack[-1] = pc + 8
        op = w0 >> 24
        if op == 0xDF:
            stack.pop(); heads.pop()
            continue
        if op == 0xDE:
            t = phys(w1)
            if t in targets:
                out.append(dict(name=targets[t], fog=st["fog"], fogColor=st["fogColor"], persp=st["persp"],
                                fogBy=names.get(st["fogBy"], hex(st["fogBy"] or 0)), depth=len(stack)))
            if ((w0 >> 16) & 0xFF) == 0:
                if len(stack) < 24:
                    stack.append(t); heads.append(t)
            else:
                stack[-1] = t; heads[-1] = t
            continue
        if op == 0xDB:
            idx = (w0 >> 16) & 0xFF
            if idx == 0x06:
                seg[((w0 & 0xFFFF) // 4) & 15] = w1 & 0x1FFFFFFF
            elif idx == 0x08:
                fm, fo = (w1 >> 16) & 0xFFFF, w1 & 0xFFFF
                st["fog"] = (fm - 0x10000 if fm & 0x8000 else fm, fo - 0x10000 if fo & 0x8000 else fo)
                st["fogBy"] = heads[-1]
            elif idx == 0x0E:
                st["persp"] = w1 & 0xFFFF
            continue
        if op == 0xF8:
            st["fogColor"] = "%08x" % w1
    return out
