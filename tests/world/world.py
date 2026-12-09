#!/usr/bin/env python3
"""The world suite runner (docs/WORLD_QA.md, docs/knowledge/engineering/suite-speed.md). For each place of
tests/world/places.json:

  gen     scene -> ROM + blob (tools/generate.mjs), probes, camera spots, the static frame-time model's features
          (tests/world/fps_model.mjs), the signs' lint; [full] the software preview (top view)
  shots   the fixed in-game shot set (tests/world/shots.py, mupen64plus + GLideN64 on the GPU)
  play    gameplay + border checks (tests/n64/emu/play_test.py), headless (null video plugin), split into parts that
          run side by side: one for the ground / roof / wall / kick / car / star / fps checks, the border runs in
          --play-shards shards (each run from the same saved state); [full] the play test's pictures are
          rendered afterwards from savestates (tests/world/state_shots.py)
  fps     mupen64plus (HLE) game fps at 8 views (headless), the fps model's prediction for every camera of the set,
          and [full] ares (cycle-accurate RSP) at street0 + overview (the sheet's pictures + the model's running
          check) + every camera the model puts near or over the frame budget (--ares all: every camera, as before)
  sheet   [full] one contact sheet per place, as soon as its jobs are done; the index sheet + report at the end

All places x steps form one job graph, run by a resource-aware scheduler: CPU slots (--jobs, default the core
count), the RAM actually free (each job's peak RSS is measured and remembered: out/world/_jobstats.json), GL slots
for the GPU jobs, ares slots; the job with the longest path of work behind it first.

Tiers: --tier full (default: everything) and --tier quick (gen + lint + play + fps model and mupen fps, no shots,
sheets or ares; on the places marked "quick" in places.json unless ids or --all are given).

Every step is cached: it reruns only when its inputs changed (the scene, the generator code + assets, the base,
the step's own scripts). Outputs: out/world/<id>/..., out/world/sheets/<id>.jpg, out/world/index.jpg.

  python3 tests/world/world.py [--tier quick|full] [--steps gen,shots,play,fps] [--no-ares] [--ares sample|all]
                               [--jobs N] [--force STEPS|all] [--lean] [--all] [ids...]
"""
import argparse
import hashlib
import json
import math
import os
import queue
import resource
import shutil
import signal
import subprocess
import sys
import threading
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
os.chdir(ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests", "world"))
import cams as CAMS  # noqa: E402


def _blob_at(f):
    """where the level blob starts: 8 MB (bases since Dec 2026) or 16 MB (older ROMs)"""
    for at in (0x00800000, 0x01000000):
        f.seek(at)
        if f.read(4) == b"E64L":
            return at
    return 0x01000000

PY = os.environ.get("PYTHON", sys.executable)
SM64_ROM = os.environ.get("SM64_ROM", "")
GLIDEN64 = os.environ.get("GLIDEN64", os.path.expanduser("~/.local/src/n64plugins/GLideN64/build/plugin/Release/mupen64plus-video-GLideN64.so"))
OUT = "out/world"
ALL_STEPS = ["gen", "shots", "play", "fps", "landmarks"]  # (landmarks: only places with landmark models do anything)
EMU = "tests/n64/emu"
PLAY_FILES = [EMU + "/play_test.py", EMU + "/e64lib.py", EMU + "/nullvideo.c", EMU + "/e64_mupen.cfg"]
FPS_FILES = [EMU + "/mupen_fps.py", EMU + "/e64lib.py", EMU + "/nullvideo.c", "tests/world/ares_prof.py", "tests/world/cams.py",
             "tests/world/fps_model.mjs", "tests/world/fps_model.json", "web/js/n64/dlsim.js"]
# the fast emulator setup (tests/n64/emu/e64lib.py): own config (audio lists skipped, no GLideN64 copies to RDRAM)
FAST = {"E64_FAST": "1"}
HEADLESS = {"E64_FAST": "1", "E64_HEADLESS": "1"}
# the frame budget the ares check is for: a view whose predicted frame time comes within the model's error of it
# is measured (tests/world/fps_model.json holds the error)
BUDGET_MS = 31.5
# a landmark camera whose picture holds less of the model than this fails the landmarks step (web/js/n64/lmcams.js
# LM_VIEW_MIN_COVER: the same bound for its own estimate)
LM_MIN_COVER = 0.06


def digest_files(paths):
    h = hashlib.sha1()
    for p in paths:
        if os.path.isdir(p):
            for d, _, fs in sorted(os.walk(p)):
                for fn in sorted(fs):
                    q = os.path.join(d, fn)
                    st = os.stat(q)
                    h.update(("%s %d %d\n" % (q, st.st_size, int(st.st_mtime))).encode())
        elif os.path.exists(p):
            st = os.stat(p)
            h.update(("%s %d %d\n" % (p, st.st_size, int(st.st_mtime))).encode())
    return h.hexdigest()[:16]


def last_json_line(path):
    try:
        for line in reversed(open(path).read().splitlines()):
            line = line.strip()
            if line.startswith("{"):
                return json.loads(line)
    except Exception:
        pass
    return None


def load(path, default=None):
    try:
        return json.load(open(path))
    except Exception:
        return default


def mem_available():
    for line in open("/proc/meminfo"):
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) * 1024
    return 8 << 30


def rss_of(pid):
    try:
        for line in open("/proc/%d/status" % pid):
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) * 1024
    except OSError:
        pass
    return 0


# ---------------------------------------------------------------------------------------------- running a process
class Proc:
    """one command in a systemd scope of its own slice (an OOM there never takes the session down); wait() ->
    (rc, seconds, peak RSS bytes) -- the peak from the kernel's rusage of the command itself (the scope execs it)"""

    def __init__(self, cmd, log, timeout, mem="3G", cwd=None, env=None):
        self.t0 = time.time()
        self.log = open(log, "w")
        self.timeout = timeout
        self.p = subprocess.Popen(["systemd-run", "--user", "--scope", "--slice=earth64.slice", "-p", "MemoryMax=" + mem, "-q", "--"] + cmd,
                                  stdout=self.log, stderr=subprocess.STDOUT, cwd=cwd, env={**os.environ, **(env or {})}, start_new_session=True)

    def wait(self):
        killer = threading.Timer(self.timeout, self._kill)
        killer.start()
        try:
            _, status, ru = os.wait4(self.p.pid, 0)
        finally:
            killer.cancel()
        self.p.returncode = os.waitstatus_to_exitcode(status)
        rc = -999 if getattr(self, "timed_out", False) else self.p.returncode
        if rc == -999:
            self.log.write("\nTIMEOUT after %d s\n" % self.timeout)
        self.log.close()
        return rc, time.time() - self.t0, ru.ru_maxrss * 1024

    def _kill(self):
        self.timed_out = True
        try:
            os.killpg(self.p.pid, signal.SIGKILL)
        except OSError:
            pass


