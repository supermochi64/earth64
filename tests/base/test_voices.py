#!/usr/bin/env python3
"""The characters' own voices (docs/CHARACTERS.md "The voice", base/src/earth64/e64_voice.c): for Dario, Trump and
Elon in turn (picked on the select screen, through a game over like test_chars), every vanilla voice sound that has
a slot is played (gE64SoundTest) and the note the sound player opens must be the character's own: its bank is the
character's voice bank (0x27..0x29, in our buffer, not in the audio heap), its sample is that slot's instrument (no
two slots share one, no Mario sample), and it sounds (the envelope opens). Lines without a slot stay dropped. Then
Mario again: his own voice bank. The sound player and its 12 banks stay in the persistent pools, and a vanilla
effect still plays after the music changes (logo, select screen, map) -- the audio heap trap of sound.md.
usage: test_voices.py ROM [OUTDIR]"""
import os
import re
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e64lib as E
from e64lib import H, T

rom = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 and __name__ == "__main__" else os.path.join(E.OUT, "tests", "voices")
os.makedirs(out, exist_ok=True)
save = os.path.join(out, "save")
NAMES = ["mario", "dario", "trump", "elon"]
res = E.Result("voices")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MAP = open(os.path.join(ROOT, "base", "src", "earth64", "e64_voicemap.h")).read()
SLOT_OF = [int(v, 16) for v in re.search(r"sE64VoiceSlotOf\[64\] = \{([^}]*)\}", MAP).group(1).replace(",", " ").split()]
BANK_OF = [int(v, 16) for v in re.search(r"sE64VoiceBankOf\[4\] = \{([^}]*)\}", MAP).group(1).replace(",", " ").split()]
NSLOTS = int(re.search(r"E64_VOICE_SLOTS (\d+)", MAP).group(1))
BUF = int(re.search(r"E64_VOICE_BUF_BYTES (\d+)", MAP).group(1))
SFX = 2
VOICE_CH = 2
DROPPED = [0x21, 0x32, 0x33]
PUNCH = [0x1E, 0x1F, 0x24]


def voice_bits(i):
    return 0x24000000 | (i << 16) | 0xFF81   # SOUND_ARG_LOAD(SOUND_BANK_VOICE, i, 0xFF, NO_PRIORITY_LOSS|DISCRETE) (+ WAITING)


def st(h):
    b = h.syms["gE64Char"]
    v = [h.s32(b + 4 * i) for i in range(10)]
    return dict(current=v[0], selecting=v[4], cursor=v[5], frames=v[8])


def voice_notes(h):
    """the enabled notes the sound player plays on the voice channel: (bankId, sound ptr, ADSR current)"""
    player = h.syms["gSequencePlayers"] + 0x140 * SFX
    chan = h.u32(player + 0x2C + 4 * VOICE_CH)
    notes, got = h.u32(h.syms["gNotes"]), []
    for i in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
        n = notes + 0xC0 * i
        layer = h.u32(n + 0x2C)
        if h.u8(n) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) == chan:
            got.append((h.u8(n + 7), h.u32(n + 0x24), h.s16(n + 0x5A)))
    return got


def queued_ids(h, bank):
    """the sound ids in a sound bank's list (external.c sSoundBanks: 40 entries of 0x1C bytes, 'next' at 0x1B)"""
    sb = h.syms["sSoundBanks"] + bank * 40 * 0x1C
    ids, i = [], h.u8(sb + 0x1B)
    while i not in (0xFF, 0) and len(ids) < 40:
        ids.append((h.u32(sb + i * 0x1C + 0x14) >> 16) & 0xFF)
        i = h.u8(sb + i * 0x1C + 0x1B)
    return ids


def play(h, bits, frames=10):
    """play a sound; -> the voice notes seen (bank, sound) and the loudest envelope"""
    h.w32(h.syms["gE64SoundTest"], bits)
    seen, loud = set(), 0
    for _ in range(frames):
        yield 1
        for b, s, a in voice_notes(h):
            seen.add((b, s))
            loud = max(loud, a)
    return seen, loud


def silence(h):
    """stop the voice channel's sound (as a new line would) and let it die down"""
    yield 12


def pick(h, target):
    for _ in range(900):
        yield 1
        if st(h)["selecting"] and st(h)["frames"] > 20:
            break
    for _ in range(8):
        if st(h)["cursor"] == target:
            break
        yield from T.tap(h, H.R_DPAD, 3, 8)
    yield 10
    yield from T.tap(h, H.A, 3, 4)
    for _ in range(600):
        yield 1
        if E.ready(h):
            break
    yield 30


def game_over(h):
    h.w8(h.syms["gMarioStates"] + 0xAD, 0)
    h.w16(h.syms["gMarioStates"] + 0xAE, 0x00FF)
    for _ in range(600):
        yield 1
        if st(h)["selecting"]:
            break


def pools(h, sym):
    a = h.syms[sym]
    n = h.u32(a)
    pers = [h.s32(a + 0x14 + 12 * i + 8) for i in range(min(n, 32))]
    t = a + 0x194
    temp = [h.s32(t + 0x14 + 12 * i + 8) for i in range(2)]
    return pers, temp


