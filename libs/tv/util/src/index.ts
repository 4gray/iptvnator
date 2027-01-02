import { normalizeCatalogSort } from './catalog-sort';
import type { UserData } from './models';
import { tvStorageKey } from './storage-namespace';
import { normalizeTvTheme } from './themes';

export type * from './models';
export { tvStorageKey };
export { artwork, httpUrl, identity } from './source-utils';

// This module also reaches the Node-only backend via TV setup. Model only the
// guarded browser property it reads, without depending on DOM ambient types.
declare const window:
    | {
          localStorage: { getItem(key: string): string | null };
      }
    | undefined;
/** Page size is selected once per provider so appends keep the same boundary. */
const TV_CATALOG_PAGE_SIZE_KILL_SWITCH = tvStorageKey(
    'iptvnator.tv.useSixtyTitlePages'
);
export function tvCatalogPageSize(): number {
    try {
        if (
            typeof window !== 'undefined' &&
            window.localStorage.getItem(TV_CATALOG_PAGE_SIZE_KILL_SWITCH) ===
                '1'
        )
            return 60;
    } catch {
        // Storage might be unavailable on packaged TVs.
    }
    return 40;
}

export const initialData = (): UserData => ({
    sources: [],
    activeId: '',
    backend: '',
    backendToken: '',
    favorites: [],
    favoriteScope: 'all',
    favoritesMode: 'local',
    favoritesConsent: '',
    favoritesDeviceId: '',
    sharedFavorites: {},
    sharedFavoriteContexts: {},
    history: [],
    positions: {},
    catalogSort: { movie: 'recent', series: 'recent' },
    layout: 'cinema',
    theme: 'graphite',
    epg: true,
    tmdb: { enabled: false, apiKey: '', language: 'en' },
    seriesAutoplay: true,
    playerUpNextCard: true,
});

export function rows(value: unknown): Record<string, unknown>[] {
    return Array.isArray(value)
        ? value.filter((v) => v && typeof v === 'object')
        : [];
}
export const text = (value: unknown) => (value == null ? '' : String(value));
/** Owns a single lane. Superseded requests cannot publish even if transport ignores abort. */
export class LatestRequest {
    private current?: AbortController;
    /** Read-only identity of the current request, cleared on cancellation. */
    get signal() {
        return this.current?.signal;
    }
    start() {
        this.current?.abort();
        return (this.current = new AbortController());
    }
    owns(controller: AbortController) {
        return this.current === controller && !controller.signal.aborted;
    }
    cancel() {
        this.current?.abort();
        this.current = undefined;
    }
}

export { recordProgress } from './record-progress';
export function hydrateUserData(saved: Partial<UserData>): UserData {
    const data = { ...initialData(), ...saved };
    data.favoriteScope = saved.favoriteScope === 'current' ? 'current' : 'all';
    data.favoritesConsent =
        typeof saved.favoritesConsent === 'string'
            ? saved.favoritesConsent
            : '';
    data.favoritesMode =
        saved.favoritesMode === 'shared' && data.favoritesConsent
            ? 'shared'
            : 'local';
    if (data.favoritesMode !== 'shared') data.favoritesConsent = '';
    if (typeof saved.favoritesDeviceId !== 'string')
        data.favoritesDeviceId = '';
    if (!saved.sharedFavorites || typeof saved.sharedFavorites !== 'object')
        data.sharedFavorites = {};
    if (
        !saved.sharedFavoriteContexts ||
        typeof saved.sharedFavoriteContexts !== 'object'
    )
        data.sharedFavoriteContexts = {};
    data.catalogSort = {
        movie: normalizeCatalogSort(saved.catalogSort?.movie),
        series: normalizeCatalogSort(saved.catalogSort?.series),
    };
    data.tmdb = { ...initialData().tmdb, ...saved.tmdb };
    data.theme = normalizeTvTheme(saved.theme);
    data.seriesAutoplay = saved.seriesAutoplay !== false;
    data.playerUpNextCard = saved.playerUpNextCard !== false;
    if (!saved.positions) {
        data.positions = {};
        data.history.forEach((progress) => {
            data.positions[progress.item.id] = progress;
        });
    }
    return data;
}
export function removeSourceData(data: UserData, sourceId: string): UserData {
    const positions = { ...data.positions };
    Object.keys(positions).forEach((key) => {
        if (positions[key].item.sourceId === sourceId) delete positions[key];
    });
    return {
        ...data,
        positions,
        sources: data.sources.filter((s) => s.id !== sourceId),
        activeId: data.activeId === sourceId ? '' : data.activeId,
        favorites: data.favorites.filter((m) => m.sourceId !== sourceId),
        history: data.history.filter((h) => h.item.sourceId !== sourceId),
    };
}
export { parseSourceDraft, type SourceDraft } from './source-draft';
export * from './settings-draft';
export * from './themes';

export * from './catalog-sort';
export * from './catalog-query';
export * from './catalog-sync';
export { scrubLogText } from './log-text';
export { continueWatching } from './continue-watching';
export * from './series-context';
export * from './programme-guide';

export * from './grid-guide';
export * from './detail-metadata';
export * from './watch-state';
export * from './series-continuity';
export * from './up-next';
export * from './recent-channels';
export * from './confirmed-live-channels';
export * from './platform';
export * from './backend-unavailable';
export { loadHomeCatalogues } from './home-catalogue-requests';

export { createDiagnosticsTimeFormatter } from './diagnostics-time';
export * from './seek-scrub';
export * from './track-language';

export type {
    ProfileSyncGrant,
    ProfileSyncPreferences,
    ResumePrefetchGrant,
} from './profile-sync';