# ---------------------------------------------------------------------------------------------- the job graph
class Job:
    def __init__(self, name, place, kind, fn, deps=(), cpu=1, gl=0, ares=0, est=10.0):
        self.name, self.place, self.kind, self.fn = name, place, kind, fn
        self.deps = list(deps)
        self.children = []
        self.cpu, self.gl, self.ares = cpu, gl, ares
        self.est = est
        self.rank = None
        self.state = "wait"  # wait, run, done, skip
        self.pid = None
        self.rss_est = 300 << 20
        self.result = None

    def __repr__(self):
        return self.name


class Scheduler:
    def __init__(self, jobs, cpus, gls, ares_slots, stats, log=print):
        self.jobs = jobs
        self.cpus, self.gls, self.ares_slots = cpus, gls, ares_slots
        self.stats = stats
        self.log = log
        self.q = queue.Queue()
        self.lock = threading.Lock()
        for j in jobs:
            for d in j.deps:
                d.children.append(j)
            s = stats.get(j.kind + "/" + j.place) or stats.get(j.kind) or {}
            if s.get("seconds"):
                j.est = s["seconds"]
            if s.get("rss"):
                j.rss_est = s["rss"]

        def rank(j):
            if j.rank is None:
                j.rank = j.est + max([rank(c) for c in j.children] or [0])
            return j.rank
        for j in jobs:
            rank(j)

    def fits(self, j, used_cpu, used_gl, used_ares, running):
        if used_cpu + j.cpu > self.cpus or used_gl + j.gl > self.gls or used_ares + j.ares > self.ares_slots:
            return False
        if not running:
            return True
        # RAM: what is free now, less what the running jobs are still expected to grow by, keeps a reserve
        growth = sum(max(0, r.rss_est - rss_of(r.pid)) for r in running if r.pid)
        return mem_available() - growth - (600 << 20) >= j.rss_est

    def run(self):
        running = []
        while True:
            ready = [j for j in self.jobs if j.state == "wait" and all(d.state in ("done", "skip") for d in j.deps)]
            if not ready and not running:
                break
            ready.sort(key=lambda j: -j.rank)
            used_cpu = sum(j.cpu for j in running)
            used_gl = sum(j.gl for j in running)
            used_ares = sum(j.ares for j in running)
            for j in ready:
                if self.fits(j, used_cpu, used_gl, used_ares, running):
                    j.state = "run"
                    j.t0 = time.time()
                    running.append(j)
                    used_cpu += j.cpu
                    used_gl += j.gl
                    used_ares += j.ares
                    threading.Thread(target=self._exec, args=(j,), daemon=True).start()
            if not running:
                continue
            try:
                j = self.q.get(timeout=2.0)
            except queue.Empty:
                continue
            running.remove(j)

    def _exec(self, j):
        try:
            j.result = j.fn(j)
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            j.result = dict(error=repr(e))
        j.seconds = time.time() - j.t0
        j.state = "done"
        self.q.put(j)


# ---------------------------------------------------------------------------------------------- one place
class Place:
    def __init__(self, p):
        self.p = p
        self.id = p["id"]
        self.scene = p.get("scene") or "out/scenes/world/" + self.id
        self.dir = os.path.join(OUT, self.id)
        self.rom = os.path.join(self.dir, "rom.z64")
        os.makedirs(self.dir, exist_ok=True)
        self.status = load(os.path.join(self.dir, "status.json"), {})
        self.lock = threading.RLock()

    def save(self):
        with self.lock:
            tmp = os.path.join(self.dir, "status.json.tmp")
            json.dump(self.status, open(tmp, "w"), indent=1)
            os.replace(tmp, os.path.join(self.dir, "status.json"))

    def key_ok(self, step, key, force):
        return not force and self.status.get(step, {}).get("key") == key

    def rom_key(self):
        return self.status.get("gen", {}).get("key")

    def gen_ok(self):
        return self.status.get("gen", {}).get("ok")

    def rel(self, path):
        """a path of this place as seen from tests/n64/emu (the emulator scripts run there)"""
        return os.path.relpath(path, EMU)


