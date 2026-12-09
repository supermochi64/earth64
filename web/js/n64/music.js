// The level's background music: every SM64 song that loops (the game's own sequences, played from the user's ROM)
// and Earth 64's own theme (seq 0x23, tools/music/theme.mjs). The page's Music choice, generate.mjs --music and
// tests/n64/emu/music_check.py read this list; the level header's byte 0x3C holds the SEQ id (0 = the theme).
// Left out (tests/n64/emu/music_check.py): the jingles, which end within seconds (star, key, puzzle, high score,
// star spawn, star select, race fanfare, Toad's and Bowser's message cues), and the scene pieces that play once
// and stop (intro, Peach's message, victory, ending).
export const THEME = 0x23;
export const MUSIC = [
  { seq: 0, name: 'Earth 64 theme', group: 'Earth 64' },
  { seq: 0x03, name: 'Bob-omb Battlefield', group: 'Courses' },
  { seq: 0x0A, name: "Big Boo's Haunt", group: 'Courses' },
  { seq: 0x05, name: 'Dire, Dire Docks', group: 'Courses' },
  { seq: 0x0C, name: 'Hazy Maze Cave', group: 'Courses' },
  { seq: 0x04, name: 'Inside the Castle', group: 'Courses' },
  { seq: 0x06, name: 'Lethal Lava Land', group: 'Courses' },
  { seq: 0x09, name: 'Slider', group: 'Courses' },
  { seq: 0x08, name: 'Snow Mountain', group: 'Courses' },
  { seq: 0x0B, name: 'Piranha Plant Lullaby', group: 'Courses' },
  { seq: 0x13, name: 'Merry-Go-Round', group: 'Courses' },
  { seq: 0x18, name: 'Endless Stairs', group: 'Courses' },
  { seq: 0x11, name: 'Koopa Road', group: 'Bowser' },
  { seq: 0x07, name: 'Bowser Battle', group: 'Bowser' },
  { seq: 0x19, name: 'Final Bowser Battle', group: 'Bowser' },
  { seq: 0x16, name: 'Boss Battle', group: 'Bowser' },
  { seq: 0x0E, name: 'Wing Cap', group: 'Power-ups' },
  { seq: 0x0F, name: 'Metal Cap', group: 'Power-ups' },
  { seq: 0x02, name: 'Title Screen', group: 'Menus & scenes' },
  { seq: 0x21, name: 'File Select', group: 'Menus & scenes' },
  { seq: 0x1A, name: 'Credits', group: 'Menus & scenes' },
];
// a --music / UI value: a SEQ id (number, hex) or a name (case and punctuation ignored); null if unknown
export function musicOf(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number' || /^(0x[0-9a-f]+|\d+)$/i.test(String(v))) {
    const n = Number(v);
    return n === THEME ? 0 : MUSIC.some((m) => m.seq === n) ? n : null;
  }
  const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const m = MUSIC.find((x) => key(x.name) === key(v) || key(x.name).startsWith(key(v)));
  return m ? m.seq : null;
}
