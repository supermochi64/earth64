#!/usr/bin/env python3
"""A listening check of a recorded song (a WAV from tests/n64/emu/temple_music.py or music_check.py --record), by
analysis: level, peaks and clipping, gaps, the key it is in, and -- given the loop's length -- whether the second
pass repeats the first (a seamless, steady loop: the self-similarity of the spectrogram at that lag).

   python3 tools/music/listen.py WAV [--loop SECONDS] [--json OUT]
Needs numpy (any venv)."""
import json
import math
import sys
import wave

import numpy as np

KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
# Krumhansl-Kessler key profiles
MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def load(path):
    with wave.open(path) as w:
        rate, n, ch = w.getframerate(), w.getnframes(), w.getnchannels()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float64) / 32768.0
    return rate, x.reshape(-1, ch)


def spectrogram(mono, rate, hop=0.05, win=4096):
    h = int(rate * hop)
    frames = [mono[i:i + win] for i in range(0, len(mono) - win, h)]
    w = np.hanning(win)
    return np.array([np.abs(np.fft.rfft(f * w)) for f in frames]), np.fft.rfftfreq(win, 1.0 / rate), hop


def main():
    path = sys.argv[1]
    loop = float(sys.argv[sys.argv.index("--loop") + 1]) if "--loop" in sys.argv else None
    rate, x = load(path)
    mono = x.mean(axis=1)
    dur = len(mono) / rate
    peak = np.abs(x).max()
    clipped = int((np.abs(x) >= 32767 / 32768.0).sum())
    sec = [mono[i:i + rate] for i in range(0, len(mono) - rate, rate)]
    rms = np.array([20 * math.log10(max(1e-9, math.sqrt((s * s).mean()))) for s in sec])
    quiet = [i for i, r in enumerate(rms) if r < -45]
    S, freqs, hop = spectrogram(mono, rate)
    # the key: chroma of the spectrogram's peaks (60 Hz .. 2 kHz)
    m = (freqs > 60) & (freqs < 2000)
    pcs = (np.round(12 * np.log2(freqs[m] / 440.0)) + 9) % 12
    chroma = np.zeros(12)
    E = S[:, m] ** 2
    for k in range(12):
        chroma[k] = E[:, pcs == k].sum()
    chroma /= chroma.sum()
    best = max(((np.corrcoef(np.roll(prof, k), chroma)[0, 1], KEYS[k] + (" major" if prof is MAJ else " minor"))
                for prof in (MAJ, MIN) for k in range(12)))
    cen = float((S * freqs).sum() / S.sum())
    out = dict(file=path, seconds=round(dur, 1), peak_dbfs=round(20 * math.log10(max(peak, 1e-9)), 1), clipped=clipped,
               rms_db_mean=round(float(rms.mean()), 1), rms_db_min=round(float(rms.min()), 1), rms_db_max=round(float(rms.max()), 1),
               quiet_seconds=quiet[:20], key=best[1], key_r=round(float(best[0]), 2), centroid_hz=round(cen),
               chroma={KEYS[k]: round(float(chroma[k]), 3) for k in np.argsort(-chroma)[:7]})
    if loop:
        lag = int(round(loop / hop))
        L = np.log1p(S[:, m] * 50)
        sims = []
        for i in range(0, len(L) - lag):
            a, b = L[i], L[i + lag]
            sims.append(float((a * b).sum() / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9)))
        sims = np.array(sims)
        # (a lag one beat off as a reference: the music's self-similarity by chance)
        out["loop_similarity_median"] = round(float(np.median(sims)), 3) if len(sims) else None
        out["loop_similarity_p10"] = round(float(np.percentile(sims, 10)), 3) if len(sims) else None
        out["loop_frames_compared"] = len(sims)
        off = int(round(0.37 * loop / hop))
        ref = [float((L[i] * L[i + off]).sum() / (np.linalg.norm(L[i]) * np.linalg.norm(L[i + off]) + 1e-9)) for i in range(0, len(L) - off)]
        out["unrelated_lag_similarity_median"] = round(float(np.median(ref)), 3)
    print(json.dumps(out, indent=1))
    if "--json" in sys.argv:
        json.dump(out, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1)


if __name__ == "__main__":
    main()
