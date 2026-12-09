#ifndef E64_SOUND_H
#define E64_SOUND_H

/**
 * Earth 64's sound (e64_sound.c, docs/knowledge/engineering/sound.md): the car's engine, tyres, horn, doors and
 * crashes, and the city's ambience, on six channels of the sound player that the game drives itself (sound player
 * channels 10-15, bank 26_e64 of synthesised samples: base/tools/synth_sounds.py).
 */

#include <PR/ultratypes.h>

// the one-shots and loops (00_sound_player.s .channel_e64_table, the bank's instrument order)
enum E64Snd {
    E64_SND_ENGINE_LO, E64_SND_ENGINE_HI, E64_SND_SQUEAL, E64_SND_ROAD,
    E64_SND_TRAFFIC, E64_SND_PARK, E64_SND_WATER, E64_SND_WIND,
    E64_SND_DOOR_OPEN, E64_SND_DOOR_CLOSE, E64_SND_STARTER, E64_SND_CRASH, E64_SND_POP, E64_SND_HORN,
    E64_SND_SPARROW, E64_SND_WARBLER, E64_SND_TIT, E64_SND_PIGEON, E64_SND_FAR_HORN, E64_SND_SIREN,
    E64_SND_JET, E64_SND_STALL,   // (the jet's loop: the sequence's .sound_e64_prop slot)
    E64_SND_BOOM, E64_SND_FIRE,   // the jet's crash: the blast (one-shot), the wreck's fire (a loop)
    E64_SND_PUNCH_JAB, E64_SND_PUNCH_HOOK, E64_SND_PUNCH_KICK,  // a blow landing on a townsperson (e64_life.c)
    E64_SND_PEOPLE,               // the townspeople's cries: E64_PEOPLE_VOICES voices x E64_CRIES (voice-major)
    // the sword fight (base/tools/synth_duel.py; docs/knowledge/engineering/sound.md "The party duel")
    E64_SND_CUT_LIGHT = E64_SND_PEOPLE + 4 * 6, E64_SND_CUT_HEAVY, E64_SND_SPIN, E64_SND_CLASH, E64_SND_PARRY,
    E64_SND_FLESH, E64_SND_FLESH_HEAVY, E64_SND_GORE, E64_SND_FALL, E64_SND_SCRAPE, E64_SND_RING,
    E64_SND_CUT_LIGHT_B, E64_SND_CUT_HEAVY_B, E64_SND_CLASH_B, E64_SND_FLESH_B, E64_SND_FLESH_HEAVY_B, E64_SND_GORE_B,
    E64_SND_CRACK,
    E64_SND_SPLAT,                // a body struck by the jet / thrown by its blast (e64_sound_impact; after the duel's)
    E64_SND_COUNT
};
#define E64_SND_DUEL E64_SND_CUT_LIGHT   // (the first of the fight's samples: e64_duel.h's lengths start there)

// the townspeople's voices (docs/knowledge/engineering/voices.md "The townspeople"): two men and two women, each crying out six ways
#define E64_PEOPLE_VOICES 4         // 0, 1 men; 2, 3 women
enum E64Cry {
    E64_CRY_OW, E64_CRY_UGH, E64_CRY_AGH,   // the one hit: a pain cry
    E64_CRY_DOWN,                           // knocked down or killed: a long, loud cry
    E64_CRY_SCREAM, E64_CRY_HELP,           // the fleeing crowd (rate-limited: one at a time, cooldowns)
    E64_CRIES
};
enum { E64_BLOW_JAB, E64_BLOW_HOOK, E64_BLOW_KICK };   // e64_sound_punch's kinds (lighter to heavier)

// what the car tells the sound every frame it is driven (e64_sound_car's flags)
#define E64_CAR_THROTTLE 0x01   // A (and not B)
#define E64_CAR_BRAKE    0x02   // braking (B moving forwards, A moving backwards, the Z stop)
#define E64_CAR_DRIFT    0x04   // R held on the ground
#define E64_CAR_GROUND   0x08   // the wheels on the ground
#define E64_CAR_HORN     0x10

// the car's moments (e64_sound_car_event)
enum { E64_CAR_EV_OPEN, E64_CAR_EV_IN, E64_CAR_EV_OUT, E64_CAR_EV_CRASH, E64_CAR_EV_LAND };

