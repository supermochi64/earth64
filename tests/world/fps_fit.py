#!/usr/bin/env python3
"""Fits the world suite's static frame-time model (tests/world/fps_model.mjs) to ares measurements and writes its
coefficients and error to tests/world/fps_model.json.

Data: every place directory given (default out/world/*/) that has rom.blob (or rom.z64), views.json and an
ares_prof.json measured on that same blob. Per camera: the model's features (from where ares found the camera:
camAt) against ares' RSP ms and CPU ms (the frame's graphics task, the game thread's work).

  python3 tests/world/fps_fit.py [DIR ...] [--write] [--table] [--trust]

RSP ms = intercept + a non-negative weight per feature (triangles drawn, vertices, G_VTX commands, texture loads,
...); CPU ms likewise; fps = min(cap, k / (max(rsp, cpu) + overhead)). The error is from leave-one-place-out
cross-validation (each place predicted by a fit without it): what to expect on a place the fit never saw."""
import glob
import json
import os
import struct
import subprocess
import sys

import numpy as np
from scipy.optimize import nnls, minimize

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cams  # noqa: E402


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

RSP_F = ["drawn", "verts", "vloads", "loads", "tluts", "cmds", "chunks", "nearClip", "alphaTris", "xluTris"]
CPU_F = ["chunks", "allChunks", "objects", "vloads", "cmds"]


def rows_of(d):
    blob = d + "/rom.blob" if os.path.exists(d + "/rom.blob") else d + "/rom.z64"
    if not (os.path.exists(blob) and os.path.exists(d + "/views.json") and os.path.exists(d + "/ares_prof.json")):
        return []
    if os.path.getmtime(d + "/ares_prof.json") < os.path.getmtime(blob) - 1 and "--trust" not in sys.argv:
        return []  # (measured on an older blob; --trust: the pairs are known to match)
    a = json.load(open(d + "/ares_prof.json"))
    meas = {v["view"]: v for v in a.get("views", [])}
    with open(blob, "rb") as f:
        if blob.endswith(".z64"):
            f.seek(_blob_at(f))
        ext = struct.unpack(">h", f.read(0x3A)[0x38:0x3A])[0]
    cl = cams.plan(json.load(open(d + "/views.json")), ext)
    for c in cl:
        if c["name"] in meas and meas[c["name"]].get("camAt"):
            c["camAt"] = meas[c["name"]]["camAt"]
    tmp = d + "/.fit_cams.json"
    json.dump(cl, open(tmp, "w"))
    r = subprocess.run(["node", os.path.join(HERE, "fps_model.mjs"), blob, tmp, "--coef", "/dev/null"], capture_output=True, text=True)
    os.remove(tmp)
    if r.returncode:
        print("fps_model failed on", d, r.stderr[-300:], file=sys.stderr)
        return []
    out = []
    for m in json.loads(r.stdout):
        v = meas.get(m["name"])
        if not v or not isinstance(v.get("rsp"), dict) or not isinstance(v.get("cpu"), dict):
            continue
        # how far the camera ares measured at is from where the model puts it (the wall pull-in emulated; ares_prof
        # gives up waiting after 40 s and measures wherever the camera is: such a view is not the planned one)
        off = sum((a - b) ** 2 for a, b in zip(m["eye"], m["eyeModel"])) ** 0.5 if m.get("eyeModel") else 0.0
        out.append(dict(place=os.path.basename(d.rstrip("/")), view=m["name"], f=m["f"], rsp=v["rsp"]["mean"], cpu=v["cpu"]["mean"], fps=v["fps"],
                        chunks=v.get("chunks"), missing=v.get("missing", 0), camAt=bool(v.get("camAt")), off=off))
    return out


def fit_lin(rows, feats, target):
    X = np.array([[1.0] + [r["f"].get(k, 0) for k in feats] for r in rows])
    y = np.array([r[target] for r in rows])
    # scale the columns so NNLS sees comparable magnitudes; the intercept may be anything (split it in + and -)
    sc = np.maximum(1e-9, np.abs(X).max(axis=0))
    Xs = X / sc
    A = np.hstack([Xs[:, :1], -Xs[:, :1], Xs[:, 1:]])
    w, _ = nnls(A, y)
    b = (w[0] - w[1]) / sc[0]
    ws = w[2:] / sc[1:]
    return dict(intercept=float(b), w={k: float(v) for k, v in zip(feats, ws) if v > 0})


def lin(m, f):
    return m["intercept"] + sum(w * f.get(k, 0) for k, w in m["w"].items())


def fit_fps(rows, rspm, cpum, use_pred=False):
    """fps = min(cap, k / (max(rsp, cpu) + overhead)) on the measured ms (the shape of the frame-time -> fps curve)"""
    T = np.array([max(lin(rspm, r["f"]), lin(cpum, r["f"])) if use_pred else max(r["rsp"], r["cpu"]) for r in rows])
    F = np.array([r["fps"] for r in rows])

    def loss(p):
        k, o = p
        return float(np.sum((np.minimum(30.0, k / np.maximum(1.0, T + o)) - F) ** 2))
    res = minimize(loss, [1000.0, 0.5], method="Nelder-Mead")
    return dict(k=float(res.x[0]), overhead=float(res.x[1]), cap=30.0)


