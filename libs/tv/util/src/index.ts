import type {
    FavoriteAddress,
    FavoriteLocalRecord,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    CatalogSort,
    CatalogSortPreferences,
    normalizeCatalogSort,
} from './catalog-sort';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { CatalogSync } from './catalog-sync';
import { normalizeTvTheme, type TvTheme } from './themes';
export type Kind = 'live' | 'movie' | 'series' | 'episode';
export type Provider = 'xtream' | 'stalker' | 'm3u';
export interface Source {
    id: string;
    name: string;
    provider: Provider;
    url: string;
    username?: string;
    password?: string;
    macAddress?: string;
    serialNumber?: string;
    deviceId1?: string;
    deviceId2?: string;
    signature1?: string;
    signature2?: string;
    endpoint?: string;
    full?: boolean;
    token?: string;
    userAgent?: string;
    referrer?: string;
    origin?: string;
    m3uItems?: Record<string, unknown>[];
    libraryId?: string;
    searchBrowsing?: 'server' | 'tv';
}
export interface Media {
    id: string;
    sourceId: string;
    providerId: string;
    kind: Kind;
    title: string;
    addedAt?: number;
    poster?: string;
    /** Episode landscape still, independent of its series cover. */
    episodeStill?: string;
    backdrop?: string;
    description?: string;
    category?: string;
    categoryName?: string;
    year?: string;
    season?: number;
    episode?: number;
    parentId?: string;
    /** Parent editorial context is independent of episode identity and playback. */
    seriesTitle?: string;
    seriesYear?: string;
    /** Exact parent for Home details; excludes cached episode lists. */
    parentSeries?: Media;
    metadata?: {
        tmdbId: number;
        cast: {
            name: string;
            character?: string;
            profileUrl: string | null;
            tmdbPersonId?: number;
        }[];
        authors: {
            name: string;
            profileUrl: string | null;
            tmdbPersonId?: number;
        }[];
        authorRole: 'Creators' | 'Directors';
        year?: string;
        genres?: string[];
        countries?: string[];
        durationMinutes?: number;
        rating?: number;
    };
    raw: Record<string, unknown>;
}
export interface Category {
    id: string;
    name: string;
}
// This module also reaches the Node-only backend via TV setup. Model only the
// guarded browser property it reads, without depending on DOM ambient types.
declare const window:
    | {
          localStorage: { getItem(key: string): string | null };
      }
    | undefined;
/** Page size is selected once per provider so appends keep the same boundary. */
const TV_CATALOG_PAGE_SIZE_KILL_SWITCH = 'iptvnator.tv.useSixtyTitlePages';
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
export interface Catalog {
    items: Media[];
    total: number;
    page: number;
    pageSize?: number;
    categories: Category[];
}
export interface Program {
    title: string;
    description?: string;
    start: number;
    end: number;
}
export type LivePlaybackVariant = { format: 'm3u8' | 'ts'; url: string };
export interface Playback {
    url: string;
    /** Only alternatives explicitly advertised by the exact provider account. */
    liveVariants?: LivePlaybackVariant[];
    /** Same media identity, with exact provider metadata recovered during resolution. */
    media?: Media;
    requiresHeaders?: boolean;
}
/** A verified, immutable section projection for one catalogue request.
 * Undefined preserves legacy behavior; a projection that selects none is not undefined.
 * Its etag is the combined household/profile preference revision.
 */
export interface CategoryProjection {
    etag: string;
    fence: string;
    scope: PersonalScope;
    restricted: boolean;
    onConflict?: () => void;
    allows: (id: string) => boolean;
}
export type CategoryProjections = Partial<Record<Kind, CategoryProjection>>;
export interface ProviderClient {
    readonly serverBrowsing?: true;
    readonly capabilities: {
        live: boolean;
        movies: boolean;
        series: boolean;
        /** Stalker may also expose series inside its VOD catalog. */
        vodSeries?: boolean;
        epg: boolean;
    };
    connect(signal: AbortSignal): Promise<Source>;
    /** Changes when a refreshed whole list replaced the one a shown grid came from. */
    revision?(kind: Kind): number;
    /** Download state of the whole list behind a kind; absent for paged providers. */
    sync?(kind: Kind): CatalogSync | undefined;
    /** Downloads that list now and shows it; true when the next first page has it. */
    update?(kind: Kind): Promise<boolean>;
    /** Lets the next request for that list download it again after a size refusal. */
    forgetRefusal?(kind: Kind): void;
    /** Calls `listener` whenever any list's {@link CatalogSync} changes. */
    watch?(listener: () => void): () => void;
    catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort?: CatalogSort,
        selection?: CategoryProjection
    ): Promise<Catalog>;
    /** Exact provider categories for a settings editor, independent of browse selection. */
    catalogCategories?(kind: Kind, signal: AbortSignal): Promise<Category[]>;
    details(item: Media, signal: AbortSignal): Promise<Media>;
    episodes(item: Media, signal: AbortSignal): Promise<Media[]>;
    epg(item: Media, signal: AbortSignal): Promise<Program[]>;
    resolve(item: Media, signal: AbortSignal): Promise<Playback>;
    dispose(): void;
}
export interface Progress {
    item: Media;
    seconds: number;
    duration: number;
    updated: number;
    /** Additive explicit intent; raw positions remain available. */
    watched?: boolean;
    reset?: boolean;
    revision?: number;
    /** Legacy manual status fence from before playback revisions. */
    watchedUpdated?: number;
    /** Local viewing decisions and confirmed checkpoints retain their intent clock. */
    activityLocalModifiedAt?: number;
    /** In-memory remote overlay only, never persisted as local playback. */
    activityRemote?: boolean;
}
/** Renewable private TV Access credential, bound to exactly one HTTPS instance. */
export interface TvAccessSession {
    origin: string;
    instanceId: string;
    deviceKey: string;
    provider: string;
    clientId: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
}
export interface LibrarySettings {
    url: string;
    token: string;
    instanceId: string;
    lastSync: number;
    /** Original local sources survive linking, server deletion and disconnect. */
    originals: Record<string, Source>;
    access?: TvAccessSession;
}
/** Read-only server activity consent is bound to the exact library and personal scope. */
export interface ActivityReadConsent {
    url: string;
    instanceId: string;
    scope: string;
    generation: string;
    /** Absent identifies the prior read-only consent; writes are independently explicit. */
    mode?: 'write';
    contexts?: {
        localId: string;
        sourceId: string;
        sourceIncarnation: string;
    }[];
}
/** Independent consent for reading server recently viewed history. */
export type HistoryReadConsent = Pick<
    ActivityReadConsent,
    'url' | 'instanceId' | 'scope' | 'generation' | 'mode' | 'contexts'
