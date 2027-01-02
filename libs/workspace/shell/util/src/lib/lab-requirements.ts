import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import { AUDIO_RELAY } from '@iptvnator/services/audio-relay';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import { SportsGuideService } from '@iptvnator/services/sports';
import {
    ExploreAiringsService,
    ExploreGraphService,
} from '@iptvnator/shared/tmdb-runtime';
import type {
    LabDefinition,
    LabRequirementDefinition,
} from '@iptvnator/shared/interfaces';

/**
 * `ok` works in full, `partial` works in a reduced form, `missing` is
 * something the user can set up, `unavailable` cannot work on this runtime
 * (the desktop app has it).
 */
export type LabRequirementStatus = 'ok' | 'partial' | 'missing' | 'unavailable';

export interface LabRequirementState {
    readonly definition: LabRequirementDefinition;
    readonly status: LabRequirementStatus;
}

/** Runs in an injection context; the reader it returns is reactive. */
type LabRequirementCheck = () => () => LabRequirementStatus;

/**
 * Live status checks, by the `check` id of a lab requirement. A new lab
 * reuses these or adds its own here.
 */
export const LAB_REQUIREMENT_CHECKS: Readonly<
    Record<string, LabRequirementCheck>
> = {
    /** TMDB metadata is on and has a key to call with. */
    tmdb: () => {
        const graph = inject(ExploreGraphService);
        return () => (graph.tmdbEnabled ? 'ok' : 'missing');
    },
    network: () => {
        const online = signal(
            typeof navigator === 'undefined' || navigator.onLine !== false
        );
        if (typeof window !== 'undefined') {
            const update = () => online.set(navigator.onLine !== false);
            window.addEventListener('online', update);
            window.addEventListener('offline', update);
            inject(DestroyRef).onDestroy(() => {
                window.removeEventListener('online', update);
                window.removeEventListener('offline', update);
            });
        }
        return () => (online() ? 'ok' : 'missing');
    },
    /**
     * Xtream catalogs are matched in full by the desktop catalog matcher;
     * Stalker titles (and Xtream ones in the PWA) only through history and
     * favorites. M3U playlists have no movie pages to match.
     */
    library: () => {
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        const matcher = inject(CatalogTitleMatchService);
        return () => {
            const all = playlists() ?? [];
            const xtream = all.some((playlist) => !!playlist.serverUrl);
            if (xtream && matcher.isAvailable) return 'ok';
            return xtream || all.some((playlist) => !!playlist.macAddress)
                ? 'partial'
                : 'missing';
        };
    },
    /** An XMLTV source is configured, on a runtime with a programme store. */
    epg: () => {
        const airings = inject(ExploreAiringsService);
        const settings = inject(SettingsStore);
        return () => {
            if (!airings.isAvailable) return 'unavailable';
            return (settings.epgUrl?.() ?? []).some((url) => !!url?.trim())
                ? 'ok'
                : 'missing';
        };
    },
    /** The desktop app: the guide is scanned in its read-only EPG worker. */
    'sports-runtime': () => {
        const sports = inject(SportsGuideService);
        return () => (sports.isAvailable ? 'ok' : 'unavailable');
    },
    /**
     * The guide is switched on and an XMLTV address is set, in the settings
     * or on a playlist. Sports reads guides imported by URL only; whether
     * the import covers the chosen day is shown on the Sports screen.
     */
    'sports-guide': () => {
        const sports = inject(SportsGuideService);
        const settings = inject(SettingsStore);
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        const isLink = (url: unknown) =>
            typeof url === 'string' && /^https?:\/\/\S/i.test(url.trim());
        return () => {
            if (!sports.isAvailable) return 'unavailable';
            if (!sports.epgEnabled()) return 'missing';
            const urls = (settings.epgUrl?.() ?? []).concat(
                ...(playlists() ?? []).map((playlist) => playlist.epgUrls ?? [])
            );
            return urls.some(isLink) ? 'ok' : 'missing';
        };
    },
    /**
     * A saved channel list to bind guide channels to. Stalker portals keep
     * no saved live catalog, so alone they only show what the guide lists.
     */
    'sports-channels': () => {
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        return () => {
            const all = playlists() ?? [];
            if (all.some((playlist) => !playlist.macAddress)) return 'ok';
            return all.length ? 'partial' : 'missing';
        };
    },
    /** The desktop app: recommendations are matched against saved catalogs. */
    'for-you-runtime': () => {
        const matcher = inject(CatalogTitleMatchService);
        return () => (matcher.isAvailable ? 'ok' : 'unavailable');
    },
    /** The desktop app: the Library index lives in its SQLite database. */
    'library-runtime': () => () =>
        typeof window !== 'undefined' &&
        typeof window.electron?.dbLibrary === 'function'
            ? 'ok'
            : 'unavailable',
    /**
     * A source whose catalog is saved: an Xtream one, or a Stalker one while
     * the lab that copies those is on. Whether its copy is finished shows on
     * the Library page.
     */
    'library-source': () => {
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        const settings = inject(SettingsStore);
        return () =>
            (playlists() ?? []).some((playlist) =>
                playlist.macAddress
                    ? settings.stalkerCatalogLab()
                    : !!playlist.serverUrl
            )
                ? 'ok'
                : 'missing';
    },
    /** The desktop app: the copy lives in its SQLite database. */
    'stalker-catalog-runtime': () => () =>
        typeof window !== 'undefined' &&
        typeof window.electron?.dbSaveStalkerCatalogPage === 'function'
            ? 'ok'
            : 'unavailable',
    /** The desktop app: copies are found in its SQLite catalog. */
    'live-backup-runtime': () => () =>
        typeof window !== 'undefined' &&
        typeof window.electron?.dbFindLiveChannelCopies === 'function'
            ? 'ok'
            : 'unavailable',
    /** A Stalker portal to copy; each source is then started by hand. */
    'stalker-source': () => {
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        return () =>
            (playlists() ?? []).some((playlist) => !!playlist.macAddress)
                ? 'ok'
                : 'missing';
    },
    /** The server this page talks to has FFmpeg and conversion switched on. */
    'server-audio': () => {
        const relay = inject(AUDIO_RELAY);
        if (!relay) return () => 'unavailable';
        const available = signal(false);
        relay
            .isAvailable()
            .then((value) => available.set(value))
            .catch(() => available.set(false));
        // The user can install FFmpeg on the server: missing, not unavailable.
        return () => (available() ? 'ok' : 'missing');
    },
    /** At least one movie or series was watched. */
    history: () => {
        const watched = signal(false);
        inject(UnifiedRecentDataService)
            .getRecentItems('all')
            .then((items) =>
                watched.set(items.some((item) => item.contentType !== 'live'))
            )
            .catch(() => undefined);
        return () => (watched() ? 'ok' : 'missing');
    },
};

/** A lab's requirements with their live status. Call in an injection context. */
export function injectLabRequirements(
    lab: LabDefinition
): Signal<LabRequirementState[]> {
    const readers = lab.requirements.map((definition) => ({
        definition,
        // An unregistered check reads as missing rather than as ready.
        read:
            LAB_REQUIREMENT_CHECKS[definition.check]?.() ??
            ((): LabRequirementStatus => 'missing'),
    }));
    return computed(() =>
        readers.map(({ definition, read }) => ({ definition, status: read() }))
    );
}

/** Requirements that could still be set up on this runtime. */
export function countMissingLabRequirements(
    states: readonly LabRequirementState[]
): number {
    return states.filter(
        ({ status }) => status === 'missing' || status === 'partial'
    ).length;
}