// the sound's state (read by the tests: keep the offsets)
struct E64Sound {
    /*0x00*/ f32 rpm;
    /*0x04*/ s32 gear;          // -1 reverse, 0 .. 3
    /*0x08*/ f32 throttle;
    /*0x0C*/ f32 engVol;        // the engine's two voices together
    /*0x10*/ f32 engPitch;      // the low voice's pitch (rpm / 1200)
    /*0x14*/ f32 squeal;
    /*0x18*/ f32 bed[5];        // the ambience's weights: traffic, park, water, wind, road
    /*0x2C*/ s8 slotBed[2];     // the beds the two ambience channels play (-1 none)
    /*0x2E*/ s16 pad;
    /*0x30*/ f32 height;        // Mario over the lowest ground around him (units)
    /*0x34*/ s32 frames;        // ticks in a level
    /*0x38*/ s32 oneShots;      // one-shots played
    /*0x3C*/ s32 lastOneShot;   // the last one (E64_SND_*)
    /*0x40*/ f32 slotVol[2];
    /*0x48*/ u32 ticks;         // CPU time of the last tick (osGetCount ticks)
    /*0x4C*/ s32 testSolo;      // tests only (the game never sets it): bit 0 silences the level's music,
                                //  bit 1 plays every voice at once (a drift at speed, the horn held)
    /* the punches and the townspeople's voices (channels 10 and 11 on foot: e64_sound_cry) */
    /*0x50*/ s32 punches;       // punch sounds played
    /*0x54*/ s32 lastPunch;     // ... the last one's E64_SND_*
    /*0x58*/ s32 cries;         // voices started (cries and screams)
    /*0x5C*/ s32 screams;       // ... of them screams / shouts for help
    /*0x60*/ s32 refused;       // voices asked for and refused (busy, cooling down, driving, too far)
    /*0x64*/ s32 lastCry;       // the last voice started: E64_SND_* (the voice and the cry)
    /*0x68*/ s32 maxVoices;     // the most voices at once since the level started
    /*0x6C*/ s8 voiceSnd[2];    // what the two voice channels play now (-1 nothing)
    /*0x6E*/ s16 voiceLeft[2];  // ... frames left
    /*0x72*/ s16 pad2;
    /*0x74*/ f32 voiceVol[2], voicePan[2];
    /* the sword fight (e64_sound_duel; in the temple channels 10-15 are a pool of six one-shot voices) */
    /*0x84*/ s32 mode;          // 0 silent, 1 the map (BOB), 2 the temple
    /*0x88*/ s32 sfx;           // one-shots the fight started
    /*0x8C*/ s32 sfxRefused;    // ... refused (every voice busy with something more important, too far)
    /*0x90*/ s32 sfxLast;       // the last one's E64_SND_*
    /*0x94*/ s32 poolMax;       // the most pool voices at once
    /*0x98*/ u16 evCount[16];   // e64_sound_duel calls that sounded, per E64_DUEL_* (E64_DUEL_EVENTS)
    /*0xB8*/ s32 logNext;       // the log's next slot (counts up; slot = logNext % 32)
    /*0xBC*/ struct { u32 frame; u8 ev, snd; s8 voice; u8 vol; } log[32];   // the last starts (gGlobalTimer, the event,
                                //  the sample, the pool voice or -1 on the map, the volume x 255)
    /*0x1BC*/ s32 retries;      // pool starts that had no note 3 frames on and were started again (e64_sound.c pool_tick)
    /*0x1C0*/ s32 retryWhy;     // the last one's state: 1 no layer, 2 layer off, 4 no note, 8 the note another's, 16 the go unread
    /*0x1C4*/ u8 logLevel[32];  // per log slot: the pool voice's note 3 frames on, its target volume (L + R) / 256 (0: none; 254 cut before)
    /* bodies struck by the jet (e64_sound_impact) */
    /*0x1E4*/ s32 impacts;       // body hits played (E64_SND_SPLAT)
    /*0x1E8*/ s32 impactCries;   // ... their cries played on a channel the engine left free (flying, the fire)
    /*0x1EC*/ s32 impactFrame;   // gE64Sound.frames when the last one played
    /*0x1F0*/ s32 impactCh;      // ... the channel its thud took (15 the one-shots', 11 under the blast's boom)
    /*0x1F4*/ s32 impactNotes;   // layer one-shots (11, 12) holding their note 3 frames on
    /*0x1F8*/ s32 impactRetries; // ... that had none and were started again (impactWhy: as retryWhy)
    /*0x1FC*/ s32 impactWhy;
    /* the hits on the map's townspeople (e64_sound_ped, map_hit_play: sound.md "Pedestrian hits on the map") */
    /*0x200*/ u16 pedCount[4];  // the log's E64_SEV_* starts: cries, punches, thuds (the car's), -
    /*0x208*/ s32 pedHits;      // e64_sound_ped calls that sounded (one a person a frame)
    /*0x20C*/ s32 limited;      // pool starts the limiter turned down to the room left (e64_sound.c "the limiter")
};
// the log's events beyond the fight's (E64_DUEL_*): the map's cries, punches and the car's thuds
#define E64_SEV_CRY   16
#define E64_SEV_PUNCH 17
#define E64_SEV_THUD  18
extern struct E64Sound gE64Sound;

void e64_sound_tick(void);                                  // (sound_init.c audio_game_loop_tick: every frame)
void e64_sound_car(f32 fwdSpeed, f32 slip, s32 flags);      // (e64_car.c: every frame it is driven)
void e64_sound_car_event(s32 ev, f32 strength);             // (e64_car.c)

// the plane (e64_plane.c): every frame it is flown, its throttle (0..1), airspeed (units a frame, real scale) and flags
#define E64_PLANE_GROUND 0x01   // on its wheels (or floats)
#define E64_PLANE_STALL  0x02   // the stall horn
#define E64_PLANE_CHIRP  0x04   // the tyres touching down this frame
enum { E64_PLANE_EV_START, E64_PLANE_EV_STOP, E64_PLANE_EV_BOOM };   // (BOOM: the jet blew up -- the blast, then the
                                                                    //  fire's roar fading over ~5 s)
