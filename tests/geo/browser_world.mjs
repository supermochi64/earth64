// Headless Chrome: build a seamless real-size WORLD (blob v4, docs/WORLD_STREAMING.md) end to end in the page.
// Sets a ~760 m rectangle over Midtown Manhattan, picks "Real 1:1", drops the ROM, clicks Generate, waits,
// downloads the ROM and checks its blob (E64L at 0x800000 or 0x1000000, version 4). Records wall time, step times, the tab's peak JS
// heap (CDP Performance.getMetrics, sampled) and console errors. Map/terrain/Overpass requests are answered
// from out/cache when present (same keys as platform_node.js), the rest go to the network.
//
//   PLAYWRIGHT=... EARTH64_ROM=... systemd-run --user --scope --slice=earth64.slice -p MemoryMax=10G -q \
//     node tests/geo/browser_world.mjs [--bbox s,w,n,e] [--timeout-min 30] [--no-worker]
// Writes out/page_test_world/{result.json, <name>.z64, screenshots}.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = process.env.EARTH64_CACHE || path.join(ROOT, 'out', 'cache');
const ROM = process.env.EARTH64_ROM || path.resolve(ROOT, '..', 'Super Mario 64 (USA).z64');
const PW = process.env.PLAYWRIGHT || path.resolve(ROOT, 'node_modules', 'playwright', 'index.js');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome-stable';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
// default: the bbox of out/scenes/film/manhattan_mid/scene.json (Midtown, ~760 m)
const [S, W, N, E] = (arg('--bbox', '40.7466,-73.9885,40.7534,-73.9795')).split(',').map(Number);
const NOWORKER = process.argv.includes('--no-worker'); // (compile on the main thread, the old way)
const TIMEOUT = Number(arg('--timeout-min', 30)) * 60000;
const OUT = path.join(ROOT, 'out', NOWORKER ? 'page_test_world_main' : 'page_test_world');
const PORT = 8000 + Math.floor(Math.random() * 900) + 100;
mkdirSync(OUT, { recursive: true });

