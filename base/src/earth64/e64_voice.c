/*
 * Earth 64: the characters' own voices (docs/CHARACTERS.md "The voice", docs/knowledge/engineering/voices.md).
 *
 * Dario, Trump and Elon each have a voice bank of their own (sound/sound_banks/27..29_e64_voice_<id>.json, made by
 * base/tools/voices/make_voices.py: designed TTS voices + DSP, no recording of anyone). The banks are NOT in the
 * sound player's bank list, so nothing loads them with the sequence: only the bank of the character being played is
 * in RAM, in sE64VoiceBuf (outside the audio heap: no persistent-pool budget, and an audio reset cannot drop it).
 * The samples themselves stream from ROM like every other sample.
 *
 *   game thread   play_sound / stop_sound -> e64_char_filter_sound (e64_chars.c): a voice sound id with a slot
 *                 becomes 0x40 + slot; the sound player's voice table plays those with `chan_setbank 100`
 *   audio thread  e64_voice_audio_tick (start of process_sequences): DMAs the character's bank in when it changes,
 *                 keeps its load status COMPLETE (audio resets clear every status)
 *                 chan_setbank 100 -> e64_voice_bank() (seqplayer.c); get_instrument accepts instruments in our
 *                 buffer (e64_voice_owns)
 */
#include <ultra64.h>
#include "sm64.h"
#include "sounds.h"
#include "macros.h"
#include "audio/internal.h"
#include "audio/load.h"
#include "audio/heap.h"
#include "audio/external.h"
#include "e64_chars.h"
#include "e64_voice.h"
#include "e64_voicemap.h"

#define ALIGN16(val) (((val) + 0xF) & ~0xF) // (as load.c)

u8 sE64VoiceBuf[E64_VOICE_BUF_BYTES] __attribute__((aligned(16)));
s32 sE64VoiceHave = -1;        // the bank id in the buffer (tests read it)
s32 sE64VoiceErr = 0;          // 1 = a bank did not fit the buffer
static OSMesgQueue sE64VoiceQ;
static OSMesg sE64VoiceMsg;
static OSIoMesg sE64VoiceIo;
static u8 sE64VoiceQInit = FALSE;

static void voice_dma(uintptr_t rom, void *ram, u32 len) {
    // our own queue: the game thread's immediate loads use gAudioDmaMesgQueue, maybe at this very moment
    if (!sE64VoiceQInit) {
        osCreateMesgQueue(&sE64VoiceQ, &sE64VoiceMsg, 1);
        sE64VoiceQInit = TRUE;
    }
    osInvalDCache(ram, len);
    osPiStartDma(&sE64VoiceIo, OS_MESG_PRI_HIGH, OS_READ, rom, ram, len, &sE64VoiceQ);
    osRecvMesg(&sE64VoiceQ, NULL, OS_MESG_BLOCK);
}

s32 e64_voice_bank_for(s32 character) {
    if (character < 1 || character > 3) {
        return -1;
    }
    return sE64VoiceBankOf[character];
}

void e64_voice_audio_tick(void) {
    s32 want = e64_voice_bank_for(gE64Char.current);
    u32 hdr[4];
    s32 len;

    if (want < 0 || gAlCtlHeader == NULL || gCtlEntries == NULL || want >= gAlCtlHeader->seqCount) {
        return;
    }
    if (want != sE64VoiceHave) {
        if (sE64VoiceHave >= 0) {
            gBankLoadStatus[sE64VoiceHave] = SOUND_LOAD_STATUS_NOT_LOADED;
        }
        // (as bank_load_immediate: a 16-byte header (instrument and drum counts), then the bank)
        len = ALIGN16(gAlCtlHeader->seqArray[want].len + 0xf) - 0x10;
        if (len > (s32) sizeof(sE64VoiceBuf)) {
            sE64VoiceErr = 1;
            sE64VoiceHave = -1;
            return;
        }
        voice_dma((uintptr_t) gAlCtlHeader->seqArray[want].offset, hdr, 0x10);
        voice_dma((uintptr_t) (gAlCtlHeader->seqArray[want].offset + 0x10), sE64VoiceBuf, len);
        patch_audio_bank((struct AudioBank *) sE64VoiceBuf, gAlTbl->seqArray[want].offset, hdr[0], hdr[1]);
        gCtlEntries[want].numInstruments = (u8) hdr[0];
        gCtlEntries[want].numDrums = (u8) hdr[1];
        gCtlEntries[want].instruments = ((struct AudioBank *) sE64VoiceBuf)->instruments;
        gCtlEntries[want].drums = ((struct AudioBank *) sE64VoiceBuf)->drums;
        sE64VoiceHave = want;
    }
    if (gBankLoadStatus[want] != SOUND_LOAD_STATUS_COMPLETE) {
        gBankLoadStatus[want] = SOUND_LOAD_STATUS_COMPLETE;
    }
}

s32 e64_voice_bank(void) {
    return sE64VoiceHave;
}

s32 e64_voice_owns(void *p) {
    return (uintptr_t) p >= (uintptr_t) sE64VoiceBuf && (uintptr_t) p < (uintptr_t) sE64VoiceBuf + sizeof(sE64VoiceBuf);
}

u32 e64_voice_remap(u32 bits) {
    u32 id = (bits & SOUNDARGS_MASK_SOUNDID) >> SOUNDARGS_SHIFT_SOUNDID;
    u32 slot;

    if (id >= ARRAY_COUNT(sE64VoiceSlotOf) || (slot = sE64VoiceSlotOf[id]) == 0xFF) {
        return bits;
    }
    return (bits & ~SOUNDARGS_MASK_SOUNDID) | ((E64_VOICE_FIRST_SOUND + slot) << SOUNDARGS_SHIFT_SOUNDID);
}

/* (tests) a sound the harness wants played: it writes the sound bits here, the game plays them once (game thread:
 * the start of e64_sound_tick). tests/base/test_voices.py plays every voice line of every character this way. */
u32 gE64SoundTest = 0;

void e64_voice_game_tick(void) {
    if (gE64SoundTest != 0) {
        u32 bits = gE64SoundTest;
        gE64SoundTest = 0;
        play_sound(bits, gGlobalSoundSource);
    }
}
