#ifndef E64_VOICE_H
#define E64_VOICE_H
/*
 * The characters' own voice banks (e64_voice.c; docs/knowledge/engineering/voices.md).
 */
#include <PR/ultratypes.h>

#define E64_VOICE_BANK_MARK 100   // `chan_setbank 100` in the sound player = the voice bank of who plays

void e64_voice_audio_tick(void);  // (audio thread, process_sequences) the character's bank in, status COMPLETE
s32 e64_voice_bank(void);         // (seqplayer.c) the bank id in our buffer, -1 = none
s32 e64_voice_owns(void *p);      // (seqplayer.c get_instrument) TRUE for an instrument in our buffer
s32 e64_voice_bank_for(s32 character); // the voice bank of a character (1..3), -1 = Mario's own voice
u32 e64_voice_remap(u32 soundBits);    // a vanilla voice sound -> the character's slot (0x40 + slot), else as is
void e64_voice_game_tick(void);    // (game thread, e64_sound_tick) plays gE64SoundTest (tests)
extern u32 gE64SoundTest;

#endif
