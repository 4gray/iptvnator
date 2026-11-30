import type {
    FavoriteAddress,
    FavoriteLocalRecord,
    FavoritePending,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { isStalkerRadioItem } from '@iptvnator/shared/interfaces';
import { preserveViewingIdentity } from './series-context';
import {
    CatalogSort,
    CatalogSortPreferences,
    normalizeCatalogSort,
} from './catalog-sort';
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
    viewingBaseId?: string;
    ambiguousEpisodeCoordinates?: boolean;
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
export interface Playback {
    url: string;
    item?: Media;
    requiresHeaders?: boolean;
}
export interface ProviderClient {
    readonly capabilities: {
        live: boolean;
        movies: boolean;
        series: boolean;
        /** Stalker may also expose series inside its VOD catalog. */
        vodSeries?: boolean;
        epg: boolean;
    };
    connect(signal: AbortSignal): Promise<Source>;
    catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort?: CatalogSort
    ): Promise<Catalog>;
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
}
export interface LibrarySettings {
    url: string;
    token: string;
    instanceId: string;
    lastSync: number;
    favoritesAccessRefused?: boolean;
    /** Original local sources survive linking, server deletion and disconnect. */
    originals: Record<string, Source>;
}
/** Shared favorite projection plus outbox, keyed by favoriteAddressKey. */
export interface SharedFavoriteEntry {
    address: FavoriteAddress;
    record: Omit<FavoriteLocalRecord, 'pending'> & {
        pending: (FavoritePending & { media?: Media })[];
    };
    /** Resolved TV item for display/playback; absent until resolvable. */
    media?: Media;
    /** A successful playlist read found no row for the favorite URL hash. */
    m3uMissing?: boolean;
    /** Exact URL-hash match in the archive, used only to hide a missing shared card. */
    archiveMedia?: Media;
    /** The TV item selected for an optimistic edit, independently of the server snapshot. */
    editMedia?: Media | null;
    /** Import adds accept a conflict receipt without replacing server choices. */
    importOperations?: string[];
    /** Paused manual edits retained for local replay while a fresh choice is delivered. */
    localEdits?: SharedFavoriteEntry['record']['pending'];
}
export function favoriteSourceContext(data: UserData, sourceId: string) {
    return Object.prototype.hasOwnProperty.call(
        data.sharedFavoriteContexts,
        sourceId
    )
        ? data.sharedFavoriteContexts[sourceId]
        : undefined;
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
    history: Progress[];
    positions: Record<string, Progress>;
    catalogSort: CatalogSortPreferences;
    layout: 'cinema' | 'shelf';
    epg: boolean;
    tmdb: { enabled: boolean; apiKey: string; language: string };
    /** Play the next episode when one ends; same name and default as desktop. */
    seriesAutoplay: boolean;
    /** Show the "Up next" card near an episode's end; same as desktop. */
    playerUpNextCard: boolean;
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
    const item = preserveViewingIdentity(
        progress.item,
        previous?.item ??
            data.favorites.find((item) => item.id === progress.item.id),
        data.sources.find((source) => source.id === progress.item.sourceId)
            ?.provider
    );
    if (item !== progress.item) progress = { ...progress, item };
    return {
        ...data,
        history: [
            progress,
            ...data.history.filter((h) => h.item.id !== progress.item.id),
        ].slice(0, 200),
        positions: { ...data.positions, [progress.item.id]: progress },
    };
}

function migrateStalkerRadioIdentity(data: UserData): UserData {
    const sources = new Map(
        data.sources
            .filter((source) => source.provider === 'stalker')
            .map((source) => [source.id, source])
    );
    if (!sources.size) return data;
    const migrated = new Set<string>();
    const rekeyMedia = (item: Media): Media => {
        const source = sources.get(item.sourceId);
        if (
            !source ||
            item.kind !== 'live' ||
            !isStalkerRadioItem(item.raw) ||
            item.id !== identity(source, 'live', `live:${item.providerId}`)
        )
            return item;
        const id = identity(source, 'live', `radio:${item.providerId}`);
        migrated.add(id);
        return { ...item, id };
    };
    const rekey = (progress: Progress): Progress => {
        const item = rekeyMedia(progress.item);
        return item === progress.item ? progress : { ...progress, item };
    };
    const positions = { ...data.positions };
    for (const [key, progress] of Object.entries(data.positions)) {
        const upgraded = rekey(progress);
        if (upgraded === progress) continue;
        delete positions[key];
        const current = positions[upgraded.item.id];
        if (!current || current.updated < upgraded.updated)
            positions[upgraded.item.id] = upgraded;
    }
    const history = data.history.map(rekey);
    const favorites = data.favorites.map(rekeyMedia);
    if (!migrated.size) return data;
    const unique = () => {
        const seen = new Set<string>();
        return (item: Media) => {
            if (!migrated.has(item.id)) return true;
            if (seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        };
    };
    const uniqueHistory = unique();
    return {
        ...data,
        positions,
        history: history.filter(({ item }) => uniqueHistory(item)),
        favorites: favorites.filter(unique()),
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
    data.seriesAutoplay = saved.seriesAutoplay !== false;
    data.playerUpNextCard = saved.playerUpNextCard !== false;
    if (!saved.positions) {
        data.positions = {};
        data.history.forEach((progress) => {
            data.positions[progress.item.id] = progress;
        });
    }
    return migrateStalkerRadioIdentity(data);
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

export * from './catalog-sort';
export * from './catalog-query';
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

export * from './xtream-identity';