def check_char(h, c):
    bank = BANK_OF[c]
    buf = h.syms["sE64VoiceBuf"]
    res.check("%s: the character plays" % NAMES[c], st(h)["current"] == c and E.in_level(h), str(st(h)))
    have, err = h.s32(h.syms["sE64VoiceHave"]), h.s32(h.syms["sE64VoiceErr"])
    res.check("%s: its voice bank 0x%02x is in the voice buffer" % (NAMES[c], bank), have == bank and err == 0,
              "have 0x%x err %d" % (have & 0xFF, err))
    ctl = h.syms["gCtlEntries"]
    ctl = h.u32(ctl) + 12 * bank
    ninst, insts = h.u8(ctl + 1), h.u32(ctl + 4)
    res.check("%s: %d instruments, in the buffer (not the audio heap)" % (NAMES[c], NSLOTS),
              ninst == NSLOTS and buf <= insts < buf + BUF, "%d at %08x" % (ninst, insts))
    want = {s: (h.u32(insts + 4 * s) + 0x10) for s in range(NSLOTS)}    # &inst->normalNotesSound
    bad, quiet, n = [], [], 0
    for i in range(64):
        slot = SLOT_OF[i]
        if slot == 0xFF:
            continue
        seen, loud = yield from play(h, voice_bits(i))
        n += 1
        # (the punches also play Mario's whoosh from bank 0 on layer 1, as his own punches do)
        if (bank, want[slot]) not in seen or any(b not in (bank, 0) if i in PUNCH else b != bank for b, _ in seen):
            bad.append("%02x->%d %s" % (i, slot, sorted("%x:%08x" % v for v in seen)))
        if loud < 6000:
            quiet.append("%02x:%d" % (i, loud))
        yield from silence(h)
    res.check("%s: all %d voice sounds play the character's own sample of their slot" % (NAMES[c], n), not bad,
              "; ".join(bad[:6]))
    res.check("%s: none of them is silent (the envelope opens)" % NAMES[c], not quiet, " ".join(quiet[:10]))
    if len(set(want.values())) != NSLOTS:
        res.check("%s: every slot its own sample" % NAMES[c], False)
    dropped = []
    for i in DROPPED:                                   # (dropped in play_sound: never reaches the voice bank's list)
        h.w32(h.syms["gE64SoundTest"], voice_bits(i))
        yield 2
        if i in queued_ids(h, 2):
            dropped.append("%02x" % i)
    res.check("%s: Mario-only lines (hello, press start, okey dokey) stay silent" % NAMES[c], not dropped, " ".join(dropped))


def script(h):
    for _ in range(900):
        yield 1
        if st(h)["selecting"] and st(h)["frames"] > 20:
            break
    for i, c in enumerate([1, 2, 3]):
        if i > 0:
            yield from game_over(h)
        yield from pick(h, c)
        yield from check_char(h, c)
    # Mario: his own voice, untouched
    yield from game_over(h)
    yield from pick(h, 0)
    seen, loud = yield from play(h, voice_bits(0x04))     # yahoo
    res.check("mario: his own voice (banks 8 / 10), not ours", seen and all(b in (8, 10) for b, _ in seen) and loud > 6000,
              "%s ADSR %d" % (sorted("%x:%08x" % v for v in seen), loud))
    # the audio heap: after four music changes the sound player and its banks are still persistent, effects play
    sp, stp = pools(h, "gSeqLoadedPool")
    bp, btp = pools(h, "gBankLoadedPool")
    res.check("the sound player and its 12 banks persistent, no voice bank in the heap",
              0 in sp and all(b in bp for b in list(range(11)) + [0x26]) and not any(b in bp + btp for b in BANK_OF[1:]),
              "seq %s banks %s temp %s" % (sp, ["%x" % b for b in bp], ["%x" % b for b in btp]))
    h.w32(h.syms["gE64SoundTest"], 0x30160081)            # SOUND_GENERAL_COIN (bank 3)
    loud = 0
    player = h.syms["gSequencePlayers"] + 0x140 * SFX
    chan = h.u32(player + 0x2C + 4 * 3)
    for _ in range(8):
        yield 1
        notes = h.u32(h.syms["gNotes"])
        for k in range(h.s32(h.syms["gMaxSimultaneousNotes"])):
            nn = notes + 0xC0 * k
            layer = h.u32(nn + 0x2C)
            if h.u8(nn) & 0x80 and layer & 0x80000000 and h.u32(layer + 0x50) == chan:
                loud = max(loud, h.s16(nn + 0x5A))
    res.check("a vanilla effect (the coin) still sounds after the music changes", loud > 6000, "ADSR %d" % loud)


if __name__ == "__main__":
    import shutil
    shutil.rmtree(save, ignore_errors=True)
    E.run(rom, script, save_dir=save)
    print("RESULT", "PASS" if res.ok() else "FAIL")
    sys.exit(0 if res.ok() else 1)
