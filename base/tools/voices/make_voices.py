#!/usr/bin/env python3
"""Earth 64: the characters' voice banks, from the picked TTS takes (docs/knowledge/engineering/voices.md).

    python3 base/tools/voices/make_voices.py [--preview DIR] [--only dario,..]

Inputs (all in the repo, so this step runs offline and gives the same files every time):
  base/tools/voices/lines.json       slots, lines, deliveries, the designed voices' descriptions
  base/tools/voices/picks.json       per character and slot: the take, and DSP settings
  base/tools/voices/takes/<char>/    the picked takes (FLAC, as the TTS made them, generated
                                     offline)
Outputs:
  base/sound/samples/sfx_e64_voices/<char>_NN_<slot>.aiff  mono 16-bit, 11025 Hz (grunts, snores) or 13000 Hz (lines) (the decomp's vadpcm_enc encodes them);
                                     one sample bank for all three (the snores, all_NN_<slot>, are shared)
  base/sound/sound_banks/2N_e64_voice_<char>.json        one bank per character (ids 0x27..0x29)
  base/sound/sequences/e64_voices.inc                    the voice channel's table entries 0x40.. and their scripts
  base/src/earth64/e64_voicemap.h                        vanilla voice id -> slot, character -> bank, buffer size

The DSP (Praat PSOLA via parselmouth, then numpy/scipy) is what turns a TTS take into the character: pitch set to
the character's register (median + range per slot), formant shift (body size / age), the character's timbre
(rasp: jittered sub-harmonic + throat noise on the voiced parts; nasal: a resonance at ~1.1-1.4 kHz and an
anti-resonance below it; breath), loudness to Mario's voice level, trims and fades. Snores are synthesised.
Nothing of any real person's voice is used anywhere."""
import argparse
import json
import math
import os
import struct
import sys
import wave

import numpy as np
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(os.path.dirname(HERE))
SR = 16000                                    # the DSP's rate; the AIFFs are shipped at ship_rate(slot)
GRUNT_RATE, LINE_RATE = 11025, 13000          # ROM: grunts (max <= 0.6 s) and snores lower, word lines higher
TICKS = 96.0                                  # sound player: tempo 120 x 48 ticks a beat
FIRST_SOUND = 0x40
FIRST_BANK = 0x27                             # 00..25 vanilla, 26_e64, then ours (sorted file names)
CHARS = ["dario", "trump", "elon"]            # = E64_CHAR_DARIO.. (1..3)


# ---------------------------------------------------------------------------------------------------- files
def read_audio(path):
    import soundfile as sf
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    return x[:, 0].astype(np.float64), sr


def write_wav(path, x, sr):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(np.clip(np.round(x * 32767), -32768, 32767).astype("<i2").tobytes())


def _ext80(x):
    e = int(np.floor(np.log2(x)))
    m = int(round(x / 2.0 ** e * (1 << 63)))
    return struct.pack(">HQ", e + 16383, m)


def write_aiff(path, x, rate):
    pcm = np.clip(np.round(np.asarray(x) * 32767), -32768, 32767).astype(">i2").tobytes()
    chunks = [b"COMM" + struct.pack(">IhIh", 18, 1, len(x), 16) + _ext80(rate)]
    chunks.append(b"SSND" + struct.pack(">III", 8 + len(pcm), 0, 0) + pcm)
    body = b"AIFF" + b"".join(chunks)
    with open(path, "wb") as f:
        f.write(b"FORM" + struct.pack(">I", len(body)) + body)