def predict(c, f):
    rsp, cpu = lin(c["rsp"], f), lin(c["cpu"], f)
    return rsp, cpu, min(c["fps"]["cap"], c["fps"]["k"] / (max(rsp, cpu) + c["fps"]["overhead"]))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dirs = args or sorted(glob.glob("out/world/*/"))
    rows = []
    for d in dirs:
        rows += rows_of(d.rstrip("/"))
    n0 = len(rows)
    lost = [r for r in rows if r["off"] > 300]
    for r in lost:
        print("not where planned (%.0f units off): %s %s (ares fps %.1f, cpu %.1f ms): left out" % (r["off"], r["place"], r["view"], r["fps"], r["cpu"]))
    offs = sorted(r["off"] for r in rows if r["camAt"] and r["off"] <= 300)
    if offs:
        print("the model's camera vs where ares found it: median %.1f, 95%% %.1f units" % (offs[len(offs) // 2], offs[int(len(offs) * 0.95)]))
    # (a forced ACT_FREEFALL in older ares_prof runs left the game logic at 70-85 ms in some views: not the level)
    for r in rows:
        if r["cpu"] > 45 and r["off"] <= 300:
            print("game logic stuck (cpu %.1f ms): %s %s: left out" % (r["cpu"], r["place"], r["view"]))
    rows = [r for r in rows if not r["missing"] and r["off"] <= 300 and r["cpu"] <= 45]
    print("%d of %d cameras usable (pages missing or camera elsewhere: left out)" % (len(rows), n0))
    places = sorted(set(r["place"] for r in rows))
    print("%d cameras from %d places" % (len(rows), len(places)))
    if len(places) < 3:
        sys.exit("not enough data")
    full = dict(rsp=fit_lin(rows, RSP_F, "rsp"), cpu=fit_lin(rows, CPU_F, "cpu"))
    full["fps"] = fit_fps(rows, full["rsp"], full["cpu"])
    # leave one place out
    errs = dict(rsp=[], cpu=[], fps=[])
    pred_rows = []
    for p in places:
        tr = [r for r in rows if r["place"] != p]
        te = [r for r in rows if r["place"] == p]
        c = dict(rsp=fit_lin(tr, RSP_F, "rsp"), cpu=fit_lin(tr, CPU_F, "cpu"))
        c["fps"] = fit_fps(tr, c["rsp"], c["cpu"])
        for r in te:
            rsp, cpu, fps = predict(c, r["f"])
            errs["rsp"].append(rsp - r["rsp"])
            errs["cpu"].append(cpu - r["cpu"])
            errs["fps"].append(fps - r["fps"])
            pred_rows.append((r, rsp, cpu, fps))
    E = {k: float(np.sqrt(np.mean(np.square(v)))) for k, v in errs.items()}
    A = {k: float(np.max(np.abs(v))) for k, v in errs.items()}
    # the verdicts: a camera under 29.5 fps / a place's min under 25 (report.md's flag)
    agree = sum((fps < 29.5) == (r["fps"] < 29.5) for r, _, _, fps in pred_rows)
    print("leave-one-place-out RMS error: rsp %.2f ms, cpu %.2f ms, fps %.2f (max abs: rsp %.1f, cpu %.1f, fps %.1f)" % (
        E["rsp"], E["cpu"], E["fps"], A["rsp"], A["cpu"], A["fps"]))
    print("camera under 29.5 fps: model and ares agree on %d of %d" % (agree, len(pred_rows)))
    by_place = {}
    for r, _, _, fps in pred_rows:
        by_place.setdefault(r["place"], []).append((r["fps"], fps))
    flag = sum((min(a for a, _ in v) < 25) == (min(b for _, b in v) < 25) for v in by_place.values())
    print("place min under 25 fps: agree on %d of %d places" % (flag, len(by_place)))
    if "--table" in sys.argv:
        for r, rsp, cpu, fps in sorted(pred_rows, key=lambda t: abs(t[1] - t[0]["rsp"]), reverse=True)[:25]:
            print("%-22s %-9s rsp %5.1f pred %5.1f | cpu %5.1f pred %5.1f | fps %4.1f pred %4.1f | drawn %d chunks %d" % (
                r["place"], r["view"], r["rsp"], rsp, r["cpu"], cpu, r["fps"], fps, r["f"]["drawn"], r["f"]["chunks"]))
    print("rsp:", json.dumps(full["rsp"]))
    print("cpu:", json.dumps(full["cpu"]))
    print("fps:", json.dumps(full["fps"]))
    if "--write" in sys.argv:
        full["error"] = dict(rsp=round(E["rsp"], 2), cpu=round(E["cpu"], 2), fps=round(E["fps"], 2), maxRsp=round(A["rsp"], 1), maxCpu=round(A["cpu"], 1))
        full["data"] = dict(cameras=len(rows), places=len(places), agree295=[agree, len(pred_rows)], agreeMin25=[flag, len(by_place)])
        json.dump(full, open(os.path.join(HERE, "fps_model.json"), "w"), indent=1)
        print("wrote tests/world/fps_model.json")


if __name__ == "__main__":
    main()
