import type {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    ONLINE_SUBTITLE_LANGUAGES,
    PlayerOnlineSubtitle,
    PlayerOnlineSubtitlesSource,
    parseSubtitleQuery,
    subtitleLanguageForAppLanguage,
} from '../player-controls/player-online-subtitles.model';

const LANGUAGE_STORAGE_KEY = 'iptvnator.onlineSubtitles.language';

export interface EmbeddedMpvOnlineSubtitlesContext {
    readonly playback: () => ResolvedPortalPlayback | null;
    readonly session: () => EmbeddedMpvSession | null;
    readonly appLanguage: () => string | null | undefined;
    readonly addSubtitleFile: (filePath: string) => Promise<boolean>;
}

/**
 * OpenSubtitles search for Embedded MPV: the main process searches and
 * downloads, mpv loads the file through the same `sub-add` path the
 * "Load subtitle file…" action uses.
 */
export class EmbeddedMpvOnlineSubtitles implements PlayerOnlineSubtitlesSource {
    constructor(private readonly ctx: EmbeddedMpvOnlineSubtitlesContext) {}

    /** Null when the preload bridge predates the feature. */
    static create(
        ctx: EmbeddedMpvOnlineSubtitlesContext
    ): EmbeddedMpvOnlineSubtitles | undefined {
        const bridge = window.electron;
        return bridge?.searchOnlineSubtitles && bridge.downloadOnlineSubtitle
            ? new EmbeddedMpvOnlineSubtitles(ctx)
            : undefined;
    }

    defaultQuery(): string {
        return parseSubtitleQuery(this.ctx.playback()?.title ?? '').query;
    }

    defaultLanguage(): string {
        const stored = readStoredLanguage();
        return stored ?? subtitleLanguageForAppLanguage(this.ctx.appLanguage());
    }

    async search(
        query: string,
        language: string
    ): Promise<PlayerOnlineSubtitle[]> {
        const search = window.electron?.searchOnlineSubtitles;
        if (!search) {
            return [];
        }
        storeLanguage(language);
        const title = this.ctx.playback()?.title ?? '';
        const fps = this.ctx.session()?.stats?.fps;
        return search({
            query,
            language,
            year: parseSubtitleQuery(title).year,
            fps: typeof fps === 'number' ? Math.round(fps * 1000) / 1000 : null,
        });
    }

    async load(subtitle: PlayerOnlineSubtitle): Promise<boolean> {
        const download = window.electron?.downloadOnlineSubtitle;
        if (!download) {
            return false;
        }
        const target = this.playingKey();
        const { filePath } = await download({ id: subtitle.id });
        // The download can outlast the video it was chosen for: never add a
        // subtitle to whatever started playing meanwhile.
        if (!target || this.playingKey() !== target) {
            return false;
        }
        return this.ctx.addSubtitleFile(filePath);
    }

    private playingKey(): string | null {
        const session = this.ctx.session();
        const playback = this.ctx.playback();
        return session && playback
            ? `${session.id}\n${playback.streamUrl}`
            : null;
    }
}

function readStoredLanguage(): string | null {
    try {
        const value = localStorage.getItem(LANGUAGE_STORAGE_KEY);
        return ONLINE_SUBTITLE_LANGUAGES.some((l) => l.code === value)
            ? value
            : null;
    } catch {
        return null;
    }
}

function storeLanguage(language: string): void {
    try {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    } catch {
        // Storage can be unavailable; the app language stays the default.
    }
}