# ---------------------------------------------------------------------------------------------------- dsp
def resample(x, sr, to):
    if sr == to:
        return x
    g = math.gcd(int(sr), int(to))
    return signal.resample_poly(x, to // g, sr // g)


def env_follow(x, sr, ms=8.0):
    a = np.exp(-1.0 / (sr * ms / 1000.0))
    return signal.lfilter([1 - a], [1, -a], np.abs(x))


def trim(x, sr, thresh=0.05, pre=0.02, post=0.09):
    e = env_follow(x, sr, 10)
    on = np.where(e > e.max() * thresh)[0]
    if len(on) == 0:
        return x[:0]
    a = max(0, on[0] - int(pre * sr))
    b = min(len(x), on[-1] + int(post * sr))
    return x[a:b]


def peq(x, sr, f0, gain_db, q):
    """RBJ peaking EQ"""
    A = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / sr
    al = np.sin(w) / (2 * q)
    b = [1 + al * A, -2 * np.cos(w), 1 - al * A]
    a = [1 + al / A, -2 * np.cos(w), 1 - al / A]
    return signal.lfilter(b, a, x)


def shelf(x, sr, f0, gain_db, high=True):
    A = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / sr
    al = np.sin(w) / 2 * np.sqrt(2)
    c = np.cos(w)
    if high:
        b = [A * ((A + 1) + (A - 1) * c + 2 * np.sqrt(A) * al), -2 * A * ((A - 1) + (A + 1) * c),
             A * ((A + 1) + (A - 1) * c - 2 * np.sqrt(A) * al)]
        a = [(A + 1) - (A - 1) * c + 2 * np.sqrt(A) * al, 2 * ((A - 1) - (A + 1) * c),
             (A + 1) - (A - 1) * c - 2 * np.sqrt(A) * al]
    else:
        b = [A * ((A + 1) - (A - 1) * c + 2 * np.sqrt(A) * al), 2 * A * ((A - 1) - (A + 1) * c),
             A * ((A + 1) - (A - 1) * c - 2 * np.sqrt(A) * al)]
        a = [(A + 1) + (A - 1) * c + 2 * np.sqrt(A) * al, -2 * ((A - 1) + (A + 1) * c),
             (A + 1) + (A - 1) * c - 2 * np.sqrt(A) * al]
    return signal.lfilter(b, a, x)


def praat_shift(x, sr, median=None, rng=1.0, formant=1.0, dur=1.0):
    """PSOLA (Praat "Change gender"): pitch median (Hz, None = keep), pitch range factor, formant shift, duration"""
    import parselmouth
    from parselmouth.praat import call
    s = parselmouth.Sound(x, sampling_frequency=sr)
    p = s.to_pitch_ac(pitch_floor=60, pitch_ceiling=600)
    f = p.selected_array["frequency"]
    if not np.any(f > 0):
        median = 0
    elif median is None:
        median = 0                                         # 0 = keep the median
    out = call(s, "Change gender", 60, 600, formant, median or 0, rng, dur)
    return out.values[0].astype(np.float64)


def f0_track(x, sr):
    import parselmouth
    s = parselmouth.Sound(x, sampling_frequency=sr)
    p = s.to_pitch_ac(time_step=0.005, pitch_floor=60, pitch_ceiling=600)
    t = p.xs()
    f = p.selected_array["frequency"]
    return t, f


def rasp(x, sr, amount, seed, sub=0.5):
    """vocal fry / gravel: on the voiced parts, a sub-harmonic (the period-doubling of a rough voice) made by
    amplitude-modulating at f0/2 with jitter, plus band-passed throat noise that follows the voice's envelope"""
    if amount <= 0:
        return x
    rng = np.random.default_rng(seed)
    t, f = f0_track(x, sr)
    n = np.arange(len(x)) / sr
    f0 = np.interp(n, t, np.where(f > 0, f, 0.0)) if len(t) else np.zeros(len(x))
    voiced = np.interp(n, t, (f > 0).astype(float)) if len(t) else np.zeros(len(x))
    voiced = signal.lfilter([0.02], [1, -0.98], voiced)
    jit = 1 + 0.08 * signal.lfilter([0.05], [1, -0.95], rng.standard_normal(len(x)))
    ph = np.cumsum(f0 * 0.5 * jit) * 2 * np.pi / sr
    am = 1 - sub * amount * voiced * (0.5 + 0.5 * np.sign(np.sin(ph)) * (0.6 + 0.4 * rng.random(len(x))))
    y = x * am
    e = env_follow(x, sr, 6)
    nz = rng.standard_normal(len(x))
    nz = signal.sosfilt(signal.butter(2, [900, 4200], "bandpass", fs=sr, output="sos"), nz)
    nz *= signal.lfilter([0.1], [1, -0.9], np.abs(rng.standard_normal(len(x))) ** 2)   # crackle
    y = y + amount * 0.55 * nz * e * (0.4 + 0.6 * voiced) / (np.std(nz) + 1e-9) * 0.35
    return y


def breath(x, sr, amount, seed):
    if amount <= 0:
        return x
    rng = np.random.default_rng(seed)
    nz = signal.sosfilt(signal.butter(2, [1800, 6500], "bandpass", fs=sr, output="sos"), rng.standard_normal(len(x)))
    return x + amount * nz / (np.std(nz) + 1e-9) * env_follow(x, sr, 12) * 0.3


def nasal(x, sr, amount):
    if amount <= 0:
        return x
    y = peq(x, sr, 1250, 7 * amount, 2.2)       # the pinched nasal ring
    y = peq(y, sr, 600, -5 * amount, 1.6)        # anti-resonance of the coupled nose
    y = peq(y, sr, 250, 2.5 * amount, 1.2)       # nasal murmur
    return y


def level(x, rms_db=-17.0, peak=0.95):
    """to a loudness (RMS of the sounding part), peaks above 0.7 softly limited, then at most `peak`"""
    v = np.sqrt(np.mean(x[np.abs(x) > np.abs(x).max() * 0.05] ** 2)) if len(x) else 1.0
    y = x * 10 ** (rms_db / 20) / max(v, 1e-9)
    a = np.abs(y)
    y = np.where(a > 0.7, np.sign(y) * (0.7 + 0.3 * np.tanh((a - 0.7) / 0.3)), y)
    p = np.abs(y).max() if len(y) else 1
    return y * (peak / p if p > peak else 1.0)


def fade(x, sr, fin=0.006, fout=0.05):
    y = x.copy()
    a, b = int(fin * sr), int(fout * sr)
    if len(y) > a + b:
        y[:a] *= np.linspace(0, 1, a)
        y[-b:] *= np.linspace(1, 0, b) ** 2
    return y


# ---------------------------------------------------------------------------------------------------- snores
def snore(part, sr, seed):
    """a snore = noise through a soft palate that flutters (~25-40 Hz) and the vocal tract's formants; out = a
    breathy exhale with a soft lip puff"""
    rng = np.random.default_rng(seed)
    flutter, size, grit, f1 = 30, 1.0, 0.45, 470          # (one snore for all three: it costs ROM)

    def tract(nz, f1, f2, f3):
        y = 0
        for fc, bw, g in ((f1 * size, 120, 1.0), (f2 * size, 180, 0.5), (f3 * size, 260, 0.25)):
            y = y + g * signal.lfilter(*signal.iirpeak(fc, fc / bw, fs=sr), nz)
        return y

    def inhale(d):
        n = int(d * sr)
        t = np.arange(n) / sr
        env = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.3
        fl = flutter * (1 + 0.1 * np.sin(2 * np.pi * 0.7 * t))
        flap = (0.5 + 0.5 * np.sin(2 * np.pi * np.cumsum(fl) / sr)) ** 3
        nz = rng.standard_normal(n)
        y = tract(nz * (0.25 + 0.75 * flap), f1, 1100, 2500)
        y += grit * 0.6 * tract(rng.standard_normal(n) * flap ** 4, 300, 900, 2000)
        return y * env

    def exhale(d):
        n = int(d * sr)
        t = np.arange(n) / sr
        env = np.exp(-3.2 * t / d) * np.clip(t / 0.03, 0, 1)
        y = tract(rng.standard_normal(n), f1 * 1.3, 1400, 2700) * env
        y += 0.5 * signal.lfilter(*signal.iirpeak(180 * size, 2, fs=sr), rng.standard_normal(n)) * env ** 2
        return y

    if part == "in":
        y = inhale(0.85)
    elif part == "out":
        y = exhale(0.42)
    else:
        gap = np.zeros(int(0.16 * sr))
        y = np.concatenate([inhale(0.85), gap, exhale(0.45)])
    y = signal.sosfilt(signal.butter(2, 90, "highpass", fs=sr, output="sos"), y)
    return level(y, -21.0)


# ---------------------------------------------------------------------------------------------------- per clip
# how far above the voice's speaking pitch (voices[c].dsp.f0) a line sits: shouts high, effort mid, sad and sleepy low
LIFT = {"jump1": 1.15, "jump2": 1.2, "jump3": 1.3, "hoohoo": 1.25, "yahoo": 1.35, "waha": 1.3, "yippee": 1.35,
        "whoa": 1.25, "attacked": 1.3, "waaaooow": 1.4, "onfire": 1.4, "twirl": 1.3, "drowning": 1.3, "wah2": 1.2,
        "punch1": 1.1, "punch2": 1.15, "punch3": 1.25, "herewego": 1.2, "haha": 1.15, "mamamia": 1.1, "doh": 1.1,
        "ooof": 1.05, "eeuh": 1.05, "uh": 1.05, "hrmm": 1.0, "groundpound": 1.05, "cough": 1.05, "pant": 1.0,
        "uh2": 0.95, "dying": 0.95, "gameover": 0.95, "yawn": 0.95, "tired": 0.9}


def make_clip(ch, slot, pick, voice, takes_dir):
    """one take -> the finished clip (16 kHz floats)"""
    x, sr = read_audio(os.path.join(takes_dir, ch, pick["take"]))
    if "cut" in pick:                                     # [start, end] s in the take
        a, b = pick["cut"]
        x = x[int(a * sr): int(b * sr) if b else None]
    x = trim(x, sr, pick.get("gate", 0.05))
    dsp = dict(voice.get("dsp", {}))
    dsp.update(pick.get("dsp", {}))
    med = dsp.get("f0")
    if med is not None:
        med *= dsp.get("lift", LIFT.get(slot["name"], 1.0))
    dur = dsp.get("dur", 1.0)
    if len(x) / sr * dur > slot["max"] * dsp.get("over", 1.15):  # too long: speed it up, at most to 0.8
        dur = max(0.8 * dur, slot["max"] * dsp.get("over", 1.15) / (len(x) / sr))
    x = praat_shift(x, sr, med, dsp.get("range", 1.0), dsp.get("formant", 1.0), dur)
    x = resample(x, sr, SR)
    x = signal.sosfilt(signal.butter(2, dsp.get("hp", 85), "highpass", fs=SR, output="sos"), x)
    seed = 1000 * (CHARS.index(ch) + 1) + slot["index"]
    x = rasp(x, SR, dsp.get("rasp", 0.0), seed)
    x = breath(x, SR, dsp.get("breath", 0.0), seed + 1)
    x = nasal(x, SR, dsp.get("nasal", 0.0))
    if dsp.get("presence"):
        x = peq(x, SR, 3000, dsp["presence"], 1.0)
    if dsp.get("warm"):
        x = shelf(x, SR, 300, dsp["warm"], high=False)
    if slot["name"] == "drowning":                        # under water: muffled and wobbling
        t = np.arange(len(x)) / SR
        x = signal.sosfilt(signal.butter(3, 900, "lowpass", fs=SR, output="sos"), x) * (1 + 0.35 * np.sin(2 * np.pi * 9 * t))
    x = trim(x, SR, 0.03, 0.005, 0.12)
    cap = int(slot["max"] * dsp.get("over", 1.15) * SR)
    if len(x) > cap:                                      # still too long: cut (the fade ends it)
        print("  (cut %s/%s %.2f -> %.2f s)" % (ch, slot["name"], len(x) / SR, cap / SR))
        x = x[:cap]
    x = fade(x, SR)
    return level(x, dsp.get("level", -12.0))        # (in game as loud as Mario's own voice)


def all_names(slots):
    for ch in CHARS:
        for s in slots:
            yield "%s_%02X_%s" % ("all" if s.get("kind") == "snore" else ch, s["index"], s["name"])


def ship_rate(slot):
    if FORCE_RATE:
        return FORCE_RATE
    return GRUNT_RATE if slot.get("kind") == "snore" or slot["max"] <= 0.6 else LINE_RATE


FORCE_RATE = 0


def read_aiff(path):
    d = open(path, "rb").read()
    n = struct.unpack(">I", d[d.find(b"COMM") + 10:d.find(b"COMM") + 14])[0]
    i = d.find(b"SSND") + 16
    return np.frombuffer(d[i:i + 2 * n], ">i2").astype(np.float64) / 32767


def slot_list(spec):
    for i, s in enumerate(spec["slots"]):
        s["index"] = i
    return spec["slots"]


# ---------------------------------------------------------------------------------------------------- outputs
def write_bank(ch, names, path):
    bank = {
        "date": "2026-12-08",
        "sample_bank": "sfx_e64_voices",
        "envelopes": {"voice": [[2, 32700], [1, 32700], [32700, 29430], "hang"]},  # (as Mario's voice bank)
        "instruments": {"inst_" + n: {"release_rate": 208, "envelope": "voice", "sound": n} for n in names},
        "instrument_list": ["inst_" + n for n in names],
    }
    with open(path, "w") as f:
        json.dump(bank, f, indent=4)
        f.write("\n")


def write_inc(slots, lens, path):
    """the voice channel's table entries 0x40 + slot (right after vanilla's 64) and their scripts"""
    L = ["// Earth 64: the characters' own voices (generated by base/tools/voices/make_voices.py; do not edit).",
         "// Sound ids 0x40 + slot of the voice bank; `chan_setbank 100` = the voice bank of who plays (e64_voice.c).",
         "// Each note lasts the longest of the three characters' clips (96 ticks a second) and plays at pitch 1."]
    for s in slots:
        L.append("sound_ref .e64v_%s" % s["name"])
    L.append("")
    whoosh = {"punch1": ".layer_538", "punch2": ".layer_548", "punch3": ".layer_536"}   # (as Mario's punches)
    for i, s in enumerate(slots):
        ticks = int(math.ceil(lens[s["name"]] * TICKS)) + 3
        L += [".e64v_%s:" % s["name"], "chan_setbank 100", "chan_setinstr %d" % i,
              "chan_setlayer 0, .e64vl_%s" % s["name"]]
        if s["name"] in whoosh:
            L += ["chan_setval 1", "chan_call .delay", "chan_setbank 0", "chan_setinstr 0",
                  "chan_setlayer 1, %s" % whoosh[s["name"]]]
        L += ["chan_end", "", ".e64vl_%s:" % s["name"], "layer_note1 39, %d, %d" % (ticks, s.get("vel", 120)),
              "layer_end", ""]
    with open(path, "w") as f:
        f.write("\n".join(L) + "\n")


def write_map(slots, buf_bytes, path):
    slot_of = [0xFF] * 64
    for i, s in enumerate(slots):
        for v in s["ids"]:
            assert slot_of[v] == 0xFF, "id %d in two slots" % v
            slot_of[v] = i
    rows = ["    " + ", ".join("0x%02X" % v for v in slot_of[r:r + 16]) + "," for r in range(0, 64, 16)]
    txt = """#ifndef E64_VOICEMAP_H
#define E64_VOICEMAP_H
// Generated by base/tools/voices/make_voices.py from base/tools/voices/lines.json: do not edit.
// The characters' voice banks (e64_voice.c). Slots: %s
#define E64_VOICE_FIRST_SOUND 0x%02X
#define E64_VOICE_SLOTS %d
#define E64_VOICE_BUF_BYTES %d

// vanilla voice sound id (SOUND_BANK_VOICE) -> slot (0xFF: none, the vanilla rules apply)
static const u8 sE64VoiceSlotOf[64] = {
%s
};
// character (0 Mario, 1 Dario, 2 Trump, 3 Elon) -> its voice bank id (sound_data.ctl)
static const u8 sE64VoiceBankOf[4] = { 0, 0x%02X, 0x%02X, 0x%02X };

#endif
""" % (" ".join(s["name"] for s in slots), FIRST_SOUND, len(slots), buf_bytes, "\n".join(rows),
       FIRST_BANK, FIRST_BANK + 1, FIRST_BANK + 2)
    with open(path, "w") as f:
        f.write(txt)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", help="also write WAVs here (each clip + one reel per character)")
    ap.add_argument("--only", default="")
    ap.add_argument("--rate", type=int, default=0, help="one sample rate for all (tests only; the shipped set is "
                    "GRUNT_RATE / LINE_RATE)")
    a = ap.parse_args()
    globals()["FORCE_RATE"] = a.rate
    spec = json.load(open(os.path.join(HERE, "lines.json")))
    picks = json.load(open(os.path.join(HERE, "picks.json")))
    takes = os.path.join(HERE, "takes")
    slots = slot_list(spec)
    only = a.only.split(",") if a.only else CHARS
    lens = {s["name"]: 0.0 for s in slots}
    outdir = os.path.join(BASE, "sound", "samples", "sfx_e64_voices")
    os.makedirs(outdir, exist_ok=True)
    for ci, ch in enumerate(CHARS):
        names, reel = [], []
        for s in slots:
            shared = s.get("kind") == "snore"
            name = "%s_%02X_%s" % ("all" if shared else ch, s["index"], s["name"])
            names.append(name)
            path = os.path.join(outdir, name + ".aiff")
            if ch in only and not (shared and ci > 0 and os.path.exists(path)):
                if shared:
                    x = snore(s["part"], SR, 5000 + s["index"])
                else:
                    x = make_clip(ch, s, picks[ch][s["name"]], spec["voices"][ch], takes)
                x = resample(x, SR, ship_rate(s))
                x = x * min(1.0, 0.97 / max(np.abs(x).max(), 1e-9))
                write_aiff(path, x, ship_rate(s))
                print("%-6s %-12s %5.2f s @%5d  %s" % (ch, s["name"], len(x) / ship_rate(s), ship_rate(s),
                                                     s.get("say", {}).get(ch, "(snore)")))
            else:
                x = read_aiff(path)
            if a.preview and ch in only:
                os.makedirs(os.path.join(a.preview, ch), exist_ok=True)
                y = resample(x, ship_rate(s), SR)                # (as the game plays it: the shipped rate)
                write_wav(os.path.join(a.preview, ch, name + ".wav"), y, SR)
                reel += [y, np.zeros(int(0.35 * SR))]
            lens[s["name"]] = max(lens[s["name"]], len(x) / ship_rate(s))
        if a.preview and reel:
            write_wav(os.path.join(a.preview, "%s_all.wav" % ch), np.concatenate(reel), SR)
        write_bank(ch, names, os.path.join(BASE, "sound", "sound_banks", "%02X_e64_voice_%s.json" % (FIRST_BANK + ci, ch)))
    for f in os.listdir(outdir):                                  # (slots that are gone)
        if f[:-5] not in set(n for n in all_names(slots)):
            os.remove(os.path.join(outdir, f))
    rom = sum(os.path.getsize(os.path.join(outdir, f)) - 54 for f in os.listdir(outdir)) // 2 * 9 // 16
    print("ROM: about %d KB of ADPCM for all voices" % (rom // 1024))
    os.makedirs(os.path.join(BASE, "sound", "sequences"), exist_ok=True)
    write_inc(slots, lens, os.path.join(BASE, "sound", "sequences", "e64_voices.inc"))
    # the bank in RAM: per instrument about 0x20 + sound 8 + sample 0x10 + loop 0x10 + book 8 + 2 x 2 x 16 bytes
    write_map(slots, 8192, os.path.join(BASE, "src", "earth64", "e64_voicemap.h"))
    tot = sum(lens.values())
    print("slots %d, longest per slot total %.1f s" % (len(slots), tot))


if __name__ == "__main__":
    main()
