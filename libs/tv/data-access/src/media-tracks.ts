import { hasLunaBus, lunaSubscribe, type LunaReply } from './luna';
import { subtitleChoices, type SubtitleStyle } from './subtitle-style';
import { loadSubtitlePrefs, saveSubtitlePrefs } from './subtitle-prefs';
import { tvLog } from './tv-log';

const MEDIA = 'luna://com.webos.media/';
const MEDIA_ID_POLL_MS = 50;
const MEDIA_ID_TIMEOUT_MS = 30_000;
/** The TV ignores a track chosen before the start seek and its first frames settle. */
const SETTLE_MS = 500;
export const SUBTITLE_DELAY_STEP_MS = 250;
const MAX_DELAY_MS = 10_000;
const REPLY_TIMEOUT_MS = 5_000;

export interface MediaTrack {
    readonly index: number;
    readonly label: string;
    /** The stream's own language tag, to pick the same language next time. */
    readonly language: string;
}
type LunaVideo = HTMLVideoElement & { mediaId?: string };

const languageNames = (() => {
    try {
        return new (
            Intl as unknown as {
                DisplayNames: new (
                    locales: string[],
                    options: { type: 'language' }
                ) => { of(code: string): string | undefined };
            }
        ).DisplayNames(['en'], { type: 'language' });
    } catch {
        // Chromium before 81: tracks are numbered instead.
        return undefined;
    }
})();

function languageName(code: string) {
    if (
        !/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(code) ||
        /^(und|mis|mul|zxx)$/i.test(code)
    )
        return '';
    try {
        return languageNames?.of(code) ?? code;
    } catch {
        return code;
    }
}

/** Named by language; repeats and unnamed tracks are numbered. */
export function nameTracks(
    languages: string[],
    details: string[] = []
): MediaTrack[] {
    const seen = new Map<string, number>();
    return languages.map((raw, index) => {
        const language = /^\(?null\)?$/i.test(raw)
            ? ''
            : raw.trim().toLowerCase();
        const name = languageName(language);
        const count = (seen.get(name) ?? 0) + 1;
        seen.set(name, count);
        const base = name
            ? count > 1
                ? `${name} ${count}`
                : name
            : `Track ${index + 1}`;
        const detail = details[index];
        return {
            index,
            language,
            label: detail ? `${base} · ${detail}` : base,
        };
    });
}

type TrackInfo = Record<string, unknown>;
const records = (value: unknown): TrackInfo[] =>
    // An empty list arrives as "".
    Array.isArray(value)
        ? value.filter((item) => !!item && typeof item === 'object')
        : [];
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Embedded tracks from the TV pipeline's `sourceInfo`; undefined for its empty placeholder. */
export function sourceTracks(reply?: LunaReply) {
    const info = reply?.sourceInfo as TrackInfo | undefined;
    const program = records(info?.programInfo)[0];
    if (!program) return undefined;
    const audio = records(program.audioTrackInfo);
    const subtitles = records(program.subtitleTrackInfo);
    if (
        !audio.length &&
        !subtitles.length &&
        !records(program.videoTrackInfo).length
    )
        return undefined;
    return {
        audio: nameTracks(
            audio.map((track) => text(track.language)),
            audio.map((track) => {
                const channels = Number(track.channels);
                return [
                    text(track.codec).toUpperCase(),
                    channels === 6 ? '5.1' : channels === 8 ? '7.1' : '',
                ]
                    .filter(Boolean)
                    .join(' ');
            })
        ),
        subtitles: nameTracks(subtitles.map((track) => text(track.language))),
    };
}

/**
 * Subtitle and audio tracks inside the playing stream. LG's `<video>` hides
 * tracks embedded in MKV, MP4 and TS files; the TV's media service lists and
 * switches them by the element's `mediaId`. No request leaves the TV for it.
 * Without LG's service bus this stays empty.
 */
