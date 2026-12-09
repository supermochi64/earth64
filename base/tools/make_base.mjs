// Earth 64: the base ROM's patch and its description, from a built base ROM.
//   node base/tools/make_base.mjs USA_ROM BUILT_ROM ELF_SYMBOLS_TXT OUT_DIR
// Writes OUT_DIR/earth64-base.bps (the built ROM, padded to BLOB_ROM, as a patch of the USA ROM: no
// Nintendo bytes in it that the player's own ROM doesn't already have) and OUT_DIR/base.json.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createBps, applyBps, crc32 } from './bps.mjs';

const [usaPath, builtPath, symsPath, outDir] = process.argv.slice(2);
const BLOB_ROM = 0x00A80000; // (10.5 MB since Dec 9 2026 evening: room for the temple sound + music work; 10 MB + 128 KB since Dec 9 2026 (Moloch + party: only 128 KB, NYC 1:1 needs the 64 MB); the base ROM ends below 10 MB since Dec 8 2026 (voices + people); 9 MB / 8 MB earlier in Dec 2026, 16 MB before)
const USA_SHA1 = '9bef1128717f958171a4afac3ed78ee2bb4e86ce';

const usa = fs.readFileSync(usaPath);
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
if (sha1(usa) !== USA_SHA1) throw new Error('not the Super Mario 64 (USA) ROM (z64, sha1 ' + USA_SHA1 + ')');
const built = fs.readFileSync(builtPath);
if (built.length > BLOB_ROM) throw new Error('the base ROM is bigger than BLOB_ROM');
const target = Buffer.alloc(BLOB_ROM, 0xFF);
built.copy(target, 0);

// symbols the tests and tools may want (address of the level state etc.)
const syms = {};
for (const l of fs.readFileSync(symsPath, 'utf8').split('\n')) {
  const m = /^([0-9a-f]{8}) \w (\S+)$/.exec(l.trim());
  if (m) syms[m[2]] = parseInt(m[1], 16);
}

const patch = createBps(usa, target);
const back = applyBps(usa, patch);
if (!back.equals(target)) throw new Error('the patch does not reproduce the base ROM');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'earth64-base.bps'), patch);

const limits = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'limits.json'), 'utf8'));
// the RAM a level's blob may take (docs/knowledge/engineering/page_cache.md): the main pool runs from the end of the
// framebuffers' segment to 0x80800000; before the blob loads the engine has taken POOL_FIXED of it, after it the level
// takes LEVEL_SPARE more (the cache's spare 128 KB, the level's objects and pools); what is left is the page cache. So
// blob ram (generator: ramUse) + the cache <= pool - POOL_FIXED - LEVEL_SPARE: the budget follows the engine's size
// (more code, a smaller pool) by itself instead of a number in limits.json that went stale (4650000: caches of ~850 KB
// where the generator believed 1 MB).
const POOL_END = 0x80800000, POOL_FIXED = 637552, LEVEL_SPARE = 417200;
const poolBytes = syms._framebuffersSegmentNoloadEnd ? POOL_END - syms._framebuffersSegmentNoloadEnd : 0;
if (!poolBytes) throw new Error('no _framebuffersSegmentNoloadEnd in the symbols: cannot work out the RAM budget');
const ramBudget = poolBytes - POOL_FIXED - LEVEL_SPARE;
const json = {
  version: sha1(patch).slice(0, 12),
  name: 'Earth 64 base ROM',
  sourceRom: { name: 'Super Mario 64 (USA)', size: usa.length, sha1: USA_SHA1 },
  baseRomSize: BLOB_ROM,
  baseRomSha1: sha1(target),
  BLOB_ROM,
  blobSegment: 0x0E,
  blobVersion: 4,
  blobVersions: [1, 2, 3, 4],
  // version 4: a seamless world (docs/WORLD_STREAMING.md: E64World, regions, the RAM rule there)
  worldRegionSize: 8192,
  pageSegment: 0x0D,
  ...limits,
  ramBudget,
  ramBudgetFrom: { poolBytes, poolFixed: POOL_FIXED, levelSpare: LEVEL_SPARE },
  crcCic: 6102,
  crcRegion: [0x1000, 0x101000],
  patchSize: patch.length,
  patchCrc32: crc32(patch),
  // the compiler, assembler and linker it was built with (base/build.sh; the bps is reproducible only with these)
  ...(process.env.E64_TOOLCHAIN ? { toolchain: JSON.parse(process.env.E64_TOOLCHAIN) } : {}),
  symbols: Object.fromEntries(['gE64', 'gE64Car', 'gE64World', 'gMarioStates', 'gCurrLevelNum', 'sSurfacePoolSize'].filter((k) => k in syms).map((k) => [k, syms[k]])),
};
fs.writeFileSync(path.join(outDir, 'base.json'), JSON.stringify(json, null, 2) + '\n');
console.log(`earth64-base.bps ${patch.length} bytes, base.json version ${json.version}, ramBudget ${ramBudget} (pool ${poolBytes})`);
