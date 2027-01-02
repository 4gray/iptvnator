import type {
    ProfileSyncGrant,
    ProfileSyncPreferences,
    ResumePrefetchGrant,
} from './profile-sync';
import type {
    FavoriteAddress,
    FavoriteLocalRecord,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { CatalogSort, CatalogSortPreferences } from './catalog-sort';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { CatalogSync } from './catalog-sync';
import type { TvTheme } from './themes';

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
    /** Display-only remote activity reference; resolve before any media action. */
    activityPreviewKey?: string;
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
    /** Explicitly advertised formats, including HLS with no alternate. */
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
        selection?: CategoryProjection,
        /** Recover an exact saved episode parent independently of browsing filters. */
        savedSeriesId?: string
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
    /** Server-client pairing choice, retained only for the same verified device. */
    profileSync?: ProfileSyncGrant;
    resumePrefetch?: ResumePrefetchGrant;
    /** Explicit device opt-out; never lost during same-owner refresh. */
    resumePrefetchDisabled?: true;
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
    /** Personal overrides belong to this profile partition, not the device. */
    profileSyncPreferences?: ProfileSyncPreferences;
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
    | 'profileSyncPreferences'
    | 'activityReadConsent'
    | 'historyReadConsent'
    | 'history'
    | 'positions'
>;
