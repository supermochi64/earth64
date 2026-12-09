#ifndef E64_HUD_H
#define E64_HUD_H

/**
 * Earth 64's HUD kit (e64_hud.c): vector shapes with gradients and real typefaces (tools/hud_fonts/), drawn as
 * vertex-coloured / textured triangles at a quarter pixel, so they are sharp at mupen64plus' 1280x960 and in
 * GLideN64 (a texture rectangle is sampled at the N64's own 320x240 there) and smooth at 320x240.
 * Screen pixels, y down, floats; colours 0xRRGGBBAA. Inside hud_begin() / hud_end() (render_hud's ortho matrix).
 *
 *   hud_begin();
 *   hud_disc(160, 120, 20, 20, 0x203040E0, 0x101820E0);
 *   hud_text(E64F_NUM, 160, 110, 12, HUD_CENTER, "88", &gHudWhite);
 *   hud_end();
 */

#include <PR/ultratypes.h>

enum E64HudFontId {
    E64F_NUM,       // Kanit Black Italic: the speedometer's figures
    E64F_SMALL,     // Kanit Black Italic, small: its unit and gear
    E64F_UI,        // Fredoka Bold: prompts, button caps
    E64F_COUNT,
    E64F_EXT0 = E64F_COUNT, E64F_EXT1, // fonts other code brings along (hud_font_register: the plane's, e64_plane.c)
    E64F_EXT2,      // ... the character select screen's (e64_chars.c)
    E64F_MAX
};
enum { HUD_LEFT, HUD_CENTER, HUD_RIGHT };

/* The HUD's grid (Dec 2026: the Shoggoth World hack's compact HUD, hud_compact.c there; docs/knowledge/engineering/
   hud.md has the table): 12 px glyph cells, a 14 px margin left and right, rows at 12 / 26 / 40 from the top and their
   mirror images from the bottom (the bottom edge at 240 - 12). Left-aligned elements start at HUD_LEFT_X, right-
   aligned ones end at HUD_RIGHT_X. */
#define HUD_GLYPH         12.0f
#define HUD_MARGIN_X      14.0f
#define HUD_LEFT_X        HUD_MARGIN_X
#define HUD_RIGHT_X       (320.0f - HUD_MARGIN_X)
#define HUD_ROW_1         12.0f       // a cell's top: lives / stars
#define HUD_ROW_2         26.0f       // coins / the weapon
#define HUD_ROW_3         40.0f       // the red coins
#define HUD_BOTTOM_Y      228.0f      // the bottom edge (the radar, the speedometer, the prompts' row)
#define HUD_BROW_1        (HUD_BOTTOM_Y - HUD_GLYPH)   // the bottom row's cell top (the prompts)
#define HUD_IDLE_FRAMES   45          // standing still this long brings every counter in (1.5 s)
#define HUD_CHANGE_FRAMES 90          // a counter that changed shows on its own this long (3 s)
#define HUD_FADE          8           // frames of a fade
// the speedometer (e64_hud.c) in the bottom right corner: its glass, the bezel's outer edge on the grid's right and
// bottom edges (the plane's ball and throttle sit by it, e64_plane.c)
#define SPD_GLASS         23.0f
#define SPD_OUT           (SPD_GLASS + 1.3f)
#define SPD_CX            (HUD_RIGHT_X - SPD_OUT - 0.2f)   // (its box, with the glass's soft shadow, ends where the
#define SPD_CY            (HUD_BOTTOM_Y - SPD_OUT - 2.6f)  //  stars' does on the right, and on the bottom edge)

struct HudStyle {
    u32 top, bottom;        // the fill: a gradient from the cap line down to the baseline
    u32 outline;            // the dark border hugging each glyph (baked into the glyphs: OUTLINE texels)
    u32 shadow;             // a drop shadow of the outlined shape (0: none)
    f32 shadowDx, shadowDy;
    f32 track;              // extra space between letters (pixels)
    f32 skew;               // italic lean (share of the cap height the top moves right)
};
extern const struct HudStyle gHudWhite;
extern const struct HudStyle gHudTitle;       // the Shoggoth hack's TITLE look (white, E8ECF8, outline 0A1430, a shadow)