const pw = await import(pathToFileURL(PW).href);
const { chromium } = pw.default || pw;
const server = spawn(process.execPath, [path.join(ROOT, 'serve.mjs'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const out = { bbox: { S, W, N, E }, checks: results };

const browser = await chromium.launch({ executablePath: CHROME, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
let cacheHits = 0, netMisses = 0, lastNet = 0;
async function setupRoutes(page) {
  await page.route(/google\.com\/vt|arcgisonline|elevation-tiles-prod|overpass|kumi\.systems|private\.coffee|mail\.ru|nominatim|tile\.openstreetmap/, async (route) => {
    const req = route.request();
    const body = req.postData() || '';
    const key = createHash('sha1').update(req.url() + '\n' + body).digest('hex');
    const file = path.join(CACHE, key.slice(0, 2), key);
    if (existsSync(file)) {
      cacheHits++;
      const buf = readFileSync(file);
      const ct = buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg' : 'application/json';
      return route.fulfill({ status: 200, body: buf, headers: { 'Content-Type': ct, 'Access-Control-Allow-Origin': '*' } });
    }
    if (existsSync(file + '.404')) return route.fulfill({ status: 404, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
    netMisses++;
    // (gentle on the public servers: at most ~20 uncached requests a second from this test)
    const wait = Math.max(0, lastNet + 50 - Date.now()); lastNet = Date.now() + wait;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    return route.continue();
  });
}

const errors = [], consoleLog = [];
let peakHeap = 0, peakTotal = 0, sampler = null, peakRendererRss = 0, rssTimer = null;
// the renderer processes' RSS from /proc (works even while the page's main thread is busy, unlike CDP)
Promise.resolve().then(() => {
  const root = browser.process && browser.process() ? browser.process().pid : 0;
  // (descendants through /proc/*/stat's ppid: Chrome forks renderers from its zygote, not the main thread)
  const kidsMap = () => {
    const m = new Map();
    for (const d of readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      try { const st = readFileSync(`/proc/${d}/stat`, 'utf8'); const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); (m.get(ppid) || m.set(ppid, []).get(ppid)).push(Number(d)); } catch { /* gone */ }
    }
    return m;
  };
  rssTimer = setInterval(() => {
    const km = kidsMap(); const kids = (pid) => km.get(pid) || [];
    const all = []; const q = [root];
    while (q.length) { const p = q.pop(); for (const k of kids(p)) { all.push(k); q.push(k); } }
    for (const pid of all) {
      try {
        if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) continue;
        const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) * 1024;
        peakRendererRss = Math.max(peakRendererRss, rss);
      } catch { /* gone */ }
    }
  }, 1000);
});
const stepTimes = {};
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/Failed to load resource/.test(t)) errors.push(t);
    if (m.type() === 'error' || m.type() === 'warning') consoleLog.push(`${m.type()}: ${t}`.slice(0, 400));
  });
  page.on('crash', () => errors.push('PAGE CRASHED (renderer died, out of memory?)'));
  await setupRoutes(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(`http://localhost:${PORT}/${NOWORKER ? '?worker=0' : ''}`);
  await page.waitForFunction(() => window.earth64 && document.querySelector('#rect-label')?.textContent.includes('×'), null, { timeout: 15000 });

  // the area + Real 1:1
  await page.evaluate(([s, w, n, e]) => { window.earth64.setBounds([[s, w], [n, e]]); window.earth64.map.fitBounds([[s, w], [n, e]]); }, [S, W, N, E]);
  await page.click('#opt-scale button[data-v="real"]');
  await page.fill('#opt-name', 'Midtown World');
  const scaleTxt = await page.textContent('#area-scale');
  check('Real 1:1 picked, page says it is a world', /seamless world/.test(scaleTxt), `${await page.textContent('#area-size')}: ${scaleTxt}`);
  await page.screenshot({ path: path.join(OUT, '01_area.png') });

  // ROM
  await page.setInputFiles('#rom-file', ROM);
  await page.waitForSelector('#rom-ok:not([hidden])', { timeout: 15000 });
  check('ROM accepted', true, await page.textContent('#rom-ok-text'));

  // heap sampler (CDP: JSHeapUsedSize / JSHeapTotalSize of the page's isolate) + step timer
  const t0 = Date.now();
  const stepSeen = {};
  sampler = setInterval(async () => {
    try {
      const { metrics } = await cdp.send('Performance.getMetrics');
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      peakHeap = Math.max(peakHeap, m.JSHeapUsedSize || 0); peakTotal = Math.max(peakTotal, m.JSHeapTotalSize || 0);
      const steps = await page.$$eval('#steps li', (els) => els.map((e) => [e.className, e.querySelector('.t').textContent, e.querySelector('small').textContent]));
      for (const [cls, t, msg] of steps) {
        if (cls === 'run' && !stepSeen[t]) stepSeen[t] = { start: Date.now() - t0 };
        if (cls === 'done' && stepSeen[t] && stepSeen[t].end == null) stepSeen[t].end = Date.now() - t0;
        if (cls === 'run') stepSeen[t].msg = msg;
      }
    } catch { /* busy page: CDP answers between tasks only */ }
  }, 2000);
  // main-thread responsiveness: how long a trivial evaluate takes while the build runs (a frozen page: minutes)
  let maxStall = 0, stallBusy = false;
  const stallTimer = setInterval(async () => {
    if (stallBusy) return; stallBusy = true;
    const t = Date.now();
    try { await page.evaluate(() => 1); } catch { /* closed */ }
    maxStall = Math.max(maxStall, Date.now() - t); stallBusy = false;
  }, 1000);
  let lastLog = 0;
  const ticker = setInterval(() => {
    const s = ((Date.now() - t0) / 1000) | 0;
    if (s - lastLog >= 30) { lastLog = s; const run = Object.entries(stepSeen).filter(([, v]) => v.end == null).map(([k, v]) => `${k}: ${v.msg}`).join('; '); console.log(`  ${s}s heap ${(peakHeap / 1048576).toFixed(0)} MB, rss ${(peakRendererRss / 1048576).toFixed(0)} MB peak; ${run}`); }
  }, 5000);
  await page.click('#btn-generate');
  await page.waitForSelector('#result:not([hidden]), #error:not([hidden])', { timeout: TIMEOUT });
  clearInterval(ticker); clearInterval(stallTimer);
  out.maxMainThreadStallMs = maxStall;
  const wall = (Date.now() - t0) / 1000;
  Object.assign(stepTimes, stepSeen);
  const ok = await page.isVisible('#result');
  out.wallSeconds = wall;
  check('generation finished', ok, ok ? `${wall.toFixed(1)} s, ${await page.textContent('#result-stats')}` : await page.textContent('#error'));
  await page.screenshot({ path: path.join(OUT, '02_generated.png') });
  if (ok) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-rom')]);
    const f = path.join(OUT, dl.suggestedFilename());
    await dl.saveAs(f);
    out.rom = f;
    const rom = readFileSync(f);
    check('download .z64', rom.length >= 8 * 1024 * 1024, `${f} ${rom.length} bytes`);
    // (the blob starts at base.json BLOB_ROM: 8 MB since Dec 2026, 16 MB before -- dlsim.js blobOffset)
    const B = [0x00A80000, 0x00A20000, 0x00A00000, 0x00900000, 0x00800000, 0x01000000].find((o) => rom.length >= o + 8 && rom.subarray(o, o + 4).toString('latin1') === 'E64L');
    const ver = B != null ? rom.readUInt32BE(B + 4) : -1;
    out.blobOffset = B;
    check('blob starts with E64L', B != null, B != null ? `at 0x${B.toString(16)}` : 'no E64L at 0xA80000, 0xA20000, 0xA00000, 0x900000, 0x800000 or 0x1000000');
    check('blob version 4 (world)', ver === 4, String(ver));
    out.warning = await page.textContent('#result-warning');
  }
  const steps = await page.$$eval('#steps li', (els) => els.map((e) => e.className + ':' + e.querySelector('.t').textContent + ' (' + e.querySelector('small').textContent + ')'));
  console.log('   steps: ' + steps.join(' | '));
  check('page stays responsive (main thread never blocked > 5 s)', maxStall < 5000, `longest stall ${(maxStall / 1000).toFixed(1)} s`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' / '));
} catch (e) {
  check('test run', false, e.stack);
} finally {
  if (sampler) clearInterval(sampler);
  if (rssTimer) clearInterval(rssTimer);
  await browser.close();
  server.kill();
}
out.peakJsHeapUsedMB = +(peakHeap / 1048576).toFixed(0);
out.peakJsHeapTotalMB = +(peakTotal / 1048576).toFixed(0);
out.peakRendererRssMB = +(peakRendererRss / 1048576).toFixed(0);
out.stepTimes = stepTimes; out.errors = errors; out.console = consoleLog.slice(0, 50);
out.cacheHits = cacheHits; out.network = netMisses;
writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(out, null, 2));
console.log(`peak JS heap used ${out.peakJsHeapUsedMB} MB (total ${out.peakJsHeapTotalMB} MB), peak renderer RSS ${out.peakRendererRssMB} MB; cache hits ${cacheHits}, network ${netMisses}`);
console.log('step times (s from Generate): ' + Object.entries(stepTimes).map(([k, v]) => `${k} ${(v.start / 1000).toFixed(0)}-${v.end != null ? (v.end / 1000).toFixed(0) : '?'}`).join(', '));
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);