class Suite:
    def __init__(self, a):
        self.a = a
        self.full = a.tier == "full"
        self.stats = load(OUT + "/_jobstats.json", {})
        self.stats_lock = threading.Lock()
        self.ares_ports = list(range(int(os.environ.get("E64_ARES_PORT", "9871")), int(os.environ.get("E64_ARES_PORT", "9871")) + 400, 20))
        self.port_lock = threading.Lock()
        self.timing = {}

    # every finished process feeds the estimates (seconds and peak RSS per kind and per place)
    def note(self, kind, place, seconds, rss):
        with self.stats_lock:
            for k in (kind, kind + "/" + place):
                s = self.stats.setdefault(k, {})
                s["seconds"] = round(seconds if "seconds" not in s else 0.5 * s["seconds"] + 0.5 * seconds, 2)
                s["rss"] = max(s.get("rss", 0), rss)
            self.timing.setdefault(kind, []).append(seconds)

    def proc(self, job, kind, cmd, log, timeout, mem="3G", cwd=None, env=None):
        p = Proc(cmd, log, timeout, mem=mem, cwd=cwd, env=env)
        job.pid = p.p.pid
        rc, dt, rss = p.wait()
        job.pid = None
        self.note(kind, job.place, dt, rss)
        return rc, dt

    def fresh_save(self, pl, tag):
        d = os.path.abspath(os.path.join(pl.dir, "tmp", tag))
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d)
        return d

    # ------------------------------------------------------------------ gen
    def gen(self, pl, code_key, force):
        if not os.path.exists(os.path.join(pl.scene, "scene.json")):
            pl.status["gen"] = dict(ok=False, error="no scene (tests/world/fetch.sh)", key=None)
            pl.save()
            return None
        key = code_key + "/" + digest_files([pl.scene])
        if pl.key_ok("gen", key, force) and os.path.exists(pl.rom) and pl.status["gen"].get("ok"):
            return "cached"
        return key

    def run_gen(self, job, pl, key):
        d = pl.dir
        rc, dt = self.proc(job, "gen", ["node", "tools/generate.mjs", "--scene", pl.scene, "--rom", SM64_ROM, "--out", pl.rom, "--blob", d + "/rom.blob",
                                        "--base-dir", OUT + "/_base", "--bps", "none", "--signs-json", d + "/signs.json",
                                        "--props-json", d + "/props.json", "--cars-json", d + "/cars.json", "--trees-json", d + "/trees.json", "--landmarks-json", d + "/landmarks.json"], d + "/gen.log", 600, mem="4G")
        st = dict(ok=rc == 0 and os.path.exists(pl.rom), rc=rc, seconds=round(dt, 1), key=key)
        if st["ok"]:
            shutil.copy(OUT + "/_base/earth64-base.elf", d + "/rom.elf")
            stats = {}
            for line in open(d + "/gen.log"):
                parts = line.split()
                if len(parts) == 2 and line.startswith("  "):
                    try:
                        stats[parts[0]] = float(parts[1])
                    except ValueError:
                        pass
                if line.startswith("wrote") and " in " in line:
                    try:
                        st["genSeconds"] = float(line.rsplit(" in ", 1)[1].split()[0])
                    except ValueError:
                        pass
            st["stats"] = {k: stats[k] for k in ("triangles", "vertices", "chunks", "textureLoads", "surfaces", "buildings", "trees", "ramUse",
                                                  "blobBytes", "imageBytes", "pages", "textureBytes", "groundTris", "wallTris") if k in stats}
            st["romBytes"] = os.path.getsize(pl.rom)
            st["romSha1"] = hashlib.sha1(open(pl.rom, "rb").read()).hexdigest()
            sg = load(d + "/signs.json") or {}
            st["lint"] = len(sg.get("lint", [])) if sg else None
            t0 = time.time()
            r1 = subprocess.run(["node", "tests/n64/emu/probes.mjs", pl.rom], capture_output=True, text=True)
            open(d + "/rom.probes.json", "w").write(r1.stdout)
            r2 = subprocess.run(["node", "tests/world/views.mjs", pl.rom, "4"], capture_output=True, text=True)
            open(d + "/views.json", "w").write(r2.stdout)
            st["probes"] = r1.returncode == 0 and r2.returncode == 0
            # the first view (bug A-003): nothing between Mario and the start camera (tests/world/spawn_view.mjs)
            r3 = subprocess.run(["node", "tests/world/spawn_view.mjs", pl.rom], capture_output=True, text=True)
            try:
                st["spawnView"] = json.loads(r3.stdout.strip().splitlines()[-1])
            except (ValueError, IndexError):
                st["spawnView"] = dict(ok=False, error=(r3.stderr or r3.stdout)[-300:])
            # every plane spot takes off and climbs out without a hit (bug A-013; headless mupen, ~3 s a spot)
            r4 = subprocess.run([PY, "tests/n64/emu/plane_spots_all.py", pl.rom, d + "/spots"], capture_output=True, text=True,
                                env=dict(os.environ, **HEADLESS), timeout=1200)
            try:
                st["planeSpots"] = json.loads(r4.stdout.strip().splitlines()[-1])
            except (ValueError, IndexError):
                st["planeSpots"] = dict(ok=False, error=(r4.stderr or r4.stdout)[-300:])
            if r1.returncode or r2.returncode:
                st["ok"] = False
                st["error"] = "probes/views: " + (r1.stderr + r2.stderr)[-400:]
            st["postSeconds"] = round(time.time() - t0, 1)
        else:
            st["error"] = open(d + "/gen.log").read()[-600:]
        # everything after gen depends on the ROM -- unless it came out byte for byte the same (a --lean run deleted it
        # and the inputs did not change: the generator is deterministic); then the later steps' results stand and
        # their jobs (already in the graph) skip themselves
        old = pl.status.get("gen") or {}
        pl.kept = bool(st["ok"] and old.get("romSha1") and old.get("romSha1") == st.get("romSha1"))
        if pl.kept and old.get("previewKey"):
            st["previewKey"] = old["previewKey"]
        pl.status["gen"] = st
        if not pl.kept:
            for s in ("shots", "play", "fps", "signs", "props", "cars", "map", "landmarks"):
                pl.status.pop(s, None)
            out = pl.dir + "/play"
            for fn in os.listdir(out) if os.path.isdir(out) else []:
                if fn.startswith("part_") or fn == "result.json":  # (an earlier run's)
                    os.remove(os.path.join(out, fn))
        pl.save()

    def model(self, pl):
        """the suite's cameras (cams.py) + what the fps model sees and predicts from each (fps_model.mjs)"""
        views = load(pl.dir + "/views.json")
        with open(pl.rom, "rb") as f:
            f.seek(_blob_at(f) + 0x38)
            ext = int.from_bytes(f.read(2), "big", signed=True)
        cl = CAMS.plan(views, ext)
        json.dump(cl, open(pl.dir + "/cams.json", "w"))
        r = subprocess.run(["node", "tests/world/fps_model.mjs", pl.dir + "/rom.blob", pl.dir + "/cams.json"], capture_output=True, text=True)
        if r.returncode == 0:
            open(pl.dir + "/fps_model.json", "w").write(r.stdout)
        else:
            with pl.lock:
                pl.status.setdefault("fps", {})["modelError"] = r.stderr[-400:]

    def preview(self, job, pl):
        if os.path.exists(pl.dir + "/preview/top.png") and pl.status.get("gen", {}).get("previewKey") == pl.rom_key():
            return
        self.proc(job, "preview", ["node", "tests/n64/preview.mjs", pl.dir + "/rom.blob", pl.dir + "/preview", "--top-only"], pl.dir + "/preview.log", 300)
        pl.status["gen"]["previewKey"] = pl.rom_key()
        pl.save()

    # ------------------------------------------------------------------ shots
    def shots_key(self, pl):
        return "%s/%s" % (pl.rom_key(), digest_files(["tests/world/shots.py", EMU + "/e64_mupen.cfg"]))

    def shots(self, job, pl):
        key = self.shots_key(pl)
        env = dict(FAST, E64_SAVE_DIR=self.fresh_save(pl, "shots"))
        rc, dt = self.proc(job, "shots", [PY, "tests/world/shots.py", pl.rom, pl.dir + "/shots", pl.dir + "/views.json"], pl.dir + "/shots.log", 600, env=env)
        shutil.rmtree(env["E64_SAVE_DIR"], ignore_errors=True)
        pl.status["shots"] = dict(ok=rc == 0, rc=rc, seconds=round(dt, 1), key=key, result=load(pl.dir + "/shots/shots.json"))
        pl.save()

    # ------------------------------------------------------------------ signs (optional: --steps ...,signs)
    def signs(self, job, pl):
        key = "%s/%s" % (pl.rom_key(), digest_files(["tests/world/sign_shots.py"]))
        sj = pl.dir + "/signs.json"
        if not os.path.exists(sj):
            pl.status["signs"] = dict(ok=False, error="no signs.json (gen without the sign engine)", key=key)
            pl.save()
            return
        rc, dt = self.proc(job, "signs", [PY, "tests/world/sign_shots.py", pl.rom, sj, pl.dir + "/signshots"], pl.dir + "/signs.log", 600, env=FAST)
        s = load(sj) or {}
        pl.status["signs"] = dict(ok=rc == 0, rc=rc, seconds=round(dt, 1), key=key, placed=len(s.get("placed", [])), lint=len(s.get("lint", [])), stats=s.get("stats"))
        pl.save()

    # ------------------------------------------------------------------ props (optional: --steps ...,props)
    def props(self, job, pl):
        """close-ups of a spread of the level's culture props (tests/world/prop_shots.py): out/world/<id>/propshots/props_sheet.jpg"""
        key = "%s/%s" % (pl.rom_key(), digest_files(["tests/world/prop_shots.py"]))
        pj = pl.dir + "/props.json"
        if not os.path.exists(pj):
            pl.status["props"] = dict(ok=False, error="no props.json (no culture file, or gen without the prop kit)", key=key)
            pl.save()
            return
        rc, dt = self.proc(job, "props", [PY, "tests/world/prop_shots.py", pl.rom, pj, pl.dir + "/propshots"], pl.dir + "/props.log", 600, env=FAST)
        s = load(pj) or {}
        pl.status["props"] = dict(ok=rc == 0, rc=rc, seconds=round(dt, 1), key=key, placed=len(s.get("placed", [])), spans=len(s.get("spans", [])),
                                  lint=len(s.get("lint", [])))
        pl.save()

    # ------------------------------------------------------------------ cars (optional: --steps ...,cars)
    def cars(self, job, pl):
        """close-ups of the parked and drivable cars from four sides (tests/world/car_shots.py): out/world/<id>/carshots/cars_sheet.jpg"""
        key = "%s/%s" % (pl.rom_key(), digest_files(["tests/world/car_shots.py"]))
        cj = pl.dir + "/cars.json"
        if not os.path.exists(cj):
            pl.status["cars"] = dict(ok=False, error="no cars.json (gen without --cars-json)", key=key)
            pl.save()
            return
        rc, dt = self.proc(job, "cars", [PY, "tests/world/car_shots.py", pl.rom, cj, pl.dir + "/carshots"], pl.dir + "/cars.log", 600, env=FAST)
        s = load(cj) or {}
        types = {}
        for c in s.get("parked", []):
            types[c["type"]] = types.get(c["type"], 0) + 1
        pl.status["cars"] = dict(ok=rc == 0, rc=rc, seconds=round(dt, 1), key=key, parked=len(s.get("parked", [])), drivable=len(s.get("drivable", [])), types=types)
        pl.save()

    # ------------------------------------------------------------------ landmarks (optional: --steps ...,landmarks)
    def landmarks(self, job, pl):
        """the landmark models (web/js/n64/lmplace.js) from street level, close, mid distance and above, before (the place
        built with --no-landmarks: the generic OSM buildings) and after (tests/world/landmark_shots.py):
        out/world/<id>/lmshots/landmarks_sheet.jpg; fails when a landmark the place lists (places.json) is missing"""
        lj = pl.dir + "/landmarks.json"
        key = "%s/%s" % (pl.rom_key(), digest_files(["tests/world/landmark_shots.py"] + ([lj] if os.path.exists(lj) else [])))  # (the cameras are in landmarks.json)
        want = list(pl.p.get("landmarks", []))
        got = [l["id"] for l in (load(lj) or {}).get("landmarks", [])]
        missing = [w for w in want if w not in got]
        if not got:
            pl.status["landmarks"] = dict(ok=not want, key=key, landmarks=[], missing=missing)
            pl.save()
            return
        before = pl.dir + "/rom_before.z64"
        rc0, _ = self.proc(job, "landmarks", ["node", "tools/generate.mjs", "--scene", pl.scene, "--rom", SM64_ROM, "--out", before, "--base-dir", OUT + "/_base",
                                              "--bps", "none", "--no-landmarks", "--quiet"], pl.dir + "/landmarks_gen.log", 600, mem="4G")
        if rc0 == 0 and os.path.exists(pl.dir + "/rom.elf"):
            shutil.copy(pl.dir + "/rom.elf", before[:-4] + ".elf")
        rc, dt = self.proc(job, "landmarks", [PY, "tests/world/landmark_shots.py", pl.rom, lj, pl.dir + "/lmshots"] + (["--before", before] if rc0 == 0 else []),
                           pl.dir + "/landmarks.log", 900, env=FAST)
        if self.a.lean and os.path.exists(before):
            os.remove(before)
        # ares (cycle-accurate RSP) at every landmark camera: the views.json cameras + lm_<id>_<view>
        ares = None
        if not self.a.no_ares and os.path.exists(pl.dir + "/views.json"):
            lv = list(load(pl.dir + "/views.json") or [])
            names = []
            for l in (load(lj) or {}).get("landmarks", []):
                for vn, V in (l.get("views") or {}).items():
                    names.append("lm_%s_%s" % (l["id"], vn))
                    lv.append(dict(name=names[-1], cam=V["cam"], focus=V["focus"], mario=V["mario"], hide=V.get("hide", False)))
            json.dump(lv, open(pl.dir + "/lmviews.json", "w"))
            with self.port_lock:
                port = self.ares_ports.pop(0)
            try:
                self.proc(job, "landmarks", [PY, "tests/world/ares_prof.py", pl.rom, pl.dir + "/lmviews.json", pl.dir + "/lm_ares.json", "--views", ",".join(names)],
                          pl.dir + "/lm_ares.log", 1200, mem="4G", env={"E64_ARES_PORT": str(port), "E64_SHOTS": pl.dir + "/lmshots/ares"})
            finally:
                with self.port_lock:
                    self.ares_ports.append(port)
            ares = load(pl.dir + "/lm_ares.json")
        info = [dict(id=l["id"], tris=l.get("tris"), collision=l.get("collision"), fit=l.get("fit"), removed=l.get("removed")) for l in (load(lj) or {}).get("landmarks", [])]
        # every camera must see the model: its share of the picture as measured in the shots (landmark_shots.py
        # "model": the pixels the landmark's chunks draw), else lmcams.js's own ray-cast estimate (cover); below
        # LM_MIN_COVER the view fails (a camera inside a wall, behind a hill, aimed at empty ground, pages missing)
        views = []
        for s in (load(pl.dir + "/lmshots/landmark_shots.json") or {}).get("shots", []):
            if s.get("tag"):
                continue
            share = s.get("model", s.get("cover_est"))
            views.append(dict(id=s["id"], view=s["view"], model=s.get("model"), cover_est=s.get("cover_est"), missing=s.get("missing"),
                              ok=share is None or share >= LM_MIN_COVER))
        blind = ["%s %s" % (v["id"], v["view"]) for v in views if not v["ok"]]
        pl.status["landmarks"] = dict(ok=rc == 0 and not missing and not blind, rc=rc, seconds=round(dt, 1), key=key, landmarks=info, missing=missing, ares=ares, views=views, blind=blind)
        pl.save()

    # ------------------------------------------------------------------ map (optional: --steps ...,map)
    def map(self, job, pl):
        """the radar and the pause screen's big map in-game (tests/world/map_shots.py): out/world/<id>/mapshots/map_sheet.jpg"""
        key = "%s/%s" % (pl.rom_key(), digest_files(["tests/world/map_shots.py"]))
        rc, dt = self.proc(job, "map", [PY, "tests/world/map_shots.py", pl.rom, pl.dir + "/mapshots"], pl.dir + "/map.log", 600, env=FAST)
        s = load(pl.dir + "/mapshots/map_shots.json") or {}
        sh = s.get("shots", [])
        pl.status["map"] = dict(ok=rc == 0 and any(x.get("page") == 1 for x in sh) and any(x.get("radarFrames", 0) > 0 for x in sh),
                                rc=rc, seconds=round(dt, 1), key=key, shots=len(sh))
        pl.save()

    # ------------------------------------------------------------------ play
    def play_key(self, pl):
        return "%s/%s" % (pl.rom_key(), digest_files(PLAY_FILES))

    def play_part(self, job, pl, part, shard=None):
        out = pl.dir + "/play"
        tag = "main" if part == "main" else "border_%d" % shard[0]
        env = dict(HEADLESS, E64_SAVE_DIR=self.fresh_save(pl, "play_" + tag))
        cmd = [PY, "play_test.py", pl.rel(pl.rom), pl.rel(out), "--part", part]
        if shard:
            cmd += ["--runs", "%d/%d" % shard]
        if part == "main" and self.full:
            cmd += ["--shot-states"]
        rc, dt = self.proc(job, "play_" + ("main" if part == "main" else "border"), cmd, pl.dir + "/play_%s.log" % tag, 900, cwd=EMU, env=env)
        shutil.rmtree(env["E64_SAVE_DIR"], ignore_errors=True)
        return dict(rc=rc, seconds=dt)

    def play_merge(self, job, pl, parts):
        out = pl.dir + "/play"
        rcs = [p.result.get("rc") if p.result else -1 for p in parts]
        r = None
        if all(rc == 0 for rc in rcs):
            m = subprocess.run([PY, os.path.join(EMU, "play_test.py"), "--merge", out], capture_output=True, text=True)
            r = load(out + "/result.json") if m.returncode == 0 else None
        st = dict(ok=r is not None, rc=max(rcs, key=abs) if rcs else 0, seconds=round(sum(p.result.get("seconds", 0) for p in parts if p.result), 1),
                  wall=round(max(p.seconds for p in parts), 1), parts=len(parts), key=self.play_key(pl))
        fill_play_status(st, r, rcs)
        pl.status["play"] = st
        pl.save()

    def play_shots(self, job, pl):
        d = pl.dir + "/play/states"
        if not os.path.isdir(d):
            return
        self.proc(job, "playshots", [PY, "tests/world/state_shots.py", pl.rom, d, pl.dir + "/play"], pl.dir + "/playshots.log", 300, env=FAST)
        shutil.rmtree(d, ignore_errors=True)

    # ------------------------------------------------------------------ fps
    def fps_key(self, pl):
        return "%s/%s" % (pl.rom_key(), digest_files(FPS_FILES))

    def fps_mupen(self, job, pl):
        env = dict(HEADLESS, E64_SAVE_DIR=self.fresh_save(pl, "fps"))
        self.proc(job, "fps_mupen", [PY, "mupen_fps.py", pl.rel(pl.rom), "8", pl.rel(pl.rom[:-4] + ".probes.json")], pl.dir + "/fps_mupen.log", 900, cwd=EMU, env=env)
        shutil.rmtree(env["E64_SAVE_DIR"], ignore_errors=True)
        with pl.lock:
            pl.status.setdefault("fps", {})["mupen"] = last_json_line(pl.dir + "/fps_mupen.log")

    def ares_views(self, pl):
        """which cameras ares measures: street0 + overview (the sheet's pictures, the model's running check) and every
        one the model puts within its error of the frame budget; --ares all: every camera"""
        model = load(pl.dir + "/fps_model.json") or []
        names = [m["name"] for m in model] or [c["name"] for c in (load(pl.dir + "/cams.json") or [])]
        if self.a.ares == "all" or not model or "pred" not in model[0]:
            return names, {}
        coef = load("tests/world/fps_model.json") or {}
        err = coef.get("error", {})
        why = {}
        for m in model:
            p = m["pred"]
            if m["name"] in ("street0", "overview"):
                why[m["name"]] = "sample"
            elif p["rsp"] + 2 * err.get("rsp", 3.0) >= BUDGET_MS or p["cpu"] + 2 * err.get("cpu", 3.0) >= BUDGET_MS or p["fps"] < 29.5:
                why[m["name"]] = "near budget (rsp %.1f, cpu %.1f ms)" % (p["rsp"], p["cpu"])
        return [n for n in names if n in why], why

    def fps_ares(self, job, pl):
        views, why = self.ares_views(pl)
        with self.port_lock:
            port = self.ares_ports.pop(0)
        try:
            env = {"E64_ARES_PORT": str(port), "E64_SHOTS": pl.dir + "/ares"}
            cmd = [PY, "tests/world/ares_prof.py", pl.rom, pl.dir + "/views.json", pl.dir + "/ares_prof.json"]
            if len(views) < len(load(pl.dir + "/cams.json") or []):
                cmd += ["--views", ",".join(views)]
            if os.path.exists(pl.dir + "/ares_prof.json"):
                os.remove(pl.dir + "/ares_prof.json")
            self.proc(job, "fps_ares", cmd, pl.dir + "/fps_ares.log", 1200, mem="4G", env=env)
        finally:
            with self.port_lock:
                self.ares_ports.append(port)
        a = load(pl.dir + "/ares_prof.json")
        with pl.lock:
            f = pl.status.setdefault("fps", {})
            f["ares"] = a
            f["aresWhy"] = why

    def fps_done(self, job, pl, ares):
        with pl.lock:
            f = pl.status.setdefault("fps", {})
            f["key"] = self.fps_key(pl)
            f["aresRun"] = bool(ares)
            model = load(pl.dir + "/fps_model.json") or []
            f["model"] = [dict(view=m["name"], **m.get("pred", {})) for m in model]
            f["combined"] = combine_fps(f)
        pl.save()

    # ------------------------------------------------------------------ the graph for one place
    def place_jobs(self, pl, steps, force, code_key):
        jobs = []
        a = self.a
        step_of = {"shots": "shots", "playshots": "play", "play_main": "play", "play_border": "play", "play_merge": "play",
                   "fps_mupen": "fps", "fps_model": "fps", "fps_ares": "fps", "fps_done": "fps", "signs": "signs", "props": "props", "cars": "cars", "map": "map", "landmarks": "landmarks"}

        def still_good(kind):
            # a regenerated ROM identical to the last one keeps the later steps' results (unless forced)
            st = step_of.get(kind)
            if not (st and getattr(pl, "kept", False) and st not in force and pl.status.get(st)):
                return False
            keyf = {"shots": self.shots_key, "play": self.play_key, "fps": self.fps_key}.get(st)
            if keyf and pl.status[st].get("key") != keyf(pl):
                return False
            if st == "fps":
                f = pl.status["fps"]
                return bool(f.get("mupen") and (f.get("aresRun") and f.get("ares") or a.no_ares or not self.full))
            return bool(pl.status[st].get("ok"))

        def J(name, kind, fn, deps=(), **kw):
            # (a job after a failed gen does nothing)
            guarded = fn if kind == "gen" else (lambda j, fn=fn, kind=kind: fn(j) if pl.gen_ok() and not still_good(kind) else None)
            jobs.append(Job("%s:%s" % (pl.id, name), pl.id, kind, guarded, deps, **kw))
            return jobs[-1]
        gkey = self.gen(pl, code_key, "gen" in force) if "gen" in steps else ("cached" if pl.gen_ok() else None)
        if gkey is None:
            return jobs
        g = None
        if gkey != "cached":
            g = J("gen", "gen", lambda j: self.run_gen(j, pl, gkey), est=30)
        after = [g] if g else []

        def need(step, key_fn, extra=lambda: True):
            # after a new gen every later step runs; else its own key decides
            if "gen" in steps and g is not None:
                return True
            return not pl.key_ok(step, key_fn(pl), step in force) or not extra()

        if self.full and "gen" in steps:
            J("preview", "preview", lambda j: self.preview(j, pl), after, est=8)
        if "shots" in steps and self.full and need("shots", self.shots_key, lambda: (pl.status.get("shots") or {}).get("ok")):
            J("shots", "shots", lambda j: self.shots(j, pl), after, gl=1, est=8)
        if "signs" in steps:
            J("signs", "signs", lambda j: self.signs(j, pl), after, gl=1, est=20)
        if "props" in steps:
            J("props", "props", lambda j: self.props(j, pl), after, gl=1, est=20)
        if "cars" in steps:
            J("cars", "cars", lambda j: self.cars(j, pl), after, gl=1, est=25)
        if "map" in steps:
            J("map", "map", lambda j: self.map(j, pl), after, gl=1, est=30)
        if "landmarks" in steps:
            J("landmarks", "landmarks", lambda j: self.landmarks(j, pl), after, gl=1, ares=0 if a.no_ares else 1, est=90)
        if "play" in steps and need("play", self.play_key, lambda: (pl.status.get("play") or {}).get("ok")):
            # the border runs in S shards, run i in shard i % S, each run from the same saved state; S is fixed
            # (--play-shards), not taken from the run count or the machine: a run's micro-trajectory can depend on
            # the runs before it in its shard (mupen's state load does not restore the CP0 Count exactly), so the
            # split must not change between runs of the suite
            n = self.border_count(pl)
            S = self.a.play_shards
            out = pl.dir + "/play"
            for fn in os.listdir(out) if (os.path.isdir(out) and g is None) else []:
                if fn.startswith("part_") or fn == "result.json":  # (an earlier run's; after a gen: run_gen decides)
                    os.remove(os.path.join(out, fn))
            main = J("play_main", "play_main", lambda j: self.play_part(j, pl, "main"), after, est=12)
            parts = [main] + [J("play_border_%d" % s, "play_border", (lambda sh: lambda j: self.play_part(j, pl, "border", sh))((s, S)), after,
                                est=2.0 + 0.28 * n / S) for s in range(S)]
            J("play_merge", "play_merge", lambda j: self.play_merge(j, pl, parts), parts, cpu=0, est=0.5)
            if self.full:
                J("playshots", "playshots", lambda j: self.play_shots(j, pl), [main], gl=1, est=4)
        if "fps" in steps and need("fps", self.fps_key, lambda: (pl.status.get("fps") or {}).get("mupen") and
                                   ((pl.status.get("fps") or {}).get("aresRun") or a.no_ares or not self.full)):
            if g is None:
                with pl.lock:
                    pl.status["fps"] = {}
            fm = J("fps_mupen", "fps_mupen", lambda j: self.fps_mupen(j, pl), after, est=6)
            mo = J("fps_model", "fps_model", lambda j: self.model(pl), after, est=1.5)
            deps = [fm, mo]
            ares = self.full and not a.no_ares
            if ares:
                deps.append(J("fps_ares", "fps_ares", lambda j: self.fps_ares(j, pl), [mo], ares=1, est=40))
            J("fps_done", "fps_done", lambda j: self.fps_done(j, pl, ares), deps, cpu=0, est=0.1)
        return jobs

    def border_count(self, pl):
        p = load(pl.dir + "/rom.probes.json")
        if p is not None and pl.status.get("gen", {}).get("ok") and not (pl.status.get("gen", {}).get("key") != pl.rom_key()):
            return len(p.get("border", []))
        # (before gen: the last run's count, else a typical one; the merge takes whatever the shards wrote)
        return self.stats.get("border_runs/" + pl.id, {}).get("n", 200)


