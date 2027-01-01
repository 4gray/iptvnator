import {
    AUDIO_DECODE_MIN_PLAYED_SECONDS,
    AudioDecodeVerdict,
    evaluateAudioDecode,
} from './audio-decode-evidence';

describe('evaluateAudioDecode', () => {
    it('settles as decoded as soon as one audio byte is decoded', () => {
        expect(evaluateAudioDecode(0.2, { audioBytes: 1, videoBytes: 0 })).toBe(
            AudioDecodeVerdict.AudioDecoded
        );
    });

    it('waits for enough played time before reporting missing audio', () => {
        expect(
            evaluateAudioDecode(AUDIO_DECODE_MIN_PLAYED_SECONDS - 0.1, {
                audioBytes: 0,
                videoBytes: 50_000,
            })
        ).toBe(AudioDecodeVerdict.Pending);
    });

    it('reports missing audio once video decoded for the minimum time', () => {
        expect(
            evaluateAudioDecode(AUDIO_DECODE_MIN_PLAYED_SECONDS, {
                audioBytes: 0,
                videoBytes: 50_000,
            })
        ).toBe(AudioDecodeVerdict.NoAudioDecoded);
    });

    it('stays pending while nothing decodes at all', () => {
        expect(
            evaluateAudioDecode(AUDIO_DECODE_MIN_PLAYED_SECONDS * 3, {
                audioBytes: 0,
                videoBytes: 0,
            })
        ).toBe(AudioDecodeVerdict.Pending);
    });
});
