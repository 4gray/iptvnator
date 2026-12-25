import {
    type FactoryProvider,
    Injectable,
    InjectionToken,
    type Signal,
    computed,
} from '@angular/core';
import { activePersonalScope } from '@iptvnator/services/profiles';
import {
    type PlayerContentInfo,
    type ResolvedPortalPlayback,
    normalizeTrackLanguage,
} from '@iptvnator/shared/interfaces';
import type { PlayerTrack } from './player-controls.model';

/**
 * The series whose episode the surrounding player shows, or null for
 * anything else. See `providePlayerSeriesKey`.
 */
export const PLAYER_SERIES_KEY = new InjectionToken<Signal<string | null>>(
    'PLAYER_SERIES_KEY'
);

/** A picked track, described so that it can be found in another episode. */
export interface SeriesTrackPick {
    /** Normalized language; null when the track names none. */
    language: string | null;
    /** The title the stream gives the track; '' when it gives none. */
    title: string;
    /** Place among the tracks in the same language. */
    index: number;
    /** How many tracks the whole list had. */
    total: number;
}

export interface SeriesTrackChoice {
    audio?: SeriesTrackPick;
    /** `off`: the viewer turned subtitles off in this series. */
    subtitle?: SeriesTrackPick | 'off';
}

function playerSeriesKey(
    info: PlayerContentInfo | null | undefined
): string | null {
    return info?.contentType === 'episode' && info.seriesXtreamId
        ? JSON.stringify([
              activePersonalScope(),
              info.playlistId,
              info.seriesXtreamId,
          ])
        : null;
}

/**
 * `PLAYER_SERIES_KEY` for the player that plays `host().playback()`. `host`
 * runs inside the factory, so it may inject the providing component. Every
 * player with a playback of its own provides it: a multiview companion sits
 * inside the main player's view and would inherit that one's series.
 */
export function providePlayerSeriesKey(
    host: () => () => ResolvedPortalPlayback | null
): FactoryProvider {
    return {
        provide: PLAYER_SERIES_KEY,
        useFactory: () => {
            const playback = host();
            return computed(() => playerSeriesKey(playback()?.contentInfo));
        },
    };
}

export function describeSeriesTrack(
    tracks: readonly PlayerTrack[],
    trackId: number
): SeriesTrackPick | null {
    const picked = tracks.find((track) => track.id === trackId);
    if (!picked) {
        return null;
    }
    const language = normalizeTrackLanguage(picked.language);
    return {
        language,
        title: picked.title ?? '',
        index: inLanguage(tracks, language).indexOf(picked),
        total: tracks.length,
    };
}

/**
 * The track of this list that corresponds to an earlier pick: the only one
 * with the same language and title, else the one in the same place within
 * the language, else the first in the language. Without a language the place
 * says something only while the list has the same length. Null when nothing
 * corresponds.
 */
export function findSeriesTrack(
    tracks: readonly PlayerTrack[],
    pick: SeriesTrackPick
): PlayerTrack | null {
    const candidates = inLanguage(tracks, pick.language);
    const titled = pick.title
        ? candidates.filter((track) => track.title === pick.title)
        : [];
    if (titled.length === 1) {
        return titled[0];
    }
    if (pick.language === null && tracks.length !== pick.total) {
        return null;
    }
    const samePlace = candidates[pick.index];
    return samePlace ?? (pick.language ? candidates[0] : null) ?? null;
}

function inLanguage(
    tracks: readonly PlayerTrack[],
    language: string | null
): PlayerTrack[] {
    return tracks.filter(
        (track) => normalizeTrackLanguage(track.language) === language
    );
}

export const SERIES_TRACKS_STORAGE_KEY = 'playerSeriesTracks';
/** The series picked in longest ago make room for new ones. */
export const SERIES_TRACKS_LIMIT = 300;

/**
 * The tracks picked in each series, on this device. Only a pick made in the
 * player writes here. The list is ordered by the last pick. Storage is read
 * each time: another browser tab may have written to it.
 */
@Injectable({ providedIn: 'root' })
export class SeriesTrackChoiceStore {
    /** Holds the entries only while storage refuses to be written. */
    private unsaved: Map<string, SeriesTrackChoice> | null = null;

    get(key: string): SeriesTrackChoice {
        return this.load().get(key) ?? {};
    }

    save(key: string, choice: SeriesTrackChoice): void {
        const entries = this.load();
        const merged = { ...entries.get(key), ...choice };
        entries.delete(key);
        entries.set(key, merged);
        for (const oldest of entries.keys()) {
            if (entries.size <= SERIES_TRACKS_LIMIT) break;
            entries.delete(oldest);
        }
        try {
            globalThis.localStorage.setItem(
                SERIES_TRACKS_STORAGE_KEY,
                JSON.stringify([...entries])
            );
            this.unsaved = null;
        } catch {
            // Storage unavailable: the choice lasts for this app session.
            this.unsaved = entries;
        }
    }

    private load(): Map<string, SeriesTrackChoice> {
        return this.unsaved ?? readEntries();
    }
}

function readEntries(): Map<string, SeriesTrackChoice> {
    try {
        const raw: unknown = JSON.parse(
            globalThis.localStorage?.getItem(SERIES_TRACKS_STORAGE_KEY) ?? '[]'
        );
        return new Map(
            (Array.isArray(raw) ? raw : [])
                .filter(
                    (entry): entry is [string, Record<string, unknown>] =>
                        Array.isArray(entry) &&
                        typeof entry[0] === 'string' &&
                        typeof entry[1] === 'object' &&
                        entry[1] !== null
                )
                .map(([key, value]) => [key, readChoice(value)])
        );
    } catch {
        return new Map();
    }
}

function readChoice(value: Record<string, unknown>): SeriesTrackChoice {
    const { audio, subtitle } = value;
    return {
        ...(isPick(audio) ? { audio } : {}),
        ...(subtitle === 'off' || isPick(subtitle) ? { subtitle } : {}),
    };
}

function isPick(value: unknown): value is SeriesTrackPick {
    const pick = value as Partial<SeriesTrackPick> | null | undefined;
    return (
        typeof pick === 'object' &&
        pick !== null &&
        (pick.language === null || typeof pick.language === 'string') &&
        typeof pick.title === 'string' &&
        Number.isInteger(pick.index) &&
        Number.isInteger(pick.total)
    );
}
