#ifndef E64_CHARS_H
#define E64_CHARS_H

/**
 * Earth 64: who the player plays (docs/CHARACTERS.md). Mario (vanilla, from the user's ROM) or one of our own models
 * on Mario's skeleton: Dario, Trump, Elon. Their display lists (tools/chars/build.mjs -> e64_chardata_*.c) live in the
 * ROM segment "e64chars" (linked at 0x06000000); the base DMAs the chosen one into a buffer and points segment 6 at
 * it, then puts its lists into the nodes of Mario's own graph (gLoadedGraphNodes[MODEL_MARIO]): every switch, every
 * animation and every move stays Mario's. e64_chars.c also has the select screen, the pause menu's CHARACTER, the
 * save byte, the HUD icon and the voice filter.
 */

#include <PR/ultratypes.h>
#include <PR/gbi.h>
#include "types.h"
#include "e64_charmap.h"

#define E64_CHAR_SEGMENT 0x06
#define E64_CHAR_COUNT 4            // 0 Mario, 1 Dario, 2 Trump, 3 Elon
enum E64CharId { E64_CHAR_MARIO, E64_CHAR_DARIO, E64_CHAR_TRUMP, E64_CHAR_ELON };

/* one character (in the e64chars segment): its lists for each of Mario's (e64_charmap.h order), normal and metal */
struct E64CharData {
    char name[12];
    s16 pitch;                      // (unused: the characters have voice banks of their own, e64_voice.c)
    s16 pad;
    const Gfx *normal[E64_CHAR_NDL];
    const Gfx *metal[E64_CHAR_NDL];
    const u16 *icon;                // 32 x 32 RGBA16, the HUD's head (lives)
    const u16 *icon16;              // 16 x 16 RGBA16, the camera HUD's head (Mario cam)
};
extern const struct E64CharData e64_char_dario, e64_char_trump, e64_char_elon;
extern const Gfx e64_char_stage_dl[];
extern Gfx gE64MetalMat[];          // Mario's metal material, copied from his own list at run time (e64_chars.c)

/* the select screen's font (e64_chardata_font.c from tools/hud_fonts/build_hud_fonts.py, in the e64chars segment:
   loaded with the select screen; its pointers are segmented, e64_chars.c registers a copy with virtual ones) */
extern const u8 e64_charfonts[]; // (struct E64HudFont[1])

// the state (tests read it: keep the offsets)
struct E64CharState {
    /*0x00*/ s32 current;           // the character playing (E64CharId)
    /*0x04*/ s32 loaded;            // the character whose lists are in the segment buffer (-1 none; 99: all, the select)
    /*0x08*/ s32 patchedNodes;      // nodes of Mario's graph that point at the character's lists
    /*0x0C*/ u32 bufBytes;          // the buffer (main pool) while a character other than Mario plays
    /*0x10*/ s32 selecting;         // the select screen is up
    /*0x14*/ s32 cursor;            // its cursor
    /*0x18*/ s32 saved;             // the save file's byte (0 none, else character + 1)
    /*0x1C*/ s32 returning;         // CHARACTER from the pause menu: back to the spot after the select screen
    /*0x20*/ s32 selectFrames;      // frames the select screen has run
    /*0x24*/ s32 confirmed;         // the select screen's choice was made (A)
    /*0x28*/ s32 startChar;         // the generator's starting character (blob header 0xFC, v3+; 0 = Mario)
    /*0x2C*/ u32 selPoolUsed;       // main pool bytes the select screen took
    /*0x30*/ s32 camHold;           // (tests) the select screen leaves its camera and the characters' turns alone
    /*0x34*/ s32 blockedNote;       // the pause menu's "GET OUT FIRST" under CHARACTER (frames; in a car or plane)
};
extern struct E64CharState gE64Char;

// the level
void e64_char_level_load(void);         // (e64_set_mario_pos, before the page cache) the chosen character in Mario's graph
void e64_char_level_tick(void);         // (the manager's loop) back to the spot after the pause menu's CHARACTER
const u16 *e64_char_icon(s32 small);    // the HUD's head, 32 or (small) 16 texels (NULL: Mario's own)
void e64_char_pause_pick(void);         // CHARACTER picked: remember the spot, off to the select screen
s32 e64_char_pause_ok(void);            // CHARACTER can be picked now (not in the car or the plane)
u32 e64_char_filter_sound(u32 soundBits); // (play_sound, stop_sound) the others' own voice lines; 0 = dropped

// the level scripts (levels/intro/script.c patch)
s32 e64_char_boot_check(s16 arg, s32 reg);   // 1: straight to the select screen (from the pause menu)
extern const LevelScript e64_char_select_script[];
#define E64_MENU_OPT_CHARACTER 6

// the save file (save_file.c patch)
u8 e64_save_get_character(void);
void e64_save_set_character(u8 c);

#endif
