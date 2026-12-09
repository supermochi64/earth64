#!/usr/bin/env python3
"""Earth 64: the townspeople's cries and screams (docs/knowledge/engineering/voices.md "The townspeople"), from the
picked TTS takes to the WAVs base/tools/synth_sounds.py puts into the sound bank.

    python3 base/tools/voices/make_people.py [--pick SCORES.json TTSDIR] [--preview DIR]

  people/people.json   the four designed voices (text descriptions of vocal traits: no names, nothing cloned or
                       recorded) and the six cries (what each says, how, the longest it may be)
  people/picks.json    per voice and cry: the take (and its pitch target, made here); "fixed": true = picked by ear
  people/takes/<voice>/<cry>_<k>.flac   the picked takes as Qwen3-TTS VoiceDesign spoke them (generated
                       offline, 6 takes per cry)
  -> people/ship/<voice>_<cry>.wav     16-bit mono at SHIP_RATE: trimmed, pitch set, levelled, faded

--pick: choose the takes from a scores file made offline (Whisper's words, UTMOS, pitch in the voice's register, length
within the cry's max) and copy them into takes/ (FLAC); then make the WAVs. Without it the WAVs are made from the
takes in the repo (no GPU, same output every time).

The DSP: trim the silence (and any babble after the cry: the take is cut at its first long gap), pitch moved towards
the voice's register for that cry (VoiceDesign pitches exclamations high, a man's "Ow!" came out at 450 Hz) with
Praat PSOLA, the length brought within the cry's max (PSOLA speed-up to 0.8, then a fade), a presence lift, a soft
limiter, RMS levelled (the knock-down cry 3 dB over the rest), 4 ms fade in, 60 ms fade out."""
import json
import math
import os
import shutil
import sys
import wave

import numpy as np
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
PEOPLE = os.path.join(HERE, "people")
SHIP_RATE = 16000
VOICES = ["man_a", "man_b", "woman_a", "woman_b"]          # = E64_PEOPLE_VOICES order (e64_sound.h): 0, 1 men
CRIES = ["ow", "ugh", "agh", "down", "scream", "help"]     # = enum E64Cry
# the pitch each voice's cries should sit at (median Hz): a pain yelp lifts the voice, a scream more
REGISTER = {"man_a": 125, "man_b": 105, "woman_a": 215, "woman_b": 190}
LIFT = {"ow": 2.3, "ugh": 1.8, "agh": 2.2, "down": 2.4, "scream": 3.0, "help": 2.4}
LEVEL_DB = {"ow": -13.0, "ugh": -13.0, "agh": -13.0, "down": -10.5, "scream": -12.0, "help": -12.5}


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


