import {
    DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS,
    LIVE_SUBTITLES_LAB,
    LIVE_SUBTITLES_LANGUAGES,
    liveSubtitlesTargetLanguage,
    normalizeLiveSubtitlesLabOptions,
} from './labs-live-subtitles';
import {
    DEFAULT_LABS_SETTINGS,
    LAB_DEFINITIONS,
    normalizeLabsSettings,
} from './labs-settings';

describe('live subtitles lab options', () => {
    it('is a registered lab that is off by default', () => {
        expect(LAB_DEFINITIONS).toContain(LIVE_SUBTITLES_LAB);
        expect(DEFAULT_LABS_SETTINGS.liveSubtitles).toBe(false);
        expect(DEFAULT_LABS_SETTINGS.liveSubtitlesOptions).toEqual(
            DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS
        );
        expect(
            LIVE_SUBTITLES_LAB.requirements.map((item) => item.check)
        ).toEqual([
            'live-subtitles-runtime',
            'live-subtitles-engine',
            'live-subtitles-player',
        ]);
    });

    it('keeps valid stored values', () => {
        const stored = {
            engineUrl: 'ws://192.168.1.20:9000',
            targetLanguage: 'pt-BR',
            sourceLanguage: 'de',
            holdLivePicture: false,
            voiceOver: true,
        };
        expect(normalizeLiveSubtitlesLabOptions(stored)).toEqual(stored);
        expect(
            normalizeLabsSettings({ liveSubtitlesOptions: stored })
                .liveSubtitlesOptions
        ).toEqual(stored);
    });

    it.each([
        [undefined],
        [null],
        ['text'],
        [[]],
        [
            {
                engineUrl: 'http://127.0.0.1:8765',
                targetLanguage: 'Russian!',
                sourceLanguage: 5,
                holdLivePicture: 'no',
                voiceOver: 'yes',
            },
        ],
        [{ engineUrl: `ws://${'a'.repeat(400)}`, targetLanguage: '' }],
        [{ engineUrl: 'ws://two words' }],
    ])('falls back to the defaults for %j', (stored) => {
        expect(normalizeLiveSubtitlesLabOptions(stored)).toEqual(
            DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS
        );
    });

    it('writes the subtitles in the chosen or the interface language', () => {
        expect(
            liveSubtitlesTargetLanguage({ targetLanguage: 'ru' }, 'de')
        ).toBe('ru');
        expect(liveSubtitlesTargetLanguage({ targetLanguage: '' }, 'de')).toBe(
            'de'
        );
        expect(liveSubtitlesTargetLanguage({ targetLanguage: '' }, 'by')).toBe(
            'be'
        );
        expect(liveSubtitlesTargetLanguage({ targetLanguage: '' }, 'ary')).toBe(
            'ar'
        );
        expect(
            liveSubtitlesTargetLanguage({ targetLanguage: '' }, 'zhtw')
        ).toBe('zh-TW');
        expect(
            liveSubtitlesTargetLanguage({ targetLanguage: '' }, undefined)
        ).toBe('en');
    });

    it('offers each language once, in codes the options accept', () => {
        expect(new Set(LIVE_SUBTITLES_LANGUAGES).size).toBe(
            LIVE_SUBTITLES_LANGUAGES.length
        );
        for (const code of LIVE_SUBTITLES_LANGUAGES) {
            expect(
                normalizeLiveSubtitlesLabOptions({ targetLanguage: code })
                    .targetLanguage
            ).toBe(code);
        }
    });
});