>;
/** Shared favorite projection plus outbox, keyed by favoriteAddressKey. */
export interface SharedFavoriteEntry {
    address: FavoriteAddress;
    record: FavoriteLocalRecord;
    /** Resolved TV item for display/playback; absent until resolvable. */
    media?: Media;
    /** Import never overwrites a concurrent explicit server choice. */
    importOnly?: boolean;
}
export interface UserData {
    library?: LibrarySettings;
    sources: Source[];
    activeId: string;
    backend: string;
    backendToken: string;
    favorites: Media[];
    favoriteScope: 'all' | 'current';
    /** Local favorites stay untouched in every mode; switching never merges or deletes them. */
    favoritesMode: 'local' | 'shared';
    /** Consent generation of the current shared opt-in; empty while local-only. */
    favoritesConsent: string;
    /** Stable device identity attached to shared favorite operations. */
    favoritesDeviceId: string;
    sharedFavorites: Record<string, SharedFavoriteEntry>;
    /** Verified source contexts keyed by server playlist id. */
    sharedFavoriteContexts: Record<string, FavoriteSourceContext>;
    activityReadConsent?: ActivityReadConsent;
    historyReadConsent?: HistoryReadConsent;
    historyDeviceId?: string;
    activityDeviceId?: string;
    history: Progress[];
    positions: Record<string, Progress>;
    catalogSort: CatalogSortPreferences;
    layout: 'cinema' | 'shelf';
    /** Colour theme of this TV; not part of phone settings. */
    theme: TvTheme;
    epg: boolean;
    tmdb: { enabled: boolean; apiKey: string; language: string };
    /** Play the next episode when one ends; same name and default as desktop. */
    seriesAutoplay: boolean;
    /** Show the "Up next" card near an episode's end; same as desktop. */
    playerUpNextCard: boolean;
}
/** Personal viewing state only; connection, credentials, source and device settings are shared. */
export type ProfilePersonalState = Pick<
    UserData,
    | 'favorites'
    | 'favoriteScope'
    | 'favoritesMode'
    | 'favoritesConsent'
    | 'sharedFavorites'
    | 'sharedFavoriteContexts'
    | 'activityReadConsent'
    | 'historyReadConsent'
    | 'history'
    | 'positions'
>;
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
export const identity = (source: Source, kind: Kind, id: unknown) =>
    JSON.stringify([source.id, source.provider, kind, String(id)]);
export function httpUrl(value: string): string {
    const url = new URL(value.trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
        throw new Error(
            'Enter an HTTP or HTTPS URL without embedded login credentials.'
        );
    return url.href;
}
export function artwork(value: unknown): string | undefined {
    try {
        return typeof value === 'string' ? httpUrl(value) : undefined;
    } catch {
        return undefined;
    }
}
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

/** Recent history is bounded; unfinished playback positions are retained independently. */
export function recordProgress(data: UserData, progress: Progress): UserData {
    const previous =
        data.positions[progress.item.id] ??
        data.history.find((p) => p.item.id === progress.item.id);
    const previousRevision = previous?.revision ?? 0;
    const revision = progress.revision ?? 0;
    if (
        previous &&
        (previousRevision > revision ||
            (previousRevision === revision &&
                (previous.updated > progress.updated ||
                    (previousRevision === 0 &&
                        previous.watchedUpdated !== undefined &&
                        previous.watchedUpdated >= progress.updated))))
    )
        return data;
    return {
        ...data,
        history: [
            progress,
            ...data.history.filter((h) => h.item.id !== progress.item.id),
        ].slice(0, 200),
        positions: { ...data.positions, [progress.item.id]: progress },
    };
}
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
