// Stand-in for a character whose model has not landed yet (CHARMODELS delivers trump.mjs / elon.mjs): Dario's
// body re-coloured, so the select screen and the swap can be built and tested with four characters.
import { build as dario } from './models/dario.mjs';

const LOOK = {
  trump: { name: 'TRUMP', map: { '46,58,108': [24, 30, 60], '36,46,88': [20, 24, 50], '58,39,28': [236, 196, 110], '72,50,36': [246, 210, 130], '40,26,18': [220, 176, 90], '86,76,64': [24, 30, 60], '70,62,52': [20, 24, 50], '178,206,236': [250, 250, 250] } },
  elon: { name: 'ELON', map: { '46,58,108': [30, 30, 34], '36,46,88': [20, 20, 24], '86,76,64': [40, 44, 56], '70,62,52': [30, 32, 40], '178,206,236': [40, 40, 44] } },
};

export function placeholder(id) {
  const look = LOOK[id] || { name: id.toUpperCase(), map: {} };
  const out = dario();
  const seen = new Set();
  for (const v of Object.values(out.dls)) for (const m of [v].flat()) {
    if (!m || seen.has(m)) continue;
    seen.add(m);
    for (let i = 0; i < m.colors.length; i += 3) {
      const to = look.map[`${m.colors[i]},${m.colors[i + 1]},${m.colors[i + 2]}`];
      if (to) { m.colors[i] = to[0]; m.colors[i + 1] = to[1]; m.colors[i + 2] = to[2]; }
    }
  }
  return { meta: { id, name: look.name, voice: { pitch: 1 } }, dls: out.dls, lods: {} };
}
