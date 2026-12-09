"""The lead line of a dense mix: per 1/4 beat, the strongest CQT peak between C4 and C7 of the harmonic part
(relative to its frame median), plus pyin's voiced probability spread. python topline.py SONG analysis.json OUT.json"""
import json, sys
import librosa, numpy as np
src, an, out = sys.argv[1:4]
A = json.load(open(an)); bt = np.array(A['beats'])
y, sr = librosa.load(src, sr=22050, mono=True)
yh = librosa.effects.harmonic(y, margin=3.0)
hop = 256
C = np.abs(librosa.cqt(yh, sr=sr, hop_length=hop, fmin=librosa.note_to_hz('C4'), n_bins=36 * 3, bins_per_octave=36))
ft = librosa.times_like(C[0], sr=sr, hop_length=hop)
grid = [bt[i] + (bt[i + 1] - bt[i]) * q / 4 for i in range(len(bt) - 1) for q in range(4)]
line, conf = [], []
for g0, g1 in zip(grid, grid[1:]):
    sel = (ft >= g0) & (ft < g1)
    if not sel.any(): line.append(None); conf.append(0); continue
    v = C[:, sel].mean(axis=1)
    k = int(np.argmax(v)); c = float(v[k] / (np.median(v) + 1e-9))
    line.append(int(round(60 + k / 3))); conf.append(round(c, 2))
f0, vf, vp = librosa.pyin(yh, fmin=librosa.note_to_hz('C4'), fmax=librosa.note_to_hz('C7'), sr=sr, frame_length=2048, hop_length=hop)
print('pyin voiced prob percentiles', np.nanpercentile(vp, [50, 75, 90, 99]))
json.dump(dict(line=line, conf=conf), open(out, 'w'))
