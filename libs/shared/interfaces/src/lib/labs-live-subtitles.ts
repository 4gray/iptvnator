import type { LabDefinition } from './labs-settings';

/**
 * Options of the live subtitles lab: translated subtitles made on the fly
 * from the sound of what is playing, by an engine the user runs on their own
 * computer (docs/architecture/live-subtitles.md).
 */
export interface LiveSubtitlesLabOptions {
    /** WebSocket address of the engine. */
    engineUrl: string;
    /** Language of the subtitles; '' follows the interface language. */
    targetLanguage: string;
    /** Spoken language; `auto` lets the engine detect it. */
    sourceLanguage: string;
    /**
     * Hold a live picture back at the start, so that a phrase is translated
     * before the picture reaches it.
     */
    holdLivePicture: boolean;
    /**
     * Speak each translated line aloud over the programme's own sound,
     * which is lowered while a line is spoken.
     */
    voiceOver: boolean;
}

export const DEFAULT_LIVE_SUBTITLES_ENGINE_URL = 'ws://127.0.0.1:8765';

export const DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS: LiveSubtitlesLabOptions = {
    engineUrl: DEFAULT_LIVE_SUBTITLES_ENGINE_URL,
    targetLanguage: '',
    sourceLanguage: 'auto',
    holdLivePicture: true,
    voiceOver: false,
};

/**
 * Languages offered for the subtitles and for the spoken language. Codes
 * are what the engine's models take (ISO 639-1, with a region where the
 * written language differs).
 */
export const LIVE_SUBTITLES_LANGUAGES: readonly string[] = [
    'ar',
    'be',
    'bg',
    'cs',
    'da',
    'de',
    'el',
    'en',
    'es',
    'fi',
    'fr',
    'he',
    'hi',
    'hr',
    'hu',
    'id',
    'it',
    'ja',
    'ko',
    'nl',
    'no',
    'pl',
    'pt-BR',
    'pt-PT',
    'ro',
    'ru',
    'sk',
    'sr',
    'sv',
    'th',
    'tr',
    'uk',
    'vi',
    'zh',
    'zh-TW',
];

/** Interface language codes that are not the engine's code for the language. */
const INTERFACE_LANGUAGE_CODES: Readonly<Record<string, string>> = {
    ary: 'ar',
    by: 'be',
    zhtw: 'zh-TW',
};

/**
 * The language the subtitles are written in: the option, or the interface
 * language while the option is empty.
 */
export function liveSubtitlesTargetLanguage(
    options: Pick<LiveSubtitlesLabOptions, 'targetLanguage'>,
    interfaceLanguage: string | undefined
): string {
    if (options.targetLanguage) {
        return options.targetLanguage;
    }
    const language = interfaceLanguage || 'en';
    return INTERFACE_LANGUAGE_CODES[language] ?? language;
}

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export function normalizeLiveSubtitlesLabOptions(
    value: unknown
): LiveSubtitlesLabOptions {
    const options =
        typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {};
    const engineUrl = options['engineUrl'];
    const targetLanguage = options['targetLanguage'];
    const sourceLanguage = options['sourceLanguage'];
    return {
        engineUrl:
            typeof engineUrl === 'string' &&
            /^wss?:\/\/[^\s]+$/i.test(engineUrl) &&
            engineUrl.length <= 300
                ? engineUrl
                : DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS.engineUrl,
        targetLanguage:
            typeof targetLanguage === 'string' &&
            LANGUAGE_CODE.test(targetLanguage)
                ? targetLanguage
                : '',
        sourceLanguage:
            typeof sourceLanguage === 'string' &&
            LANGUAGE_CODE.test(sourceLanguage)
                ? sourceLanguage
                : 'auto',
        holdLivePicture: options['holdLivePicture'] !== false,
        voiceOver: options['voiceOver'] === true,
    };
}

const REQUIREMENTS = 'SETTINGS.LABS.REQUIREMENTS';

/**
 * Live subtitles: an entry in the player's subtitle list that translates
 * what is being said. The models run in a separate engine process on the
 * user's computer; the app only sends it the sound and shows what comes
 * back.
 */
export const LIVE_SUBTITLES_LAB: LabDefinition<LiveSubtitlesLabOptions> = {
    id: 'liveSubtitles',
    icon: 'translate',
    titleKey: 'SETTINGS.LABS.LIVE_SUBTITLES',
    descriptionKey: 'SETTINGS.LABS.LIVE_SUBTITLES_DESCRIPTION',
    optionsSection: 'live-subtitles',
    optionsNavLabelKey: 'SETTINGS.NAV_LIVE_SUBTITLES',
    requirements: [
        {
            check: 'live-subtitles-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.LIVE_SUBTITLES_RUNTIME`,
            hintKey: `${REQUIREMENTS}.LIVE_SUBTITLES_RUNTIME_HINT`,
        },
        {
            check: 'live-subtitles-engine',
            level: 'required',
            labelKey: `${REQUIREMENTS}.LIVE_SUBTITLES_ENGINE`,
            hintKey: `${REQUIREMENTS}.LIVE_SUBTITLES_ENGINE_HINT`,
            link: '/workspace/settings/live-subtitles',
        },
        {
            check: 'live-subtitles-player',
            level: 'required',
            labelKey: `${REQUIREMENTS}.LIVE_SUBTITLES_PLAYER`,
            hintKey: `${REQUIREMENTS}.LIVE_SUBTITLES_PLAYER_HINT`,
            link: '/workspace/settings/playback',
        },
    ],
    searchKeywords: [
        'subtitles',
        'translation',
        'translate',
        'captions',
        'speech',
        'whisper',
        'voice',
        'dubbing',
        'language',
    ],
    defaultOptions: DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS,
    normalizeOptions: normalizeLiveSubtitlesLabOptions,
};