export class MediaTracks {
    subtitles: MediaTrack[] = [];
    audio: MediaTrack[] = [];
    /** Undefined is off. */
    subtitle?: number;
    /** Undefined until chosen: the TV does not say which one it started. */
    audioTrack?: number;
    delay = 0;
    /** The TV answered with a track list, even an empty one. */
    listed = false;
    /** The TV turned down the last choice, so the screen may not match it. */
    refused = false;
    prefs = loadSubtitlePrefs();
    private mediaId = '';
    private lastMediaId = '';
    /** The viewer's pick for this title outranks the saved language. */
    private chosen = false;
    /** What the TV last accepted, to return to when it refuses a change. */
    private shown?: number;
    private playingAudio?: number;
    private readonly warned = new Set<string>();
    private poll?: ReturnType<typeof setInterval>;
    private settle?: ReturnType<typeof setTimeout>;
    private unsubscribe?: () => void;
    private readonly handlers: Record<string, () => void>;

    constructor(
        private readonly video: LunaVideo,
        private readonly changed: () => void
    ) {
        this.handlers = {
            loadstart: () => this.begin(),
            emptied: () => this.reset(),
            playing: () => this.applySoon(),
            seeked: () => this.applySoon(),
        };
        Object.keys(this.handlers).forEach((name) =>
            video.addEventListener(name, this.handlers[name])
        );
    }

    selectSubtitle(index?: number) {
        this.chosen = true;
        this.refused = false;
        this.subtitle = index;
        const track = this.subtitles.find((item) => item.index === index);
        this.savePrefs({
            on: !!track,
            ...(track?.language ? { language: track.language } : {}),
        });
        this.apply();
        this.changed();
    }
    selectAudio(index: number) {
        // Two audio switches in a row can stall the TV's decoder.
        if (index === this.audioTrack) return;
        this.refused = false;
        this.audioTrack = index;
        this.call('selectTrack', { type: 'audio', index }, (accepted) => {
            if (accepted) this.playingAudio = index;
            // A newer choice is still waiting for its own answer.
            else if (this.audioTrack !== index) return false;
            // Undone, so the same track can be tried again.
            else this.audioTrack = this.playingAudio;
            return true;
        });
        this.changed();
    }
    setStyle(style: Partial<SubtitleStyle>) {
        this.refused = false;
        this.savePrefs({ style: { ...this.prefs.style, ...style } });
        if (this.subtitle !== undefined) this.applyStyle();
        this.changed();
    }
    /** Positive shows subtitles later. Belongs to this title only. */
    setDelay(delay: number) {
        this.delay = Math.max(-MAX_DELAY_MS, Math.min(MAX_DELAY_MS, delay));
        this.refused = false;
        this.call('setSubtitleSync', { sync: this.delay });
        this.changed();
    }
    /** Call before leaving a stream: its ID can linger on the element. */
    retire() {
        this.lastMediaId =
            String(this.video.mediaId ?? '').trim() || this.lastMediaId;
    }
    dispose() {
        this.reset();
        Object.keys(this.handlers).forEach((name) =>
            this.video.removeEventListener(name, this.handlers[name])
        );
    }

