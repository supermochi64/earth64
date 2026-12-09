"""Analyse a reference song for an N64 arrangement: tempo + beat grid, key, chords per beat (chroma templates),
the lead melody (pyin on the harmonic part, the strongest pitched line), the bass (lowest chroma per beat),
drum hits (kick/snare/hat from band onsets) and a section map (repeats by beat-synchronous chroma similarity).
   python analyze.py SONG.mp3 OUT.json      (needs librosa)"""
import json
import sys

import librosa
import numpy as np

src, out = sys.argv[1], sys.argv[2]
y, sr = librosa.load(src, sr=22050, mono=True)
dur = len(y) / sr
yh, yp = librosa.effects.hpss(y)
tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units='frames')
tempo = float(np.atleast_1d(tempo)[0])
bt = librosa.frames_to_time(beats, sr=sr)

# key (Krumhansl profiles on the whole song's chroma)
chroma = librosa.feature.chroma_cqt(y=yh, sr=sr)
prof_maj = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
prof_min = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
cm = chroma.mean(axis=1)
names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
best = max(((np.corrcoef(cm, np.roll(p, k))[0, 1], names[k] + (' major' if m == 0 else ' minor')) for m, p in enumerate((prof_maj, prof_min)) for k in range(12)))

# chords per beat: major/minor/7 templates on beat-synchronous chroma
cs = librosa.util.sync(chroma, beats, aggregate=np.median)
tmpl = {}
for r in range(12):
    for q, iv in (('', (0, 4, 7)), ('m', (0, 3, 7)), ('7', (0, 4, 7, 10)), ('m7', (0, 3, 7, 10))):
        v = np.zeros(12); v[[(r + i) % 12 for i in iv]] = 1
        tmpl[names[r] + q] = v / np.linalg.norm(v)
chords = []
for i in range(cs.shape[1]):
    c = cs[:, i] / (np.linalg.norm(cs[:, i]) + 1e-9)
    chords.append(max(tmpl, key=lambda k: float(tmpl[k] @ c)))

# bass: chroma of the low band per beat
yl = librosa.effects.harmonic(librosa.resample(y, orig_sr=sr, target_sr=sr))
cl = librosa.feature.chroma_cqt(y=yh, sr=sr, fmin=librosa.note_to_hz('C1'), n_octaves=3)
cls = librosa.util.sync(cl, beats, aggregate=np.median)
bass = [names[int(np.argmax(cls[:, i]))] for i in range(cls.shape[1])]

# melody: pyin over the harmonic part (C3..C6), as midi per 1/4 beat
f0, vf, vp = librosa.pyin(yh, fmin=librosa.note_to_hz('C3'), fmax=librosa.note_to_hz('C6'), sr=sr, frame_length=2048, hop_length=256)
ft = librosa.times_like(f0, sr=sr, hop_length=256)
mel = []
grid = []
for i in range(len(bt) - 1):
    for q in range(4):
        grid.append(bt[i] + (bt[i + 1] - bt[i]) * q / 4)
for g0, g1 in zip(grid, grid[1:]):
    sel = (ft >= g0) & (ft < g1) & vf & (vp > 0.5)
    mel.append(int(round(float(np.median(librosa.hz_to_midi(f0[sel]))))) if sel.sum() >= 2 else None)

# drums: onsets in low / mid / high bands of the percussive part, per 1/4 beat
S = np.abs(librosa.stft(yp, n_fft=1024, hop_length=256))
fr = librosa.fft_frequencies(sr=sr, n_fft=1024)
def band(lo, hi):
    e = S[(fr >= lo) & (fr < hi)].sum(axis=0)
    o = np.maximum(0, np.diff(e, prepend=e[0]))
    return o / (o.max() + 1e-9)
bands = {'kick': band(30, 150), 'snare': band(1500, 4000), 'hat': band(7000, 11000)}
st = librosa.times_like(S[0], sr=sr, hop_length=256)
drums = {}
for k, o in bands.items():
    thr = np.percentile(o, 93)
    drums[k] = [int(o[(st >= g0) & (st < g1)].max(initial=0) > thr) for g0, g1 in zip(grid, grid[1:])]

# sections: beat-chroma self-similarity, bars of 4 beats, cluster by cosine
bars = [cs[:, i:i + 4].mean(axis=1) for i in range(0, cs.shape[1] - 3, 4)]
labels, protos = [], []
for b in bars:
    b = b / (np.linalg.norm(b) + 1e-9)
    sims = [float(b @ p) for p in protos]
    if sims and max(sims) > 0.93:
        labels.append(int(np.argmax(sims)))
    else:
        protos.append(b); labels.append(len(protos) - 1)
rms = librosa.util.sync(librosa.feature.rms(y=y), beats)[0]

json.dump(dict(duration=dur, tempo=tempo, beats=[round(float(t), 3) for t in bt], key=best[1], key_r=round(float(best[0]), 3),
               chords=chords, bass=bass, melody=mel, drums=drums, bar_labels=labels,
               energy=[round(float(e), 4) for e in rms]), open(out, 'w'))
print('duration %.1f s, tempo %.1f, %d beats, key %s (%.2f)' % (dur, tempo, len(bt), best[1], best[0]))
print('bars', len(labels), 'sections', ''.join(chr(65 + l) if l < 26 else '?' for l in labels))