void e64_sound_plane(f32 throttle, f32 speed, s32 flags);
void e64_sound_plane_event(s32 ev);

// the townspeople (e64_life.c): a blow landing (E64_BLOW_*: the jab, the second punch, a kick / dive), and a person's
// voice: `voice` 0..3, `cry` E64_CRY_*, `pos` their x, y, z (followed while it plays: volume by the distance to Mario,
// pan by the camera). One person one voice; two voices at most; a scream waits for its turn (none while another
// scream plays, a cooldown after one) and a cry takes over a scream. TRUE if it plays. On foot only (the voices borrow
// the engine's channels).
void e64_sound_punch(s32 blow);
void e64_sound_punch_kill(s32 blow, s32 kill);     // (the blow that felled someone: the heaviest punch, at full)
// a townsperson hit on the map (e64_life.c hit_person): E64_HIT_*, outcome 0 hurt / 1 down / 2 killed, their x, y, z,
// the car's speed -- the impact, the spatter, the fall (sound.md "Pedestrian hits on the map")
void e64_sound_ped(s32 kind, s32 outcome, const f32 *pos, f32 speed);
s32 e64_sound_cry(s32 voice, s32 cry, const f32 *pos);
// a body struck by Mario's jet or thrown by its crash's blast (e64_life.c): a heavy wet crunch (E64_SND_SPLAT) that
// sits over the jet (the engine ducks under it) and, with `voice` 0..3, their cry (E64_CRY_*) on a channel the jet or
// the fire leaves free (the voices' own two are the engine's while flying). strength 0..1; `delay` frames from now
// (a blast's bodies one after another). Four wait at most.
void e64_sound_impact(f32 strength, s32 voice, s32 cry, s32 delay);
s32 e64_sound_cry_pitch(s32 voice, s32 cry, const f32 *pos, f32 pitch);   // (the host's: a man's voice pitched down)

/* The sword fight (the katana anywhere, the party's duel in the temple). In the temple there is no car and no city, so
   all six of our channels are a pool of one-shot voices (priority, the oldest of the least important taken over,
   positional: volume by the distance to Mario, pan by the camera); on the map only the one-shots' channel. `pos` the
   source's x, y, z followed while it plays (NULL: at Mario), `strength` 0..1 (how hard: louder, lower, wetter). Each
   event picks among its samples and varies pitch and volume, so a combo never repeats one sample. Returns the voice
   (>= 0) or -1 (nothing sounded: the caller may fall back on SM64's own). */
enum E64DuelEv {
    E64_DUEL_CUT,           // Mario's katana: a combo cut (strength: the cut's weight; >= 0.5 the third)
    E64_DUEL_LUNGE,         // ... the running lunge
    E64_DUEL_SPIN,          // ... the air spin
    E64_DUEL_DASH,          // ... the Z+B dash (the rush through them)
    E64_DUEL_SABRE,         // a guest's sabre swinging (pos: the guest; strength 1 the host)
    E64_DUEL_CLASH,         // blade meets blade
    E64_DUEL_PARRY,         // a cut parried
    E64_DUEL_FLESH,         // a cut landing on a body (strength: the katana's blood, a heavy blow)
    E64_DUEL_KILL,          // the felling blow
    E64_DUEL_GORE,          // the blood bursting (strength: how much)
    E64_DUEL_FALL,          // a body hitting the floor (strength: how heavy; 0.3: a sabre dropped)
    E64_DUEL_SCRAPE,        // the blade grinding in the floor: a held loop (e64_sound_duel_hold every frame)
    E64_DUEL_RING,          // the blade comes free
    E64_DUEL_CRACK,         // the floor cracking (strength: the blow, 0.35 .. 1)
    E64_DUEL_HURT,          // Mario cut by a sabre
    E64_DUEL_DRAW,          // a sabre drawn (the guests)
    E64_DUEL_EVENTS
};
s32 e64_sound_duel(s32 ev, const f32 *pos, f32 strength);
void e64_sound_reserve(f32 amp, s32 frames);   // SM64's own sound of the fight playing now: its peak per side, frames
extern u32 gE64SoundHitFrame;   // gGlobalTimer when an impact (clash, parry, flesh, kill) last sounded: the katana's own
                                //  generic hit sound stays out of that frame (the temple's foes sound their own)
void e64_sound_duel_hold(s32 ev, f32 vol, f32 pitch);      // the held loop's level this frame (vol 0: it stops)
// ... `frames` later (the spatter after the slice, a cry after the blow: not all at once, which clipped the mixer)
void e64_sound_duel_after(s32 frames, s32 ev, const f32 *pos, f32 strength);
void e64_sound_cry_after(s32 frames, s32 voice, s32 cry, const f32 *pos, f32 pitch);
extern f32 gE64MusicDuck;       // the level's music under the fight's strikes (1 = as it is; src/audio/effects.c)

#endif
