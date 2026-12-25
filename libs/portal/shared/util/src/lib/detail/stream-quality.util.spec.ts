import {
    formatStreamQuality,
    normalizeCodecName,
    qualityFromDimensions,
    readStreamInfo,
    streamQualityLabel,
} from './stream-quality.util';

/**
 * Xtream panels disagree about the shape of `info.video` / `info.audio`.
 *
 * The declared shape is a string array and that is what the mock server and
 * many panels send; others send the ffprobe object. Reading only one of them
 * loses the provider's codec on every response of the other kind.
 *
 * What the array shape carries is a CODEC and nothing else — no language — so
 * it can never feed the "dub may differ" warning. That is the honest outcome
 * rather than a gap: a codec cannot tell one dub from another.
 */
describe('readStreamInfo', () => {
    it('reads the declared array shape', () => {
        expect(readStreamInfo(['H.264'])).toEqual({ codec_name: 'H.264' });
        expect(readStreamInfo(['AAC'])).toEqual({ codec_name: 'AAC' });
    });

    it('reads the ffprobe object shape, dimensions included', () => {
        expect(
            readStreamInfo({ codec_name: 'hevc', width: 3840, height: 2160 })
        ).toEqual({ codec_name: 'hevc', width: 3840, height: 2160 });
    });

    it('skips blank entries rather than stating an empty codec', () => {
        expect(readStreamInfo(['', '   ', 'H.264'])).toEqual({
            codec_name: 'H.264',
        });
    });

    it('trims, since the value is published as a fact', () => {
        expect(readStreamInfo([' H.264 '])).toEqual({ codec_name: 'H.264' });
    });

    it('finds no language in the declared array shape', () => {
        // The shape the repo's own mock sends. It states a codec, so the dub
        // warning stays silent on every source that arrives this way — which
        // is most of them, and is correct: AAC says nothing about which dub
        // this is.
        const audio = readStreamInfo(['AAC']);

        expect(audio?.language).toBeUndefined();
        expect(audio?.tags?.language).toBeUndefined();
    });

    it('reads the language out of ffprobe tags when a panel sends them', () => {
        expect(
            readStreamInfo({ codec_name: 'ac3', tags: { language: 'rus' } })
                ?.tags?.language
        ).toBe('rus');
        // Some panels hoist it out of `tags`.
        expect(
            readStreamInfo({ codec_name: 'ac3', language: 'eng' })?.language
        ).toBe('eng');
    });

    it('says nothing when the provider said nothing', () => {
        // Empty beats wrong: an absent codec must not become a stated one.
        expect(readStreamInfo([])).toBeUndefined();
        expect(readStreamInfo(['', ' '])).toBeUndefined();
        expect(readStreamInfo(undefined)).toBeUndefined();
        expect(readStreamInfo(null)).toBeUndefined();
        expect(readStreamInfo('H.264')).toBeUndefined();
    });
});

describe('normalizeCodecName', () => {
    it.each([
        ['hevc', 'HEVC'],
        ['H265', 'HEVC'],
        ['h264', 'H.264'],
        ['avc', 'H.264'],
        [' av1 ', 'av1'],
        ['  ', null],
        [undefined, null],
    ])('labels %j as %j', (codec, label) => {
        expect(normalizeCodecName(codec)).toBe(label);
    });
});

describe('qualityFromDimensions', () => {
    it.each([
        // Cropping removes lines, so the width names a letterboxed master.
        [1920, 800, '1080p'],
        [2560, undefined, '1440p'],
        [854, 360, '480p'],
        [1024, 576, '576p'],
        [960, 540, '540p'],
        // One width, two formats: only the height tells them apart.
        [720, 576, '576p'],
        [720, 480, '480p'],
        // Without a width, only a near standard height is trusted.
        [undefined, 1080, '1080p'],
        [0, 480, '480p'],
    ])('names %j x %j as %j', (width, height, quality) => {
        expect(qualityFromDimensions(width, height)).toBe(quality);
    });

    it.each([
        // A taller frame is a different shape, not a crop.
        [1440, 1080],
        [640, 480],
        // Between the known formats, or ambiguous.
        [1100, 620],
        [720, undefined],
        [720, 300],
        [undefined, 800],
        [undefined, undefined],
        [Number.NaN, -1],
    ])('says nothing about %j x %j', (width, height) => {
        expect(qualityFromDimensions(width, height)).toBeNull();
    });
});

describe('streamQualityLabel', () => {
    it.each([
        [{ codec_name: 'hevc', width: 3840, height: 2160 }, '4K · HEVC'],
        [{ codec_name: 'h264', width: 1920, height: 800 }, '1080p · H.264'],
        [{ width: 1280, height: 720 }, '720p'],
        // Some panels send the pixel sizes as strings.
        [
            { codec_name: 'h264', width: '1920', height: '1080' },
            '1080p · H.264',
        ],
    ])('names the resolution and codec of %j', (video, label) => {
        expect(streamQualityLabel(video)).toBe(label);
    });

    it('reads string sizes as numbers for every caller', () => {
        expect(readStreamInfo({ width: '1920', height: '1080' })).toEqual({
            width: 1920,
            height: 1080,
        });
    });

    it.each([
        [['H.264']],
        [{ codec_name: 'hevc' }],
        [{ codec_name: 'hevc', width: 0, height: 0 }],
        [{ codec_name: 'hevc', width: 'n/a', height: '' }],
        [[]],
        [null],
        [undefined],
    ])('says nothing without pixel sizes: %j', (video) => {
        expect(streamQualityLabel(video)).toBeNull();
    });
});

describe('formatStreamQuality', () => {
    it('never shows a codec without a resolution', () => {
        expect(formatStreamQuality(undefined, 'HEVC')).toBeNull();
        expect(formatStreamQuality('2160p', undefined)).toBe('4K');
    });
});