def fill_play_status(st, r, rcs):
    if r:
        sm = r.get("summary", {})
        st["summary"] = sm
        st["spawnFloor"] = r.get("spawn", {})
        st["star"] = r.get("star", {}).get("got")
        car = r.get("car", {})
        st["car"] = dict(moved=car.get("moved"), crashes=car.get("crashes")) if car else None
        bad = []
        for k, v in sm.items():
            a, b = (int(x) for x in v.split("/"))
            # (a missed wall kick is timing-sensitive: a warning unless none worked)
            if a < b and (k != "kicks" or a == 0):
                bad.append("%s %s" % (k, v))
        if r.get("star") and not r["star"].get("got"):
            bad.append("star not collected")
        st["failures"] = bad
    else:
        st["failures"] = ["play_test crashed (rc %s)" % (rcs,)]


def combine_fps(f):
    """per camera: ares where it was measured, else the model -> mean / min like ares_prof's (views tagged)"""
    measured = {v["view"]: v for v in ((f.get("ares") or {}).get("views") or [])}
    views = []
    for m in f.get("model") or []:
        if m["view"] in measured:
            v = measured[m["view"]]
            views.append(dict(view=m["view"], fps=v["fps"], src="ares", rsp=(v.get("rsp") or {}).get("mean"), cpu=(v.get("cpu") or {}).get("mean"),
                              model=m.get("fps")))
        elif "fps" in m:
            views.append(dict(view=m["view"], fps=m["fps"], src="model", rsp=m.get("rsp"), cpu=m.get("cpu")))
    for n, v in measured.items():
        if n not in [x["view"] for x in views]:
            views.append(dict(view=n, fps=v["fps"], src="ares", rsp=(v.get("rsp") or {}).get("mean"), cpu=(v.get("cpu") or {}).get("mean")))
    if not views:
        return None
    fps = [v["fps"] for v in views]
    return dict(mean=round(sum(fps) / len(fps), 1), min=min(fps), measured=sum(v["src"] == "ares" for v in views), views=views)