def resample(x, sr, to):
    if sr == to:
        return x
    g = math.gcd(int(sr), int(to))
    return signal.resample_poly(x, to // g, sr // g)


def env(x, sr, ms=10.0):
    w = max(1, int(sr * ms / 1000))
    return np.sqrt(np.convolve(x * x, np.ones(w) / w, "same"))


def trim(x, sr, thresh=0.07, gap=0.22):
    """the cry itself: from its onset to where it ends, cut at the first silence longer than `gap` (TTS babble after
    the cry, a second word)"""
    e = env(x, sr)
    loud = e > e.max() * thresh
    on = np.where(loud)[0]
    if len(on) == 0:
        return x[:0]
    a = on[0]
    b = a
    quiet = 0
    for i in range(a, len(x)):
        if loud[i]:
            b, quiet = i, 0
        else:
            quiet += 1
            if quiet > gap * sr:
                break
    return x[max(0, a - int(0.012 * sr)): min(len(x), b + int(0.08 * sr))]


def f0_median(x, sr):
    import parselmouth
    p = parselmouth.Sound(x, sampling_frequency=sr).to_pitch_ac(pitch_floor=70, pitch_ceiling=900)
    f = p.selected_array["frequency"]
    f = f[f > 0]
    return float(np.median(f)) if len(f) > 3 else 0.0


def psola(x, sr, median=0.0, dur=1.0):
    import parselmouth
    from parselmouth.praat import call
    s = parselmouth.Sound(x, sampling_frequency=sr)
    out = call(s, "Change gender", 70, 900, 1.0, median, 1.0, dur)
    return out.values[0].astype(np.float64)


def peq(x, sr, f0, gain_db, q):
    A = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / sr
    al = np.sin(w) / (2 * q)
    return signal.lfilter([1 + al * A, -2 * np.cos(w), 1 - al * A], [1 + al / A, -2 * np.cos(w), 1 - al / A], x)


def process(x, sr, voice, cry, maxs):
    x = resample(x, sr, 24000)
    sr = 24000
    x = signal.sosfilt(signal.butter(2, 70 / (sr / 2), "highpass", output="sos"), x)
    x = trim(x, sr)
    info = {"take_s": round(len(x) / sr, 3)}
    f0 = f0_median(x, sr)
    want = REGISTER[voice] * LIFT[cry]
    info["f0_in"] = round(f0)
    if f0 > 0 and abs(math.log(f0 / want)) > math.log(1.12):
        # (part of the way: the take's own contour and character stay)
        target = math.exp(0.35 * math.log(f0) + 0.65 * math.log(want))
        x = psola(x, sr, median=target)
        info["f0_out"] = round(f0_median(x, sr))
    dur = len(x) / sr
    if dur > maxs:
        k = max(0.8, maxs / dur)
        if k < 0.995:
            x = psola(x, sr, median=0.0, dur=k)
        if len(x) / sr > maxs * 1.15:
            n = int(maxs * 1.15 * sr)
            x = x[:n]
            x[-int(0.12 * sr):] *= np.linspace(1, 0, int(0.12 * sr)) ** 2
    x = peq(x, sr, 3000, 3.0, 0.8)                 # (presence: cuts through the street)
    x = peq(x, sr, 250, -2.0, 0.9)                 # (less boom: small speakers, a crowd)
    x = resample(x, sr, SHIP_RATE)
    sr = SHIP_RATE
    rms = np.sqrt(np.mean(x[env(x, sr) > env(x, sr).max() * 0.1] ** 2))
    x *= 10 ** (LEVEL_DB[cry] / 20) / max(rms, 1e-6)
    x = np.where(np.abs(x) > 0.7, np.sign(x) * (0.7 + 0.25 * np.tanh((np.abs(x) - 0.7) / 0.25)), x)   # (soft limit)
    x[:int(0.004 * sr)] *= np.linspace(0, 1, int(0.004 * sr))
    x[-int(0.06 * sr):] *= np.linspace(1, 0, int(0.06 * sr)) ** 2
    info["ship_s"] = round(len(x) / sr, 3)
    info["peak"] = round(float(np.abs(x).max()), 3)
    return x, info


# ---------------------------------------------------------------------------------------------------- picking
def words(t):
    import re
    return [w for w in re.sub(r"[^a-z' ]", " ", t.lower()).split() if w]


def pick(scores, tts):
    import difflib
    import soundfile as sf
    spec = json.load(open(os.path.join(PEOPLE, "people.json")))
    old = json.load(open(os.path.join(PEOPLE, "picks.json"))) if os.path.exists(os.path.join(PEOPLE, "picks.json")) else {}
    picks = {}
    for v in VOICES:
        picks[v] = {}
        rows = scores.get(v, [])
        for s in spec["slots"]:
            cry = s["name"]
            if old.get(v, {}).get(cry, {}).get("fixed"):
                picks[v][cry] = old[v][cry]
                continue
            say = s["say"][v]
            best, bs = None, -1e9
            for r in rows:
                if os.path.basename(r["file"]).rsplit("_", 1)[0] != cry:
                    continue
                heard = words(r.get("asr", ""))
                want = words(say)
                # (a cry's word: 'help' must be heard; the yelps are judged softer -- Whisper hears 'Oh', 'Ah')
                m = 0.0
                if heard:
                    m = max(difflib.SequenceMatcher(None, want[0].replace("a", "")[:3] if want else "", h).ratio()
                            for h in heard) if cry != "help" else (1.0 if any("help" in h for h in heard) else 0.0)
                sc = 0.5 * r.get("utmos", 2.0) + (2.0 if cry == "help" else 0.6) * m
                sc -= 0.6 * max(0, len(heard) - 2)                         # babble
                sec = r.get("sec", 0)
                sc -= 2.0 * max(0.0, sec - 1.6 * s["max"])                 # far too long
                sc -= 3.0 if sec < 0.15 or "f0" not in r else 0.0          # broken
                sc += 0.6 * r.get("voiced", 0)                             # a voice, not breath
                if sc > bs:
                    best, bs = r, sc
            if best is None:
                continue
            f = os.path.basename(best["file"]).replace(".wav", ".flac")
            x, sr = sf.read(os.path.join(tts, best["file"]))
            os.makedirs(os.path.join(PEOPLE, "takes", v), exist_ok=True)
            sf.write(os.path.join(PEOPLE, "takes", v, f), x, sr, subtype="PCM_16")
            picks[v][cry] = {"take": f, "score": round(bs, 3), "asr": best.get("asr", ""), "utmos": best.get("utmos")}
            print("%-8s %-7s %-14s %5.2f  %s" % (v, cry, f, bs, best.get("asr", "")))
    json.dump(picks, open(os.path.join(PEOPLE, "picks.json"), "w"), indent=1)
    # (takes no longer picked leave the repo)
    for v in VOICES:
        d = os.path.join(PEOPLE, "takes", v)
        keep = {p["take"] for p in picks[v].values()}
        for f in os.listdir(d) if os.path.isdir(d) else []:
            if f not in keep:
                os.remove(os.path.join(d, f))


def main():
    a = sys.argv[1:]
    if "--pick" in a:
        i = a.index("--pick")
        pick(json.load(open(a[i + 1])), a[i + 2])
    preview = a[a.index("--preview") + 1] if "--preview" in a else None
    spec = json.load(open(os.path.join(PEOPLE, "people.json")))
    maxs = {s["name"]: s["max"] for s in spec["slots"]}
    picks = json.load(open(os.path.join(PEOPLE, "picks.json")))
    out = os.path.join(PEOPLE, "ship")
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    if preview:
        os.makedirs(preview, exist_ok=True)
    total = 0
    for v in VOICES:
        for cry in CRIES:
            p = picks[v][cry]
            x, sr = read_audio(os.path.join(PEOPLE, "takes", v, p["take"]))
            y, info = process(x, sr, v, cry, maxs[cry])
            write_wav(os.path.join(out, "%s_%s.wav" % (v, cry)), y, SHIP_RATE)
            if preview:
                write_wav(os.path.join(preview, "%s_%s.wav" % (v, cry)), y, SHIP_RATE)
            total += len(y)
            print("%-8s %-7s %-14s %s" % (v, cry, p["take"], info))
    print("%.1f s in all, ~%.0f KB ADPCM" % (total / SHIP_RATE, total / 16 * 9 / 1024))


if __name__ == "__main__":
    main()