void hud_begin(void);
void hud_end(void);
// every later vertex: scaled by s about (ox, oy), alpha times `alpha` (a fade / a pop for a whole widget)
void hud_xform(f32 ox, f32 oy, f32 s, f32 alpha);

u32 hud_mix(u32 a, u32 b, f32 t);
u32 hud_fade(u32 c, f32 a);       // c with its alpha times a

void hud_quad(f32 x0, f32 y0, f32 x1, f32 y1, f32 x2, f32 y2, f32 x3, f32 y3, u32 c0, u32 c1, u32 c2, u32 c3);
void hud_rect(f32 x0, f32 y0, f32 x1, f32 y1, u32 top, u32 bottom);
void hud_line(f32 x0, f32 y0, f32 x1, f32 y1, f32 w, u32 c0, u32 c1);
// an ellipse: radial gradient centre -> rim
void hud_disc(f32 cx, f32 cy, f32 rx, f32 ry, u32 centre, u32 rim);
// an arc band from angle a0 to a1 (SM64 angles: 0x10000 a turn, 0 = right, counter-clockwise on screen), radii r0 -> r1;
// colour along the arc c0 -> c1 (both radii the same)
void hud_arc(f32 cx, f32 cy, f32 r0, f32 r1, s32 a0, s32 a1, s32 segs, u32 c0, u32 c1);
// an arc band with a radial gradient: inner colour -> outer colour (glows, bevels)
void hud_arc_rad(f32 cx, f32 cy, f32 r0, f32 r1, s32 a0, s32 a1, s32 segs, u32 cIn, u32 cOut);
// a ring lit from the top left: `lit` at the top-left, `dark` at the bottom-right (a bezel)
void hud_ring_lit(f32 cx, f32 cy, f32 r0, f32 r1, s32 segs, u32 lit, u32 dark);

// a painted picture in 32 x 32 RGBA32 tiles (nx x ny, neighbours sharing a texel column / row), texel (0, 0) at (x, y),
// k pixels a texel; shadow: a darkened copy's colour and alpha (0: none), offset like the star's drop shadow
// ink: its ink's box in texels (x0, y0, x1, y1): the element's box (tests) is that, not the see-through quads (NULL: the quads)
void hud_picture_tiles(const u32 *tiles, s32 nx, s32 ny, f32 x, f32 y, f32 k, u32 shadow, const s16 *ink);
// text: (x, y) the start of the cap line (left / centre / right by align), `cap` the cap height in pixels -> its width
f32 hud_text(s32 font, f32 x, f32 y, f32 cap, s32 align, const char *s, const struct HudStyle *st);
f32 hud_text_width(s32 font, f32 cap, const char *s, f32 track);
void hud_itoa(char *buf, s32 v);
// a run of characters in TITLE (E64F_NUM at 0.70 of the cell, tracked), the cell's top at y -> the pen after it / its width
f32 hud_title_text(const char *s, f32 pen, f32 y, f32 cell, const struct HudStyle *st);
f32 hud_title_width(const char *s, f32 cell);
// another font for E64F_EXT0 / EXT1 (a struct like e64_hudfont.inc.h's, from tools/hud_fonts/build_hud_fonts.py)
void hud_font_register(s32 id, const void *font);

// recording what does not change into a display list of its own, to be replayed (e64_hud.c's notes): begin, draw as
// usual (it is drawn this frame too), end -> FALSE if it did not fit in dst (maxG commands) / vtx (maxV vertices)
void hud_rec_begin(Vtx *vtx, s32 maxV);
s32 hud_rec_end(Gfx *dst, s32 maxG);
void hud_rec_play(Gfx *dl);
void hud_flush(void);     // the batch out (before a command of one's own into the frame's list)

// the radar's and the pause map's icons (e64_map.c): vector shapes in the counters' style, recorded once, replayed
// centred on (x, y) at k times the radar's size, their up (0, -1 on screen) turned to the unit direction (ux, uy)
enum E64MapIcon {
    MI_STAR, MI_STAR_DONE, MI_RED, MI_CAR, MI_WAY, MI_ARROW, MI_ARROW_SHADOW, MI_CHEVRON, MI_POINTER, MI_COUNT
};
void hud_map_icon(s32 id, f32 x, f32 y, f32 k, f32 ux, f32 uy);
extern s32 gE64MapIconUse;

