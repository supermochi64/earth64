// Stand-in for part C's level compiler (web/js/n64/index.js), used only while that module does not
// exist yet. It returns the user's ROM unchanged and an empty patch, marked stats.stub = true, so the
// whole page flow can be tested. app.js loads the real module automatically when it is present.

export async function generateRom(scene, romBytes, opts = {}, onProgress = () => {}) {
  const steps = ['Textures', 'Display lists', 'Collision', 'Objects', 'ROM + checksum'];
  for (let i = 0; i < steps.length; i++) {
    onProgress({ step: 'n64', fraction: i / steps.length, message: steps[i] + ' (stub)' });
    await new Promise((r) => setTimeout(r, 120));
  }
  onProgress({ step: 'n64', fraction: 1, message: 'done (stub)' });
  return { rom: new Uint8Array(romBytes), bps: new Uint8Array(0), stats: { stub: true, buildings: scene.buildings.length } };
}

/** Load part C's generator if present, else this stub. */
export async function loadGenerator() {
  const forceStub = typeof location !== 'undefined' && /[?&]stub=1/.test(location.search);
  if (!forceStub) try {
    const m = await import('./n64/index.js');
    if (typeof m.generateRom === 'function') {
      // (in a module Worker when the browser has them: a world compiles for minutes and would freeze the page;
      // ?worker=0 or a failing worker falls back to the main thread)
      const useWorker = typeof Worker !== 'undefined' && !(typeof location !== 'undefined' && /[?&]worker=0/.test(location.search));
      const gen = useWorker ? (scene, rom, opts, onProgress) => generateInWorker(scene, rom, opts, onProgress).catch((e) => {
        if (!e.workerFailed) throw e;
        console.warn('Earth 64: compiling on the main thread (worker failed: ' + e.message + ')');
        return m.generateRom(scene, rom, opts, onProgress);
      }) : m.generateRom;
      return { generateRom: gen, stub: false, module: m };
    }
  } catch (e) {
    console.info('Earth 64: level compiler not available, using the stub:', e.message);
  }
  return { generateRom, stub: true };
}

/** generateRom in a module Worker (web/js/n64/worker.js). A compile error rejects as usual; a worker that cannot
 *  start or take the data (no module workers, data that does not clone) rejects with e.workerFailed. */
function generateInWorker(scene, romBytes, opts = {}, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    let w;
    const fail = (msg) => { const e = new Error(msg); e.workerFailed = true; if (w) w.terminate(); reject(e); };
    try { w = new Worker(new URL('./n64/worker.js', import.meta.url), { type: 'module' }); } catch (e) { return fail(e.message); }
    let started = false;
    w.onmessage = (e) => {
      const d = e.data;
      if (d.progress) { started = true; onProgress(d.progress); return; }
      w.terminate();
      if (d.result) resolve(d.result);
      else reject(Object.assign(new Error(d.error), { workerStack: d.stack }));
    };
    w.onerror = (e) => { e.preventDefault?.(); if (!started) fail(e.message || 'worker error'); else { w.terminate(); reject(new Error(e.message || 'The level compiler stopped (out of memory?)')); } };
    w.onmessageerror = () => fail('message could not be cloned');
    // (functions such as opts.log do not cross; the ROM copy is transferred)
    const { log, ...plain } = opts;
    const rom = new Uint8Array(romBytes);
    try { w.postMessage({ scene, rom, opts: plain }, [rom.buffer]); } catch (e) { fail(e.message); }
  });
}