    private savePrefs(change: Partial<MediaTracks['prefs']>) {
        this.prefs = { ...this.prefs, ...change };
        saveSubtitlePrefs(this.prefs);
    }
    private reset() {
        clearInterval(this.poll);
        clearTimeout(this.settle);
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.lastMediaId = this.mediaId || this.lastMediaId;
        this.mediaId = '';
        this.subtitles = [];
        this.audio = [];
        this.subtitle = undefined;
        this.audioTrack = undefined;
        this.shown = undefined;
        this.playingAudio = undefined;
        this.chosen = false;
        this.listed = false;
        this.refused = false;
        this.warned.clear();
        this.delay = 0;
    }
    /** The TV reports a stream's tracks once, early: listen as soon as it has an ID. */
    private begin() {
        this.reset();
        if (!hasLunaBus()) return;
        const deadline = Date.now() + MEDIA_ID_TIMEOUT_MS;
        this.poll = setInterval(() => {
            const id = String(this.video.mediaId ?? '').trim();
            if (id && !id.startsWith('<') && id !== this.lastMediaId) {
                clearInterval(this.poll);
                this.mediaId = id;
                this.listen(id);
            } else if (Date.now() > deadline) {
                clearInterval(this.poll);
                tvLog().warn(
                    'player',
                    'The TV reported no media ID; its tracks are unavailable'
                );
            }
        }, MEDIA_ID_POLL_MS);
    }
    private listen(mediaId: string) {
        this.unsubscribe = lunaSubscribe(
            `${MEDIA}subscribe`,
            { mediaId, subscribe: true },
            (reply) => {
                if (mediaId !== this.mediaId) return;
                if (!reply || reply.returnValue === false)
                    tvLog().warn(
                        'player',
                        `Track list refused: ${text(reply?.errorText) || 'no readable reply'}`
                    );
                const tracks = sourceTracks(reply);
                if (!tracks) return;
                tvLog().info(
                    'player',
                    `Tracks: ${tracks.audio.length} audio, ${tracks.subtitles.length} subtitle`
                );
                this.listed = true;
                this.audio = tracks.audio;
                // Choosing between captions of one HLS manifest freezes the
                // picture on some webOS versions; on and off are safe.
                this.subtitles = this.hls
                    ? tracks.subtitles.slice(0, 1)
                    : tracks.subtitles;
                this.choosePreferred();
                this.changed();
            }
        );
    }
    private get hls() {
        return !!this.video.querySelector('source');
    }
    private choosePreferred() {
        if (this.chosen) return;
        const { on, language } = this.prefs;
        const match = this.subtitles.find(
            (track) => track.language === language
        );
        this.subtitle = on ? (match ?? this.subtitles[0])?.index : undefined;
        if (!this.video.paused) this.applySoon();
    }
    private applySoon() {
        clearTimeout(this.settle);
        this.settle = setTimeout(() => {
            // Its `seeked` event applies the choice.
            if (!this.video.seeking) this.apply();
        }, SETTLE_MS);
    }
    private apply() {
        clearTimeout(this.settle);
        const index = this.subtitle;
        this.call(
            'setSubtitleEnable',
            { enable: index !== undefined },
            (accepted) => {
                if (index !== undefined) {
                    if (accepted) this.shown = this.shown ?? index;
                    return true;
                }
                if (accepted) this.shown = undefined;
                // Turning off what never was on changes nothing on screen.
                else if (this.shown === undefined || this.subtitle !== index)
                    return false;
                else this.subtitle = this.shown;
                return true;
            }
        );
        if (index === undefined) return;
        this.applyStyle();
        // A track chosen in the same moment subtitles turn on is ignored.
        this.settle = setTimeout(() => {
            if (!this.hls)
                this.call(
                    'selectTrack',
                    { type: 'text', index },
                    (accepted) => {
                        if (accepted) this.shown = index;
                        // A newer choice is still waiting for its own answer.
                        else if (this.subtitle !== index) return false;
                        // Back to the language that is still on screen.
                        else if (this.shown !== undefined)
                            this.subtitle = this.shown;
                        return true;
                    }
                );
            if (this.delay) this.call('setSubtitleSync', { sync: this.delay });
        }, SETTLE_MS);
    }
    private applyStyle() {
        const { size, color, background, position } = this.prefs.style;
        const dark = subtitleChoices.background.find(
            (item) => item.id === background
        );
        this.call('setSubtitleFontSize', { fontSize: size });
        this.call('setSubtitleCharacterColor', { charColor: color });
        this.call('setSubtitleCharacterOpacity', { charOpacity: 255 });
        this.call('setSubtitleBackgroundColor', { bgColor: 'black' });
        this.call('setSubtitleBackgroundOpacity', {
            bgOpacity: dark?.opacity ?? 0,
        });
        this.call('setSubtitlePosition', { position });
    }
    private call(
        method: string,
        params: Record<string, unknown>,
        /** Runs on the TV's answer; false when a refusal is not worth showing. */
        answered: (accepted: boolean) => boolean = () => true
    ) {
        const { mediaId } = this;
        if (!mediaId) return;
        const warn = (reason: string) => {
            // Every pause and seek applies the choice again: say it once.
            if (this.warned.has(method)) return;
            this.warned.add(method);
            tvLog().warn('player', `${method} failed: ${reason}`);
        };
        const timer = setTimeout(() => {
            warn('no reply');
            close();
        }, REPLY_TIMEOUT_MS);
        const close = lunaSubscribe(
            `${MEDIA}${method}`,
            { mediaId, ...params },
            (reply) => {
                clearTimeout(timer);
                // Deferred: an immediate failure answers before `close` exists.
                setTimeout(() => close(), 0);
                if (mediaId !== this.mediaId) return;
                const accepted = reply?.returnValue === true;
                if (!accepted)
                    warn(text(reply?.errorText) || 'no readable reply');
                if (!answered(accepted) || accepted) return;
                this.refused = true;
                this.changed();
            }
        );
    }
}
