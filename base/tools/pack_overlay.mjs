#!/usr/bin/env node
// Packs the temple overlay (sm64.ld's last segment "e64temple") in a built ROM: MIO0 behind a 16-byte header
// ("E64T", packed size, raw size, 0) at the segment's ROM start, the ROM cut after it, the CRC fixed.
// e64_temple_load (base/src/earth64/e64_temple.c) reads the header: packed -> decompress, else a raw DMA.
//   node base/tools/pack_overlay.mjs ROM SYMBOLS.txt TOOLS_DIR   (the ROM is rewritten in place)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [romPath, symPath, tools] = process.argv.slice(2);
const sym = (name) => {
  const m = fs.readFileSync(symPath, 'utf8').match(new RegExp(`^([0-9a-f]+) \\w ${name}$`, 'm'));
  if (!m) throw new Error(`no ${name} in ${symPath}`);
  return parseInt(m[1], 16);
};
const start = sym('_e64templeSegmentRomStart'), end = sym('_e64templeSegmentRomEnd');
const rom = fs.readFileSync(romPath);
if (rom.readUInt32BE(start) === 0x45363454) { console.log('the overlay is packed already'); process.exit(0); }
const raw = rom.subarray(start, end);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'e64t-'));
fs.writeFileSync(path.join(tmp, 'raw.bin'), raw);
execFileSync(path.join(tools, 'mio0'), ['-c', path.join(tmp, 'raw.bin'), path.join(tmp, 'raw.mio0')]);
const comp = fs.readFileSync(path.join(tmp, 'raw.mio0'));
fs.rmSync(tmp, { recursive: true });
const head = Buffer.alloc(16);
head.writeUInt32BE(0x45363454, 0); head.writeUInt32BE(comp.length, 4); head.writeUInt32BE(raw.length, 8);
const pad = Buffer.alloc((16 - ((16 + comp.length) % 16)) % 16, 0);
const out = Buffer.concat([rom.subarray(0, start), head, comp, pad]);
// (keep the ROM a whole number of MB-aligned blocks the way the decomp pads it: 16 bytes are enough for the DMA)
fs.writeFileSync(romPath, out);
execFileSync(path.join(tools, 'n64cksum'), [romPath]);
console.log(`temple overlay: ${raw.length} bytes -> ${comp.length} packed (ROM 0x${start.toString(16)}..0x${(start + 16 + comp.length).toString(16)})`);