// a controller button's cap (A blue, B green, Z grey, S start red, C yellow): centre, radius, the letter on it
void hud_button(f32 cx, f32 cy, f32 r, char button);
// a prompt, centred at (cx, cy): the button's cap and a word, e.g. [B] Get in
void hud_prompt(f32 cx, f32 cy, char button, const char *label, f32 alpha);
void hud_prompt_font(s32 font);   // the prompts' font from now on (the driving HUD sets its own each frame)

// the HUD's element boxes (tests/base/test_hud.py): each element's screen box, from the vertices it emits
enum E64HudBoxId {
    HB_NONE, HB_LIVES, HB_COINS, HB_STARS, HB_POWER, HB_CAMERA, HB_RADAR, HB_DIAL, HB_PROMPT, HB_RIBBON, HB_ALT,
    HB_ATTITUDE, HB_THROTTLE, HB_STALL, HB_DASH, HB_TIMER, HB_KEYS, HB_SEL_TITLE, HB_SEL_NAME, HB_SEL_PROMPT,
    HB_GAUGES, HB_GLASS, HB_WEAPON, HB_AIM, HB_BOSS, HB_TEXTBOX, HB_REDS, HB_SUBTITLE, HB_COUNT
};
#define E64_HUD_BOXES 32
struct E64HudBox { s16 id, x0, y0, x1, y1, pad; };          // screen pixels, y down, x1 / y1 exclusive
struct E64HudBoxes { u32 frame; s32 count; struct E64HudBox b[E64_HUD_BOXES]; };
extern struct E64HudBoxes gE64HudBoxes[2];   // [0] this frame's so far, [1] the last frame's (complete)
void hud_box_begin(s32 id);
void hud_box_end(void);
void hud_box_add(s32 id, f32 x0, f32 y0, f32 x1, f32 y1);
extern s32 gE64PowerMeterBottom;
extern s32 gE64HudAll;              // the counters are all shown (standing still a while, or the pause): e64_weapons.c fades with them
extern s32 gE64HudForce;            // (tests, sheets) 1: the counters always shown, 2: always hidden
void e64_hud_counters_reset(void);  // (a level's start)    // (hud.c, each frame) the power meter's lowest pixel at the top centre, 0: hidden
// the power meter (hud.c render_dl_power_meter: SM64's pop-in and slide move it), centred on (cx, cy), 0..8 wedges;
// registers its box (HB_POWER) and gE64PowerMeterBottom
void e64_hud_power(f32 cx, f32 cy, s32 wedges);

// the driving HUD (e64_car.c e64_car_hud fills it each frame): the speedometer bottom right, the prompts
struct E64DriveHud {
    s32 driving;            // in the car, driving: the dial shows (it fades in and out by itself)
    f32 kmh;                // signed (reverse < 0)
    f32 topKmh;             // the car's top speed: the red zone starts there
    f32 rev;                // 0..1: the revs through the current gear (the shift lights)
    s32 gear;               // -1 R, 0 N, 1..3
    s32 braking;
    char prompt;            // 0 none, else the button: 'B' get in, 'Z' get out
    const char *promptLabel;
    f32 dialKmh;            // the dial's end (0: the car's 120 km/h)
    s32 plane;              // the plane's dial: no gear badge (the lights show the throttle)
    s32 promptFont;         // the prompt's font (0: E64F_UI)
    f32 promptY;            // the prompt's centre (0: the bottom centre, PROMPT_Y)
    s32 cockpit;            // the plane's cockpit panel is up: the camera icon makes way as for the dial
};
void e64_hud_drive(const struct E64DriveHud *d);
s32 e64_hud_driving(void);  // the dial is up (hud.c: the camera icon makes way)
extern u32 gE64HudTicks, gE64HudCountTicks, gE64HudPowerTicks;
extern s32 gE64HudRecords;
extern s32 gE64HudDemo;
extern f32 gE64HudDemoKmh;

#endif
