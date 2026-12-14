/**
 * Seconds of advancing playback after which a source that has decoded video
 * but not a single audio byte is reported. Chromium decodes the first audio
 * packets within the first second; the margin covers slow live starts and
 * HLS audio renditions that begin a segment after the video.
 */
export const AUDIO_DECODE_MIN_PLAYED_SECONDS = 4;

/**
 * Chromium's per-load media decode counters
 * (`webkitAudioDecodedByteCount` / `webkitVideoDecodedByteCount`). They keep
 * counting while the element is muted or at volume zero, so they report
 * decoding, not audibility.
 */
export interface MediaDecodeCounters {
    readonly audioBytes: number;
    readonly videoBytes: number;
}

export const AudioDecodeVerdict = {
    /** Not enough playback yet to decide. */
    Pending: 'pending',
    /** Audio is being decoded; nothing to report for this source. */
    AudioDecoded: 'audio-decoded',
    /**
     * Video decodes but audio does not: the audio codec is unsupported by
     * the browser (AC-3, E-AC-3, DTS, ...) or the source carries no audio.
     * The two are indistinguishable from the element alone.
     */
    NoAudioDecoded: 'no-audio-decoded',
} as const;

export type AudioDecodeVerdict =
    (typeof AudioDecodeVerdict)[keyof typeof AudioDecodeVerdict];

/**
 * Decides from the decode counters and the seconds the source has actually
 * played (seeks and stalls excluded) whether audio is missing.
 */
export function evaluateAudioDecode(
    playedSeconds: number,
    counters: MediaDecodeCounters
): AudioDecodeVerdict {
    if (counters.audioBytes > 0) {
        return AudioDecodeVerdict.AudioDecoded;
    }
    return playedSeconds >= AUDIO_DECODE_MIN_PLAYED_SECONDS &&
        counters.videoBytes > 0
        ? AudioDecodeVerdict.NoAudioDecoded
        : AudioDecodeVerdict.Pending;
}