def code_key():
    """The generator's inputs besides the scene: the code, the assets, the base snapshot."""
    return digest_files(["web/js/n64", "web/js/geo", "web/js/rom.js", "web/assets", "tools/generate.mjs", "tools/scene_io.mjs", OUT + "/_base"])


def snapshot_base():
    """web/base + the ELF, taken together under the build lock so they match (tests/n64/emu/mkrom.sh does the same)."""
    os.makedirs(OUT + "/_base", exist_ok=True)
    tmp = OUT + "/_base.new"
    os.makedirs(tmp, exist_ok=True)
    subprocess.run(["flock", "/tmp/earth64-build.lock", "cp", "web/base/earth64-base.bps", "web/base/base.json", "out/base/earth64-base.elf", tmp + "/"], check=True)
    for fn in os.listdir(tmp):
        a, b = os.path.join(tmp, fn), os.path.join(OUT, "_base", fn)
        if not os.path.exists(b) or open(a, "rb").read() != open(b, "rb").read():
            shutil.copy2(a, b)
    shutil.rmtree(tmp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--tier", choices=["quick", "full"], default="full")
    ap.add_argument("--all", action="store_true", help="quick tier: every place, not only the quick set")
    ap.add_argument("--steps", default=None, help="comma list of gen,shots,play,fps[,signs] (default: the tier's)")
    ap.add_argument("--no-ares", action="store_true")
    ap.add_argument("--ares", choices=["sample", "all"], default="sample", help="ares at street0 + overview + the cameras near the budget, or at all")
    ap.add_argument("--jobs", type=int, default=int(os.environ.get("JOBS", os.cpu_count() or 4)), help="CPU slots (default: the core count)")
    ap.add_argument("--gl-jobs", type=int, default=4, help="emulators with GLideN64 at once (GPU)")
    ap.add_argument("--ares-jobs", type=int, default=4, help="ares instances at once")
    ap.add_argument("--play-shards", type=int, default=6, help="border-run shards per place (keep it fixed: see play)")
    ap.add_argument("--force", default="", help="comma list of steps to redo even when cached (or 'all')")
    ap.add_argument("--report-only", action="store_true")
    ap.add_argument("--lean", action="store_true", help="delete each place's rom.z64/.blob/.elf after its steps (disk; the next run regenerates)")
    a = ap.parse_args()
    allp = load("tests/world/places.json")["places"]
    if a.ids:
        places = [p for p in allp if p["id"] in a.ids]
    elif a.tier == "quick" and not a.all:
        places = [p for p in allp if p.get("quick")]
    else:
        places = allp
    steps = (a.steps or ("gen,play,fps" if a.tier == "quick" else ",".join(ALL_STEPS))).split(",")
    force = set(ALL_STEPS) if a.force == "all" else set(a.force.split(",")) - {""}
    suite = Suite(a)
    t_start = time.time()
    if not a.report_only:
        if "gen" in steps and not SM64_ROM:
            sys.exit("set SM64_ROM to your Super Mario 64 (USA) z64")
        snapshot_base()
        ck = code_key()
        pls = [Place(p) for p in places]
        jobs = []
        sheet_jobs = []
        for pl in pls:
            pj = suite.place_jobs(pl, steps, force, ck)
            jobs += pj

            def finish(j, pl=pl, t0=time.time()):
                if suite.full and pl.gen_ok():
                    import sheets
                    sheets.place_sheet(pl)
                g = pl.status.get("gen", {})
                print("%-22s gen %s %5.1f s | shots %s | play %s | fps %s" % (
                    pl.id, "ok " if g.get("ok") else "BAD", g.get("seconds", 0), ok(pl.status.get("shots")), ok(pl.status.get("play"), "failures"),
                    fps_str(pl.status.get("fps"))), flush=True)
                if a.lean:
                    for fn in ("rom.z64", "rom.blob", "rom.elf"):
                        try:
                            os.remove(os.path.join(pl.dir, fn))
                        except FileNotFoundError:
                            pass
                shutil.rmtree(os.path.join(pl.dir, "tmp"), ignore_errors=True)
            jobs.append(Job("%s:finish" % pl.id, pl.id, "finish", finish, list(pj), cpu=0, est=1))
        n_emu = sum(1 for j in jobs if j.kind not in ("finish", "play_merge", "fps_done"))
        print("world suite: %d places, %d jobs (%s tier), %d CPU slots" % (len(pls), n_emu, a.tier, a.jobs), flush=True)
        Scheduler(jobs, a.jobs, a.gl_jobs, a.ares_jobs, suite.stats).run()
        for pl in pls:
            p = load(pl.rom[:-4] + ".probes.json")
            if p is not None:
                suite.stats.setdefault("border_runs/" + pl.id, {})["n"] = len(p.get("border", []))
        json.dump(suite.stats, open(OUT + "/_jobstats.json", "w"), indent=1)
    import sheets
    allpl = [Place(p) for p in allp]
    if a.report_only and a.tier == "full":
        for pl in allpl:
            if pl.id in [p["id"] for p in places] and pl.gen_ok():
                sheets.place_sheet(pl)
    if a.tier == "full":
        sheets.index_sheet(allpl)
    report(allpl)
    wall = time.time() - t_start
    if suite.timing:
        print("wall %.0f s; CPU-side seconds per kind: %s" % (wall, ", ".join("%s %d x %.1f" % (k, len(v), sum(v) / len(v)) for k, v in sorted(suite.timing.items()))))
        json.dump(dict(wall=round(wall, 1), tier=a.tier, places=len(places), jobs=a.jobs, load=os.getloadavg(),
                       kinds={k: dict(n=len(v), mean=round(sum(v) / len(v), 2), total=round(sum(v), 1)) for k, v in suite.timing.items()}),
                  open(OUT + "/last_run.json", "w"), indent=1)


def ok(st, fails=None):
    if not st:
        return "-"
    if fails and st.get(fails):
        return "FAIL(%s)" % "; ".join(st[fails])
    return "ok" if st.get("ok") else "BAD"


def fps_str(st):
    if not st:
        return "-"
    m, r = st.get("mupen") or {}, st.get("combined") or {}
    return "mupen %s/%s fps %s/%s (%s of %d by ares)" % (m.get("mean", "-"), m.get("min", "-"), r.get("mean", "-"), r.get("min", "-"),
                                                         r.get("measured", 0), len(r.get("views", [])))


def scene_info(pl):
    s = load(os.path.join(pl.scene, "scene.json"), {})
    meta = s.get("meta", {})
    return dict(buildings=len(s.get("buildings", [])), roads=len(s.get("roads", [])), water=len(s.get("water", [])), trees=len(s.get("trees", [])),
                relief=round(meta.get("elevation", {}).get("relief", 0), 1), notes=meta.get("notes", []), size=s.get("sizeMeters"),
                bbox=s.get("bbox"), osmSource=meta.get("osm", {}).get("source"), zoom=meta.get("imagery", {}).get("zoom"))


def report(places):
    rows, js = [], {}
    for pl in places:
        st = pl.status
        g, sh, pt, fp = st.get("gen", {}), st.get("shots") or {}, st.get("play") or {}, st.get("fps") or {}
        info = scene_info(pl) if os.path.exists(os.path.join(pl.scene, "scene.json")) else None
        js[pl.id] = dict(place=pl.p, scene=info, build=dict(ok=g.get("ok"), seconds=g.get("genSeconds") or g.get("seconds"), romBytes=g.get("romBytes"),
                                                             stats=g.get("stats"), error=g.get("error"), lint=g.get("lint"), spawnView=g.get("spawnView"),
                                                             planeSpots=g.get("planeSpots")),
                         shots=sh.get("result"), tests=dict(ok=pt.get("ok"), summary=pt.get("summary"), star=pt.get("star"), car=pt.get("car"),
                                                            failures=pt.get("failures")),
                         fps=dict(mupen=_fps(fp.get("mupen")), ares=_fps(fp.get("ares")), combined=fp.get("combined")))
        notes = []
        if info:
            notes += info["notes"]
            if info["buildings"] == 0:
                notes.append("no buildings")
        if g.get("error"):
            notes.append("build: " + g["error"].strip().splitlines()[-1][:120] if g["error"].strip() else "build failed")
        if g.get("lint"):
            notes.append("sign lint %d" % g["lint"])
        if g.get("spawnView") and not g["spawnView"].get("ok"):
            notes.append("SPAWN VIEW BLOCKED: " + ", ".join(g["spawnView"].get("blockers") or [g["spawnView"].get("error", "?")])[:100])
        if g.get("planeSpots") and not g["planeSpots"].get("ok"):
            ps = g["planeSpots"]
            notes.append("PLANE SPOT FAILS: " + (", ".join("#%d kind %d" % (sp[0], sp[1]) for sp in ps.get("spots", []) if not sp[2]) or ps.get("error", "no spot"))[:100])
        if (g.get("planeSpots") or {}).get("none"):
            notes.append("no parked plane (no safe take-off)")
        if pt.get("failures"):
            notes += pt["failures"]
        js[pl.id]["notes"] = notes
        s = g.get("stats") or {}
        m, r = js[pl.id]["fps"]["mupen"] or {}, fp.get("combined") or {}
        rows.append("| %s | %s | %s | %s | %s | %s | %s | %s | %s | %s |" % (
            pl.id, ("ok" if (g.get("spawnView") or {}).get("ok", True) and (g.get("planeSpots") or {}).get("ok", True)
                    else "**FAIL** (%s)" % ("spawn view" if not (g.get("spawnView") or {}).get("ok", True) else "plane spot")) if g.get("ok") else ("**FAIL**" if g else "-"),
            ("%.1f" % (g.get("genSeconds") or g.get("seconds"))) if g.get("seconds") else "-",
            info and info["buildings"], "%dk" % (s.get("triangles", 0) / 1000) if s else "-",
            "%.1f MB" % (g["romBytes"] / 1048576) if g.get("romBytes") else "-",
            ", ".join("%s %s" % (k.replace("_ok", ""), v) for k, v in (pt.get("summary") or {}).items()) or "-",
            "%s / %s" % (m.get("mean", "-"), m.get("min", "-")),
            "%s / %s%s" % (r.get("mean", "-"), r.get("min", "-"), (" (%d/%d ares)" % (r.get("measured", 0), len(r.get("views", [])))) if r else ""),
            "; ".join(notes)[:160]))
    os.makedirs(OUT, exist_ok=True)
    json.dump(dict(generated=time.strftime("%Y-%m-%d %H:%M"), places=js), open(OUT + "/report.json", "w"), indent=1)
    good = [v for v in js.values() if v["fps"]["combined"]]
    summary = ""
    if good:
        means = sorted(v["fps"]["combined"]["mean"] for v in good)
        mins = sorted(v["fps"]["combined"]["min"] for v in good)
        summary = "fps (ares where measured, else the model) over %d places: mean of means %.1f, worst mean %.1f, worst min %.1f; places with min < 25: %s\n\n" % (
            len(good), sum(means) / len(means), means[0], mins[0], ", ".join(k for k, v in js.items() if v["fps"]["combined"] and v["fps"]["combined"]["min"] < 25) or "none")
    md = ["# Earth 64 world suite report", "", "Generated %s by tests/world/run.sh. Contact sheets: out/world/sheets/<id>.jpg, index: out/world/index.jpg." % time.strftime("%Y-%m-%d %H:%M"), "",
          summary + "| place | build | gen s | bldgs | tris | ROM | tests (passed/total) | mupen fps mean/min | fps mean/min (ares + model) | notes |",
          "|---|---|---|---|---|---|---|---|---|---|"] + rows
    open(OUT + "/report.md", "w").write("\n".join(md) + "\n")
    print("wrote %s/report.md, report.json" % OUT)


def _fps(d):
    if not d:
        return None
    out = dict(mean=d.get("mean"), min=d.get("min"), views=[v.get("fps") for v in d.get("views", [])])
    rsp = [v["rsp"]["mean"] for v in d.get("views", []) if isinstance(v.get("rsp"), dict)]
    if rsp:
        out["rspMs"] = [round(x, 1) for x in rsp]
        out["cpuMs"] = [round(v["cpu"]["mean"], 1) for v in d.get("views", []) if isinstance(v.get("cpu"), dict)]
    return out


if __name__ == "__main__":
    main()
