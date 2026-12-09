"""The RDP / RSP state a frame's display list draws with (F3DEX2, walked from RDRAM like the harness's dlcheck.py),
for render-state leaks between lists (bug A-002): SM64 sets each layer's render mode once, before the layer's first
list (rendering_graph_node.c geo_process_master_list_sub), so a list that changes the render mode or the cycle type
and does not put it back changes every list drawn after it in the same layer -- the car's tyre smoke came out as
opaque squares with a black frame behind a translucent list that ended on G_RM_AA_ZB_OPA_SURF.

   import dlstate
   w = dlstate.walk(h, task_dl, want=lambda seg_addr: ...)
   w.draws   the state at the first triangle after a texture image (G_SETTIMG) or a list call (G_DL) whose segmented
             address `want` accepts: dict(at, cycle, rm, blend, ac, fog, geom, combine, src)
   w.leaks   lists called from the frame's root list in the 3D scene (the z-buffer on, a perspective projection: the master
             lists' objects and chunks -- not the 2D overlays, whose lists set up state for the next) that return with another
             render mode or cycle type than they were called with while the next root command is another list call
             (it inherits the change): dict(dl, before, after, next, site: the calling command's address)
`src` and `dl` are physical addresses; dlstate.namer(h) turns them into symbol names."""
import bisect

RDRAM = 0x800000
CYC = {0: "1CYCLE", 1: "2CYCLE", 2: "COPY", 3: "FILL"}
G_FOG = 0x00010000
G_ZBUFFER = 0x00000001
FORCE_BL = 0x4000
RM_MASK = 0xFFFFFFF8                                  # othermode L: the render mode (bits 0-2: alpha compare, z source)


class walk:
    def __init__(self, h, start, want=lambda a: False, limit=600000):
        self.h = h
        self.draws, self.leaks = [], []
        seg = [0] * 16
        oh = ol = geom = 0
        comb = (0, 0)
        who = {"oh": None, "ol": None, "geom": None, "comb": None}
        armed = None
        persp = True                                  # (the last projection loaded is a perspective one: the 3D scene)
        pending = None                                # a root call returned with a changed mode: (dl, before, after)

        def phys(a):
            s = (a >> 24) & 0x0F
            if (a >> 24) in (0x80, 0xA0):
                return a & 0x1FFFFFFF
            if s and seg[s] == 0:
                return None
            return (seg[s] + (a & 0x00FFFFFF)) & 0x1FFFFFFF

        root = phys(start)
        stack, heads = [root], [root]
        entry = None                                  # (the root call being walked: its target and the state at the call)
        steps = 0
        u32 = h.u32
        while stack and steps < limit:
            steps += 1
            pc = stack[-1]
            if pc is None or pc + 8 > RDRAM:
                stack.pop(); heads.pop()
                continue
            w0, w1 = u32(0x80000000 | pc), u32(0x80000000 | (pc + 4))
            stack[-1] = pc + 8
            op = w0 >> 24
            if op == 0xDF:
                stack.pop(); heads.pop()
                if len(stack) == 1 and entry is not None:
                    t, b_oh, b_ol, site = entry
                    entry = None
                    if (ol & RM_MASK) != (b_ol & RM_MASK) or ((oh >> 20) & 3) != ((b_oh >> 20) & 3):
                        pending = (t, (CYC[(b_oh >> 20) & 3], b_ol & RM_MASK), (CYC[(oh >> 20) & 3], ol & RM_MASK), site)
                continue
            if len(stack) == 1 and pending is not None and op in (0xDE, 0xE2, 0xE3, 0xEF):
                # the next root command: a list call inherits the leak; a mode set (a new layer) ends it
                if op == 0xDE and ((w0 >> 16) & 0xFF) == 0:
                    t = phys(w1)
                    self.leaks.append(dict(dl=pending[0], before=pending[1], after=pending[2], next=t, site=pending[3]))
                pending = None
            if op == 0xDE:
                t = phys(w1)
                if t is None or t + 8 > RDRAM:
                    continue
                if want(w1):
                    armed = w1
                if ((w0 >> 16) & 0xFF) == 0:
                    if len(stack) == 1 and geom & G_ZBUFFER and persp:   # (the 3D scene's master lists: the 2D
                        entry = (t, oh, ol, pc)                             #  overlays after them, under an ortho
                                                                            #  projection, set up state for each other)
                    if len(stack) < 24:
                        stack.append(t); heads.append(t)
                else:
                    stack[-1] = t
                    heads[-1] = t
                continue
            if op == 0xDA and ((w0 & 0xFF) ^ 1) & 4:      # G_MTX, a projection: perspective (m[2][3] = -1) or ortho
                m = phys(w1)
                if m is not None and m + 32 <= RDRAM:
                    persp = (u32(0x80000000 | (m + 20)) & 0xFFFF) == 0xFFFF
                continue
            if op == 0xDB and ((w0 >> 16) & 0xFF) == 0x06:
                seg[((w0 & 0xFFFF) // 4) & 15] = w1 & 0x1FFFFFFF
                continue
            if op in (0xE2, 0xE3):                    # G_SETOTHERMODE_L / _H (F3DEX2: shift and length in w0)
                ln = (w0 & 0xFF) + 1
                sh = 32 - ((w0 >> 8) & 0xFF) - ln
                mask = ((1 << ln) - 1) << sh
                if op == 0xE2:
                    ol = (ol & ~mask) | (w1 & mask)
                    who["ol"] = heads[-1]
                else:
                    oh = (oh & ~mask) | (w1 & mask)
                    if mask & (3 << 20):
                        who["oh"] = heads[-1]
                continue
            if op == 0xEF:                            # G_RDPSETOTHERMODE
                oh, ol = w0 & 0x00FFFFFF, w1
                who["oh"] = who["ol"] = heads[-1]
                continue
            if op == 0xD9:                            # G_GEOMETRYMODE: AND w0's 24 bits, OR w1
                geom = (geom & (w0 | 0xFF000000)) | w1
                who["geom"] = heads[-1]
                continue
            if op == 0xFC:
                comb = (w0 & 0x00FFFFFF, w1)
                who["comb"] = heads[-1]
                continue
            if op == 0xFD:                            # G_SETTIMG
                if want(w1):
                    armed = w1
                continue
            if op in (0x05, 0x06, 0x07) and armed is not None:
                self.draws.append(dict(at=armed, cycle=CYC[(oh >> 20) & 3], rm=ol & RM_MASK, blend=bool(ol & FORCE_BL),
                                       ac=ol & 3, fog=bool(geom & G_FOG), geom=geom, combine=comb, src=dict(who)))
                armed = None
        self.steps = steps


def namer(h):
    """phys address -> 'symbol+off' (the ELF's RAM symbols)"""
    table = sorted((v & 0x1FFFFFFF, k) for k, v in h.syms.items() if (v >> 24) == 0x80)
    keys = [t[0] for t in table]

    def name(a):
        if a is None:
            return None
        i = bisect.bisect_right(keys, a) - 1
        if i < 0 or a - table[i][0] >= 0x8000:
            return hex(a)
        return table[i][1] + ("+0x%x" % (a - table[i][0]) if a != table[i][0] else "")
    return name
