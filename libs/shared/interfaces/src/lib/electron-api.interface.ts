import type { CategorySelectionSnapshot } from './category-selection/category-selection.contract';
import type {
    CloudflareSetupCommand,
    CloudflareSetupResult,
} from './cloudflare-setup.interface';
import type {
    M3uFavoriteMutation,
    M3uFavoriteState,
} from './m3u-favorite-mutation';
import type { M3uHistoryState } from './m3u-history-mutation';
import type { LibraryRequest } from './library-catalog.interface';
import type { M3uRecentlyViewedItem } from './playlist-recently-viewed.interface';
import type {
    HostedServerCommand,
    HostedServerStatus,
    HostedCloudflareCommand,
    HostedCloudflareStatus,
    HostedDeviceCommand,
    HostedDeviceResults,
} from './hosted-server.interface';
export type ElectronBridgeAppMenuAction =
    | 'settings'
    | 'check-for-updates'
    // Not a menu item: sent after a load while `proxy.json` cannot be read.
    | 'proxy-unreadable';
import type { AppUpdateChannel } from './app-update-channel.util';
import type { SourceProbeContext, SourceHealthResult } from './source-health';
import type { PortalRequestFailureEnvelope } from './portal-request-failure.util';
import type { XtreamConnectionFailure } from './xtream-connection-test';
import type { XtreamContentRead } from './xtream-content-text-read';
import type {
    XtreamCatalogStateCondition,
    XtreamCatalogStateResult,
    XtreamStartupRefreshCondition,
} from './xtream-content-selection';
import type {
    ElectronBridgeSportsGuideRequest,
    SportsGuideResponse,
} from './sports-guide.interface';
import type { ZoomLevelAction } from './zoom-level.util';
import type { CouchChannelRequest } from './couch-channel';
import type {
    CatchupDownloadMetadata,
    DownloadRecoveryResult,
    DownloadContentType,
} from './catchup-download.interface';
import {
    EmbeddedMpvBounds,
    EmbeddedMpvRecordingStartOptions,
    EmbeddedMpvSession,
    EmbeddedMpvSubtitleStyle,
    EmbeddedMpvSupport,
} from './embedded-mpv-session.interface';
import type { PlayerPictureAdjustments } from './picture-adjustments.util';
import { ContentMetadataPatch } from './content-metadata.interface';
import { DownloadMetadataSnapshot } from './download-metadata.interface';
import { EpgChannelMetadata } from './epg-channel-metadata.model';
import { EpgProgram } from './epg-program.model';
import {
    ExternalPlayerErrorCode,
    ExternalPlayerNavigationEvent,
    ExternalPlayerNavigationState,
    ExternalPlayerSession,
} from './external-player-session.interface';
import {
    CategorySearchPolicy,
    GlobalSearchPaginationOptions,
    GlobalSearchResult,
    GlobalSearchResultSource,
} from './global-search-result.interface';
import {
    M3uFavoriteChannel,
    M3uFavoritesDocument,
} from './m3u-favorite-channel.interface';
import {
    RecordingProgramSnapshot,
    RecordingSourceType,
    RecordingStatus,
} from './recording-metadata.interface';
import { PlaybackPositionData } from './playback-position.interface';
import { AutoUpdatePlaylistsResult } from './playlist-auto-update.interface';
import {
    XtreamBackupFavoriteItem,
    XtreamBackupHiddenCategory,
    XtreamBackupRecentlyViewedItem,
} from './playlist-backup.interface';
import {
    PlaylistRefreshCancelledResult,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
} from './playlist-refresh.interface';
import type { PlaylistRefreshTextResult } from './playlist-refresh-text';
import { Playlist } from './playlist.interface';
import {
    PlayerContentInfo,
    ResolvedPortalPlayback,
} from './portal-playback.interface';
import { PortalDebugEvent } from './portal-debug.interface';
import {
    CatalogTitleMatch,
    CatalogTitleMatchOptions,
} from './catalog-title-match.interface';
import {
    StreamProbeHeaders,
    VodSourceCandidateRow,
    VodSourcePin,
} from './vod-source.interface';
import type {
    LiveChannelCopiesRequest,
    LiveChannelCopy,
} from './live-channel-copy.interface';
import { Settings } from './settings.interface';
import type {
    StalkerCatalogGenreQuery,
    StalkerCatalogGenreText,
    StalkerCatalogPageResult,
    StalkerCatalogPageWrite,
    StalkerCatalogSearchPage,
    StalkerCatalogSearchQuery,
    StalkerCatalogType,
    StalkerCatalogTypeState,
} from './stalker-catalog.interface';
import {
    ProxyConfig,
    ProxyConfigState,
    ProxyTestResult,
} from './proxy-config.interface';
import {
    TmdbCacheEntry,
    TmdbCacheMediaType,
    TmdbCacheStats,
} from './tmdb.interface';
import type {
    CompactDatabaseResult,
    StorageUsage,
} from './storage-usage.interface';
import { XtreamCategory } from './xtream-category.interface';

type ElectronBridgePortalContentType = 'live' | 'movie' | 'series';

type ElectronBridgePlaybackContentType = 'vod' | 'episode';

type ElectronBridgePlaylistType =
    'm3u-file' | 'm3u-text' | 'm3u-url' | 'stalker' | 'xtream';

type ElectronBridgeEpgProgressStatus =
    'cancelled' | 'complete' | 'error' | 'loading' | 'queued';

export type ElectronBridgeEpgProgressPhase = 'parsing' | 'saving';

export const ELECTRON_BRIDGE_SECURITY_ERROR_CODES = {
    EpgPrivateNetworkBlocked: 'epg-private-network-blocked',
    InvalidTlsCertificate: 'invalid-tls-certificate',
} as const;

export type ElectronBridgeSecurityErrorCode =
    (typeof ELECTRON_BRIDGE_SECURITY_ERROR_CODES)[keyof typeof ELECTRON_BRIDGE_SECURITY_ERROR_CODES];

type ElectronBridgeDbOperationStatus =
    'cancelled' | 'completed' | 'error' | 'progress' | 'started';

type ElectronBridgeRemoteControlCommandType =
    | 'channel-select-number'
    | 'volume-down'
    | 'volume-toggle-mute'
    | 'volume-up';

type ElectronBridgeRemotePortal = 'm3u' | 'stalker' | 'unknown' | 'xtream';

export type ElectronBridgeDownloadStatus =
    'canceled' | 'completed' | 'downloading' | 'failed' | 'paused' | 'queued';

export const ELECTRON_BRIDGE_DOWNLOAD_START_REASONS = {
    AlreadyDownloaded: 'already-downloaded',
    AlreadyInProgress: 'already-in-progress',
} as const;

type ElectronBridgeDownloadStartReason =
    (typeof ELECTRON_BRIDGE_DOWNLOAD_START_REASONS)[keyof typeof ELECTRON_BRIDGE_DOWNLOAD_START_REASONS];

export const ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES = {
    StalkerEmbeddedVod: 'stalker-embedded-vod',
    StalkerLazyVod: 'stalker-lazy-vod',
    StalkerRegularSeries: 'stalker-regular-series',
} as const;

export type ElectronBridgeEpisodeIdentityScope =
    (typeof ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES)[keyof typeof ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES];

export type ElectronDownloadFileAvailability =
    'available' | 'missing' | 'not-applicable';

export const ELECTRON_BRIDGE_APP_UPDATE_STATUSES = {
    Unsupported: 'unsupported',
    Idle: 'idle',
    Checking: 'checking',
    Available: 'available',
    NotAvailable: 'not-available',
    Downloading: 'downloading',
    Downloaded: 'downloaded',
    Error: 'error',
} as const;

type ElectronBridgeAppUpdateStatusValue =
    (typeof ELECTRON_BRIDGE_APP_UPDATE_STATUSES)[keyof typeof ELECTRON_BRIDGE_APP_UPDATE_STATUSES];

type ElectronBridgeGlobalRecentlyAddedKind = 'all' | 'series' | 'vod';

export interface ElectronBridgeResult {
    success: boolean;
}

export interface ElectronBridgeErrorResult extends ElectronBridgeResult {
    error?: string;
}

export interface ElectronBridgeCountResult extends ElectronBridgeResult {
    count: number;
}

interface ElectronBridgeDialogFilter {
    name: string;
    extensions: string[];
}

export interface ElectronBridgeWindowState {
    isMaximized: boolean;
    isFullScreen: boolean;
}

/**
 * The window event behind a Back request: `app-command` (`browser-backward`,
 * Windows and Linux: mouse Back buttons and the keyboard Browser Back key)
 * or `swipe` (macOS trackpad swipe).
 */
export type ElectronBridgeBackGestureSource = 'app-command' | 'swipe';

/**
 * Portal credentials for an auth-gated stream, passed alongside the scoped
 * header override. The main process attaches them only to requests going to
 * the exact origin of the override's `scopeUrl`, keeps them in memory only,
 * and drops them when the scoped override is cleared or replaced.
 */
interface ElectronBridgeStreamCredentials {
    authorization?: string | null;
    cookie?: string | null;
}

/**
 * A playlist file the operating system asked the app to open — a command line
 * argument, a file association double-click, or macOS' `open-file` event. The
 * main process resolves the path to an absolute one before handing it over.
 */
export interface ElectronBridgePlaylistOpenRequest {
    fileName: string;
    filePath: string;
    /** Pass back to `acknowledgePlaylistOpenRequest` once received. */
    requestId: string;
}

export interface ElectronBridgeAppUpdateRelease {
    version: string;
    releaseDate?: string;
    releaseName?: string | null;
    releaseNotes?: string | null;
}

interface ElectronBridgeAppUpdateProgress {
    bytesPerSecond?: number;
    percent: number;
    total?: number;
    transferred?: number;
}

export interface ElectronBridgeAppUpdateStatus {
    status: ElectronBridgeAppUpdateStatusValue;
    currentVersion: string;
    latestVersion?: string;
    release?: ElectronBridgeAppUpdateRelease;
    progress?: ElectronBridgeAppUpdateProgress;
    error?: string;
    supportedSelfUpdate: boolean;
    /** Release page for the configured channel; opened for manual installs. */
    manualDownloadUrl: string;
    /** Channel the updater checks (`Settings.updateChannel`, mirrored). */
    channel: AppUpdateChannel;
    /**
     * Channel the current verdict — `latestVersion`, `release`, a download
     * in flight or finished — was produced on. Absent until the first
     * check. Differs from `channel` after a channel change saved while a
     * download was running or done: the download is kept, the new channel
     * has not been checked yet.
     */
    verdictChannel?: AppUpdateChannel;
    /** Channel the running build came from, read off its version string. */
    installedChannel: AppUpdateChannel;
}

export type ElectronBridgeAppUpdateReleaseNotesDirection = 'previous' | 'next';

export interface ElectronBridgeAppUpdateReleaseNotesRequest {
    version?: string;
    direction?: ElectronBridgeAppUpdateReleaseNotesDirection;
    fallbackToLatest?: boolean;
}

export interface ElectronBridgeAppUpdateReleaseNotes {
    version: string;
    tagName: string;
    releaseName?: string | null;
    publishedAt?: string | null;
    bodyMarkdown: string;
    htmlUrl: string;
    hasPrevious: boolean;
    hasNext: boolean;
}

interface ElectronBridgeAiSettings {
    aiProvider: string;
    aiModelName: string;
    aiApiKey: string;
}

interface ElectronBridgeStalkerRequestPayload {
    probe?: SourceProbeContext;
    url: string;
    macAddress: string;
    params: Record<string, string>;
    token?: string;
    serialNumber?: string;
    requestId?: string;
    /**
     * Endpoint-discovery probes only: exempt this request from the main
     * process' per-host connectivity guard. Discovery walks several candidate
     * paths on one host and expects most of them to fail, so its failures must
     * neither count towards the guard nor be fast-failed by it.
     */
    skipConnectionGuard?: boolean;
}

interface ElectronBridgeXtreamRequestPayload {
    userAgent?: string;
    probe?: SourceProbeContext;
    connectionTest?: boolean;
    url: string;
    params: Record<string, string>;
    requestId?: string;
    sessionId?: string;
    suppressErrorLog?: boolean;
}

interface ElectronBridgeXtreamResponse {
    connectionFailure?: XtreamConnectionFailure;
    payload: unknown;
    action: string;
}

/**
 * What `xtreamRequest` resolves with: the provider answer, or — for a
 * cancelled request and an HTTP 401/403 — a `portalRequestFailure` envelope
 * carrying neither `payload` nor `action`. Resolved instead of rejected so
 * Electron does not log the handler as failed; `ElectronService` narrows it
 * with `isPortalRequestFailureEnvelope` and rethrows
 * (`portal-request-failure.util.ts`).
 */
type ElectronBridgeXtreamResult =
    ElectronBridgeXtreamResponse | PortalRequestFailureEnvelope;

interface ElectronBridgeXtreamCancelResult extends ElectronBridgeResult {
    cancelled: number;
}

interface ElectronBridgeStreamSniffResult {
    /** HTTP status of the final hop, or 0 when none was obtained. */
    status: number;
    contentType?: string;
    head?: Uint8Array;
}

interface ElectronBridgeXtreamProbeResult {
    /**
     * HTTP status, or 0 when no response was obtained.
     *
     * 0 covers a timeout and a URL rejected by the redirect-safety policy as
     * well as a dead host, so it means "could not check" — never "offline".
     */
    status: number;
    url: string;
    /** Round-trip time; present whenever the request completed either way. */
    latencyMs?: number;
    error?: string;
}

export interface ElectronBridgeEpgFetchResult extends ElectronBridgeResult {
    message?: string;
    skipped?: string[];
    cancelled?: boolean;
}

export interface ElectronBridgeTrustOptions {
    trustedPrivateNetworkEpgUrls?: string[];
    trustedInsecureTlsHosts?: string[];
}

export interface ElectronBridgePlaylistFetchOptions extends ElectronBridgeTrustOptions {
    userAgent?: string;
    background?: boolean;
}

export interface ElectronBridgeEpgFreshnessResult {
    staleUrls: string[];
    freshUrls: string[];
    /** UTC instant of each source's oldest retained programme, when one exists. */
    oldestProgrammeStartByUrl?: Record<string, string | null>;
}

export interface ElectronBridgeEpgMapping {
    id: number;
    channelKey: string;
    epgChannelId: string;
    playlistId: string | null;
}

/** A programme-search hit: the programme plus the XMLTV channel's display name. */
export interface ElectronBridgeEpgSearchProgram extends EpgProgram {
    channelName: string | null;
}

/** One graph node's title aliases for `findEpgAirings`. */
export interface ElectronBridgeEpgAiringQuery {
    /** Caller's id for the node; answers come back under it. */
    key: string;
    /** Title aliases, most trusted first (localized, then original). */
    titles: string[];
    /** Release year; a one-word title matches only listings that name it. */
    year?: number;
}

export interface ElectronBridgeEpgAiringsRequest {
    queries: ElectronBridgeEpgAiringQuery[];
    /** Window in epoch ms: programmes overlapping it count. */
    fromMs: number;
    toMs: number;
}

/** An Xtream live stream that carries the airing's XMLTV channel. */
export interface ElectronBridgeEpgAiringStream {
    playlistId: string;
    xtreamId: number;
    title: string;
    logo: string | null;
}

/** One scheduled programme that matches a graph node's title. */
export interface ElectronBridgeEpgAiring {
    title: string;
    start: string;
    stop: string;
    channelId: string;
    channelName: string | null;
    channelIcon: string | null;
    stream: ElectronBridgeEpgAiringStream | null;
}

export interface ElectronBridgeEpgSearchResult {
    id: string;
    displayName: string;
    iconUrl: string | null;
}

export interface ElectronBridgeEpgLookupOptions {
    sourceUrls?: string[];
    /** For getChannelPrograms: distinguish an unavailable database from an empty schedule. */
    rejectOnError?: boolean;
    /**
     * For schedule and currently airing queries, the wall clock shifted into
     * the provider's EPG clock. Absent, the main process uses its own clock.
     */
    nowMs?: number;
    /** Retains the channel's advertised catch-up window in getChannelPrograms. */
    archiveDays?: number;
}

export type ElectronBridgeCurrentProgramsOptions =
    ElectronBridgeEpgLookupOptions;

export interface ElectronBridgeEpgGuideWindow extends ElectronBridgeEpgLookupOptions {
    /**
     * Playlist channel lookup keys (tvg-id, else name), ≤100 keys for
     * programmes, ≤2000 for coverage; larger batches are truncated and the
     * cut keys are absent from the answer.
     */
    channelIds: string[];
    /** Provider-clock window bounds in epoch ms. */
    fromMs: number;
    toMs: number;
}

interface ElectronBridgeEpgProgressStats {
    totalChannels: number;
    totalPrograms: number;
}

export interface ElectronBridgeEpgProgress {
    url: string;
    generation?: number;
    importId?: number;
    status: ElectronBridgeEpgProgressStatus;
    phase?: ElectronBridgeEpgProgressPhase;
    committedPrograms?: number;
    stats?: ElectronBridgeEpgProgressStats;
    error?: string;
    errorCode?: ElectronBridgeSecurityErrorCode;
    errorHost?: string;
    queuePosition?: number;
}

interface ElectronBridgeEpgChannelSummary {
    id: string;
    displayName: string;
}

export interface ElectronBridgeEpgChannelListResult {
    channels: ElectronBridgeEpgChannelSummary[];
    /** Always empty for this endpoint; retained for wire-format compatibility. */
    programs: [];
}

export interface ElectronBridgeDbOperationEvent {
    operationId?: string;
    operation: string;
    playlistId?: string;
    status: ElectronBridgeDbOperationStatus;
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
}

export interface ElectronBridgePlaylistInput {
    id?: string;
    _id?: string;
    name?: string;
    title?: string;
    serverUrl?: string;
    username?: string;
    password?: string;
    macAddress?: string;
    url?: string;
    type?: ElectronBridgePlaylistType | string;
    lastUpdated?: string;
}

interface ElectronBridgePlaylistRow {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    type: string;
    macAddress?: string;
    url?: string;
    lastUpdated?: string;
}

type ElectronBridgePlaylistUpsertInput = Playlist | ElectronBridgePlaylistInput;

export interface ExistingCategorySelectionRow {
    xtreamId: number;
    name: string;
    hidden: boolean;
    rawCategoryId: string | null;
}

interface ElectronBridgeCategoryRow {
    id: number;
    name: string;
    playlist_id: string;
    type: 'movies' | 'live' | 'series';
    xtream_id: number;
    /** Exact provider ID. Missing or null may be recovered. An empty string marks a conflict requiring a full refresh. */
    rawCategoryId?: string | null;
    hidden: boolean;
    /** Parental lock index, stamped from the renderer's lock store. */
    locked: boolean;
}

interface ElectronBridgeXtreamContent {
    id: number;
    category_id: number;
    title: string;
    rating: string;
    added: string;
    poster_url: string;
    backdrop_url?: string | null;
    tmdb_id?: number | null;
    release_year?: number | null;
    epg_channel_id?: string | null;
    tv_archive?: number | null;
    tv_archive_duration?: number | null;
    direct_source?: string | null;
    xtream_id: number;
    type: string;
    added_at?: string;
    viewed_at?: string;
    position?: number | null;
}

type ElectronBridgeXtreamContentStream =
    | {
          category_id: string | number;
          rating?: string | number;
          rating_imdb?: string;
          last_modified?: string;
          added?: string;
          stream_icon?: string;
          poster?: string;
          cover?: string;
          name?: string;
          title?: string;
          epg_channel_id?: string;
          tv_archive?: string | number;
          tv_archive_duration?: string | number;
          direct_source?: string;
          series_id?: string | number;
          stream_id?: string | number;
      }
    | Record<string, unknown>;

type ElectronBridgeGlobalSearchResult = GlobalSearchResult;

interface ElectronBridgeGlobalRecentItem extends ElectronBridgeXtreamContent {
    playlist_id: string;
    playlist_name: string;
    viewed_at: string;
}

export interface ElectronBridgeXtreamFavorite extends Omit<
    ElectronBridgeXtreamContent,
    'id' | 'category_id'
> {
    id: number | null;
    category_id: number | null;
    favorite_id?: number;
    catalog_status?: import('./xtream-favorite.interface').XtreamFavoriteCatalogStatus;
    catalog_missing_reason?: 'absent' | 'identity_conflict' | null;
    tmdb_id?: number | null;
    release_year?: number | null;
    original_title?: string | null;
}

interface ElectronBridgeGlobalFavoriteItem extends ElectronBridgeXtreamFavorite {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

interface ElectronBridgeGlobalRecentlyAddedItem extends ElectronBridgeXtreamContent {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

export interface ElectronBridgeFavoriteReorderUpdate {
    content_id?: number;
    favorite_id?: number;
    /** Favorites are playlist-scoped — scope the position write per playlist */
    playlist_id: string;
    position: number;
}

export interface ElectronBridgeXtreamDeferredLiveHistory {
    readonly xtreamId: number;
    readonly viewedAt: string;
    readonly liveCategoryXtreamId?: number;
    readonly categoryRowId?: number;
}

export type ElectronBridgeRecentItemsBatchItem = {
    playlistId: string;
} & ({ contentId: number } | { liveXtreamId: number });

export interface ElectronBridgeRemoteControlCommand {
    type: ElectronBridgeRemoteControlCommandType;
    number?: number;
}

export interface ElectronBridgeRemoteControlStatus {
    portal: ElectronBridgeRemotePortal;
    isLiveView: boolean;
    channelName?: string;
    channelNumber?: number;
    epgTitle?: string;
    epgStart?: string;
    epgEnd?: string;
    supportsVolume?: boolean;
    volume?: number;
    muted?: boolean;
}

/** Payload of the main process `player-error` event. */
export interface ElectronBridgePlayerError {
    player: 'MPV' | 'VLC';
    /** Null when no code describes the output; see `error`. */
    code: ExternalPlayerErrorCode | null;
    /** Raw player output, for logs and the unknown-error message. */
    error: string;
}

interface ElectronBridgePlaybackPositionInput extends Omit<
    PlaybackPositionData,
    'playlistId' | 'updatedAt'
> {
    playlistType?: ElectronBridgePlaylistType;
}

interface ElectronBridgeDownloadHeaders {
    userAgent?: string;
    referer?: string;
    origin?: string;
}

export interface ElectronBridgeDownloadStartPayload {
    playlistId: string;
    xtreamId: number;
    contentType: DownloadContentType;
    catchup?: CatchupDownloadMetadata | null;
    title: string;
    url: string;
    posterUrl?: string;
    metadataSnapshot?: DownloadMetadataSnapshot;
    downloadFolder: string;
    headers?: ElectronBridgeDownloadHeaders;
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeIdentityScope?: ElectronBridgeEpisodeIdentityScope;
    playlistName?: string;
    playlistType?: ElectronBridgePlaylistType;
    serverUrl?: string;
    portalUrl?: string;
    macAddress?: string;
}

export interface ElectronBridgeDownloadStartResult extends ElectronBridgeErrorResult {
    id?: number;
    reason?: ElectronBridgeDownloadStartReason;
}

interface ElectronBridgeDownloadRedownloadResult extends ElectronBridgeErrorResult {
    recovered?: boolean;
}

export interface ElectronDownloadItem {
    id: number;
    playlistId: string;
    xtreamId: number;
    contentType: DownloadContentType;
    catchup?: CatchupDownloadMetadata | null;
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeIdentityScope?: ElectronBridgeEpisodeIdentityScope | null;
    title: string;
    url: string;
    fileName?: string;
    filePath?: string;
    posterUrl?: string;
    metadataSnapshot?: DownloadMetadataSnapshot;
    /**
     * Derived at read time, never persisted: remote artwork URL → app-owned
     * `iptvnator-artwork:` URL for images cached for offline display. The
     * snapshot keeps remote URLs; renderers map them only for display.
     */
    offlineArtwork?: Readonly<Record<string, string>>;
    status: ElectronBridgeDownloadStatus;
    fileAvailability: ElectronDownloadFileAvailability;
    bytesDownloaded?: number;
    totalBytes?: number;
    errorMessage?: string;
    createdAt?: string;
    updatedAt?: string;
}

/**
 * Renderer-facing live-TV recording row. `fileAvailability` is derived at
 * read time (never persisted) and `programs` is the decoded `programs_json`
 * column. Recordings reuse the download availability vocabulary so the
 * manager UI can share its missing-file affordances — extended by
 * `'unknown'` for an inconclusive probe (timeout, permission or I/O error):
 * only proven absence may move a recording to Needs attention or hide its
 * file actions, so consumers gate on `=== 'missing'`, never on
 * `!== 'available'`.
 */
export interface ElectronRecordingItem {
    id: number;
    sessionId?: string;
    status: RecordingStatus;
    filePath: string;
    fileSizeBytes?: number;
    channelName: string;
    channelLogoUrl?: string;
    playlistId?: string;
    playlistName?: string;
    sourceType?: RecordingSourceType;
    epgChannelId?: string;
    programTitle?: string;
    programDescription?: string;
    programStart?: string;
    programStop?: string;
    programs?: RecordingProgramSnapshot[];
    errorMessage?: string;
    startedAt: string;
    endedAt?: string;
    createdAt?: string;
    updatedAt?: string;
    fileAvailability: ElectronDownloadFileAvailability | 'unknown';
}

export interface ElectronBridgeApi {
    onAppMenuAction: (
        callback: (action: ElectronBridgeAppMenuAction) => void
    ) => () => void;
    historyLocalRequest?: (
        request: import('./history-sync/history.contract').HistoryLocalRequest
    ) => Promise<unknown>;
    favoritesLocalRequest?: (
        request: import('./favorites-sync/favorites-sync.contract').FavoriteLocalRequest
    ) => Promise<unknown>;
    activityLocalRequest?: (
        request: import('./activity-sync/activity-sync.wire').ActivityLocalRequest
    ) => Promise<unknown>;
    sourceSyncConnection?: () =>
        import('./source-sync.interface').SourceServerConnection | null;
    sourceSyncSavedConnection?: () =>
        import('./source-sync.interface').SavedSourceServerConnection | null;
    sourceSyncRequest?: (
        request: import('./source-sync.interface').SourceServerRequest
    ) => Promise<import('./source-sync.interface').SourceServerResponse>;
    sourceSyncLibraries?: () => import('./source-sync.interface').SavedSourceServerConnection[];
    sourceSyncLibrary?: (
        change: import('./source-sync.interface').SourceLibraryChange
    ) => Promise<number | null>;
    sourceSyncDiscover?: () => Promise<
        import('./source-sync.interface').DiscoveredSourceServer[]
    >;
    sourceSyncLocalCount?: () => Promise<number>;
    sourceSyncConfigure?: (
        url: string,
        token: string,
        restart: boolean,
        savedInstanceIdOrHosted?: string | true
    ) => Promise<
        import('./source-sync.interface').SourceServerConnection & {
            tokenPersisted: boolean;
        }
    >;
    hostedCloudflareSetupControl?: (
        command: CloudflareSetupCommand
    ) => Promise<CloudflareSetupResult>;
    hostedCloudflareControl?: (
        command: HostedCloudflareCommand
    ) => Promise<HostedCloudflareStatus>;
    hostedServerControl?: (
        command: HostedServerCommand
    ) => Promise<HostedServerStatus>;
    hostedServerAccessCode?: () => Promise<string>;
    hostedDeviceControl?: <Command extends HostedDeviceCommand>(
        command: Command
    ) => Promise<HostedDeviceResults[Command['action']]>;
    sourceSyncDisconnect?: () => Promise<void>;
    sourceSyncForget?: () => Promise<void>;
    sourceSyncLocalSources?: () => Promise<Playlist[]>;
    onSourceSyncResume?: (callback: () => void) => () => void;
    onPortalDebugEvent?: (
        callback: (data: PortalDebugEvent) => void
    ) => () => void;
    onPlaylistRefreshEvent?: (
        callback: (data: PlaylistRefreshEvent) => void
    ) => () => void;
    getAppVersion: () => Promise<string>;
    platform: string;
    /**
     * Whether the main process had Embedded MPV recorded as the saved player
     * when this window was created.
     */
    embeddedMpvSelectedAtLaunch?: boolean;
    /** Version of the guarded Xtream Live TV startup replacement protocol. */
    xtreamStartupRefreshVersion?: number;
    getAppUpdateStatus: () => Promise<ElectronBridgeAppUpdateStatus>;
    checkForAppUpdate: () => Promise<ElectronBridgeAppUpdateStatus>;
    downloadAppUpdate: () => Promise<ElectronBridgeAppUpdateStatus>;
    installAppUpdate: () => Promise<ElectronBridgeAppUpdateStatus>;
    getAppUpdateReleaseNotes: (
        request?: ElectronBridgeAppUpdateReleaseNotesRequest
    ) => Promise<ElectronBridgeAppUpdateReleaseNotes>;
    onAppUpdateStatusChange: (
        callback: (status: ElectronBridgeAppUpdateStatus) => void
    ) => () => void;
    minimizeWindow: () => Promise<void>;
    toggleMaximizeWindow: () => Promise<ElectronBridgeWindowState>;
    /**
     * Toggles OS-level window fullscreen (F11). Reports the requested state;
     * the `onWindowStateChange` push stays authoritative once the window
     * manager has acted.
     */
    toggleFullScreenWindow: () => Promise<ElectronBridgeWindowState>;
    closeWindow: () => Promise<void>;
    /** Opens the fixed native application menu for frameless desktop windows. */
    showApplicationMenu?: () => Promise<void>;
    /**
     * Zoom shortcuts (Cmd/Ctrl and +/−/0). Synchronous and preload-local:
     * steps the FRAME-BOUND temporary zoom level through `webFrame` (never a
     * main-process `webContents.setZoomLevel`, whose per-URL entry the app's
     * `file://` path routing resets — issue #1109) by `stepZoomLevel`'s
     * rules — one `ZOOM_LEVEL_STEP` inside `ZOOM_LEVEL_MIN..ZOOM_LEVEL_MAX`,
     * a stored level already outside them never moved against the request —
     * and returns the level now applied, which is therefore not itself
     * guaranteed to be within the limits. Persistence needs nothing from the
     * caller: the main process reads the live level back on close, quit and
     * reload.
     */
    adjustZoomLevel: (action: ZoomLevelAction) => number;
    getWindowState: () => Promise<ElectronBridgeWindowState>;
    onWindowStateChange: (
        callback: (state: ElectronBridgeWindowState) => void
    ) => () => void;
    /**
     * Platform Back gestures the window receives, forwarded from the main
     * process. Subscribe-only: the renderer runs the workspace Back (or
     * ignores the request) and sends nothing back. Returns the unsubscribe.
     */
    onWindowBackRequested: (
        callback: (source: ElectronBridgeBackGestureSource) => void
    ) => () => void;
    /** Tunes the live view for the couch mode's channel keys and numbers. */
    tuneCouchChannel?: (request: CouchChannelRequest) => Promise<void>;
    /**
     * Tells the main process whether the couch mode runs, so it can keep the
     * remote's Home key from Windows while the window has the focus.
     */
    setCouchModeActive?: (active: boolean) => Promise<void>;
    /** The Home key the main process reserved. Returns the unsubscribe. */
    onCouchHomePressed?: (callback: () => void) => () => void;
    /** The remote's voice button, read by the main process on Windows. */
    onCouchVoicePressed?: (callback: () => void) => () => void;
    /** Starts or stops the system's voice typing. */
    startCouchDictation?: () => Promise<void>;
    /**
     * While active, the main process intercepts window close / app quit and
     * pushes a close request to the renderer instead of closing. Used by the
     * settings page while its form holds unsaved edits.
     */
    setWindowCloseGuard: (active: boolean) => Promise<void>;
    /**
     * Completes a close the guard intercepted: the main process re-runs the
     * original intent (window close or app quit) with the guard bypassed.
     */
    confirmWindowClose: () => Promise<void>;
    /**
     * Abandons a close the guard intercepted (the user stays), so the
     * remembered close-vs-quit intent cannot leak into a later attempt.
     * Carries the id of the request being abandoned: a cancellation that
     * arrives after a NEWER interception must not wipe that newer intent.
     */
    cancelWindowClose: (requestId?: number) => Promise<void>;
    onWindowCloseRequested: (
        callback: (requestId: number) => void
    ) => () => void;
    /**
     * While active, the main process holds a
     * `powerSaveBlocker('prevent-display-sleep')` so the screen stays awake
     * during built-in video playback. The flag is cleared automatically when
     * the renderer navigates, reloads, or dies, so a crashed page can never
     * leave the display pinned awake.
     */
    setPlaybackKeepAwake: (active: boolean) => Promise<void>;
    /**
     * Parental lock enforcement for the SQLite worker: `true` withholds
     * every row in a locked category from content reads, `false` returns
     * them. Reset to the mirrored `parentalLockEnabled` setting when the
     * renderer reloads or dies, so a crashed page can never leave the
     * library unlocked.
     */
    setParentalLockState: (active: boolean) => Promise<void>;
    fetchPlaylistByUrl: (
        url: string,
        title?: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => Promise<Playlist>;
    updatePlaylistFromFilePath: (
        filePath: string,
        title: string
    ) => Promise<Playlist>;
    openPlaylistFromFile: () => Promise<Playlist | null>;
    onPlaylistOpenRequest: (
        callback: (request: ElectronBridgePlaylistOpenRequest) => void
    ) => () => void;
    /**
     * Tells the main process that an `onPlaylistOpenRequest` listener is
     * attached, so it can push the playlist files the OS handed over — both
     * the ones queued before this renderer existed and any that arrive later.
     * Call it *after* subscribing.
     */
    announcePlaylistOpenListener: () => Promise<void>;
    /**
     * Confirms a pushed request reached this renderer. Until it does, the main
     * process keeps the request and replays it to the next renderer.
     */
    acknowledgePlaylistOpenRequest: (requestId: string) => Promise<void>;
    getPathForFile: (file: File) => string;
    saveFileDialog: (
        defaultPath: string,
        filters?: ElectronBridgeDialogFilter[]
    ) => Promise<string | null>;
    writeFile: (
        filePath: string,
        content: string
    ) => Promise<ElectronBridgeResult>;
    setUserAgent: (
        userAgent?: string | null,
        referer?: string | null,
        scopeUrl?: string | null,
        credentials?: ElectronBridgeStreamCredentials | null,
        origin?: string | null,
        /** The playback that owned `scopeUrl` ended; drop its grants. */
        release?: boolean
    ) => Promise<boolean>;
    openInMpv: (
        url: string,
        title: string,
        thumbnail: string,
        userAgent: string | undefined,
        referer?: string,
        origin?: string,
        contentInfo?: PlayerContentInfo,
        startTime?: number,
        headers?: Record<string, string>,
        launchId?: string,
        requestId?: string
    ) => Promise<ExternalPlayerSession>;
    openInVlc: (
        url: string,
        title: string,
        thumbnail: string,
        userAgent: string | undefined,
        referer?: string,
        origin?: string,
        contentInfo?: PlayerContentInfo,
        startTime?: number,
        headers?: Record<string, string>,
        launchId?: string,
        requestId?: string
    ) => Promise<ExternalPlayerSession>;
    autoUpdatePlaylists: (
        playlists: Playlist[],
        options?: ElectronBridgeTrustOptions
    ) => Promise<AutoUpdatePlaylistsResult>;
    /** Stops imports without removing sources, mappings or cached programmes. */
    setEpgEnabled?: (enabled: boolean) => Promise<void>;
    fetchEpg: (
        urls: string[],
        options?: ElectronBridgeTrustOptions
    ) => Promise<ElectronBridgeEpgFetchResult>;
    getChannelPrograms: (
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ) => Promise<EpgProgram[]>;
    getCurrentProgramsBatch: (
        channelIds: string[],
        options?: ElectronBridgeCurrentProgramsOptions
    ) => Promise<Record<string, EpgProgram | null>>;
    getEpgChannelMetadata: (
        channelIds: string[],
        options?: ElectronBridgeEpgLookupOptions
    ) => Promise<Record<string, EpgChannelMetadata | null>>;
    getEpgChannels: () => Promise<ElectronBridgeEpgChannelListResult>;
    getEpgProgramsForChannels: (
        window: ElectronBridgeEpgGuideWindow
    ) => Promise<Record<string, EpgProgram[]>>;
    getEpgProgramCoverage: (
        window: ElectronBridgeEpgGuideWindow
    ) => Promise<string[]>;
    forceFetchEpg: (
        url: string,
        options?: ElectronBridgeTrustOptions
    ) => Promise<ElectronBridgeEpgFetchResult>;
    cancelEpgFetch: (
        url: string,
        importId?: number
    ) => Promise<ElectronBridgeResult>;
    /** Native picker for a local XMLTV file; resolves null when cancelled. */
    openEpgFileDialog: () => Promise<string | null>;
    clearEpgData: () => Promise<ElectronBridgeResult>;
    reconcileEpgSources: (
        urls: string[],
        epgEnabled?: boolean
    ) => Promise<ElectronBridgeResult>;
    clearEpgDataForSource: (sourceUrl: string) => Promise<ElectronBridgeResult>;
    checkEpgFreshness: (
        urls: string[],
        maxAgeHours?: number,
        includeOldestProgrammeStart?: boolean
    ) => Promise<ElectronBridgeEpgFreshnessResult>;
    searchEpgPrograms: (
        searchTerm: string,
        limit?: number
    ) => Promise<ElectronBridgeEpgSearchProgram[]>;
    /** Explore "On air": programmes matching graph titles, by query key. */
    findEpgAirings?: (
        request: ElectronBridgeEpgAiringsRequest
    ) => Promise<Record<string, ElectronBridgeEpgAiring[]>>;
    /** Sports lab: matches in the imported XMLTV guide; null if unusable. */
    findSportsGuide?: (
        request: ElectronBridgeSportsGuideRequest
    ) => Promise<SportsGuideResponse | null>;

    // EPG channel mapping (manual user overrides)
    getEpgMapping: (
        channelKey: string
    ) => Promise<ElectronBridgeEpgMapping | null>;
    getEpgMappingsBatch: (
        channelKeys: string[]
    ) => Promise<Record<string, string>>;
    setEpgMapping: (
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ) => Promise<ElectronBridgeResult>;
    deleteEpgMapping: (channelKey: string) => Promise<ElectronBridgeResult>;
    searchEpgChannels: (
        searchTerm: string,
        limit?: number
    ) => Promise<ElectronBridgeEpgSearchResult[]>;

    updateSettings: (settings: Partial<Settings>) => Promise<void>;
    /** Read the device-local proxy configuration for the settings form (#153). */
    getProxyConfig: () => Promise<ProxyConfigState>;
    /** Persist the proxy configuration and apply it to the renderer session. */
    setProxyConfig: (config: ProxyConfig) => Promise<ProxyConfigState>;
    /** Probe reachability through a proxy configuration without saving it. */
    testProxyConfig: (config: ProxyConfig) => Promise<ProxyTestResult>;
    getAiSettings: () => Promise<ElectronBridgeAiSettings>;
    setMpvPlayerPath: (mpvPlayerPath: string) => Promise<void>;
    getExternalPlayerAvailability?: (paths?: {
        mpv?: string;
        vlc?: string;
    }) => Promise<{ mpv: boolean | null; vlc: boolean | null }>;
    setVlcPlayerPath: (vlcPlayerPath: string) => Promise<void>;
    /**
     * The portal's JSON, the `{ stalkerAuthFailure }` marker, or a
     * `PortalRequestFailureEnvelope` (cancelled request, HTTP 401/403).
     */
    stalkerRequest: (
        payload: ElectronBridgeStalkerRequestPayload
    ) => Promise<Record<string, unknown> | PortalRequestFailureEnvelope>;
    /**
     * Forgets the connection failures recorded for the host `url` points at, so
     * the next request contacts it for real instead of being fast-failed.
     */
    resetHostConnectivityGuard: (url: string) => Promise<ElectronBridgeResult>;
    xtreamRequest: (
        payload: ElectronBridgeXtreamRequestPayload
    ) => Promise<ElectronBridgeXtreamResult>;
    xtreamCancelSession: (
        sessionId: string
    ) => Promise<ElectronBridgeXtreamCancelResult>;
    xtreamProbeUrl: (
        url: string,
        method?: 'GET' | 'HEAD'
    ) => Promise<ElectronBridgeXtreamProbeResult>;
    /** Generic stream reachability probe (VOD multi-source availability) */
    cancelSourceProbe: (id: string) => Promise<void>;
    probeM3uSource: (payload: {
        url: string;
        userAgent?: string;
        trustedInsecureTlsHosts?: string[];
        probe: SourceProbeContext;
    }) => Promise<SourceHealthResult>;
    probeStreamUrl: (
        url: string,
        method?: 'GET' | 'HEAD',
        /** Playback headers the owning playlist requires, when it has any. */
        headers?: StreamProbeHeaders
    ) => Promise<ElectronBridgeXtreamProbeResult>;
    /**
     * First bytes and Content-Type a stream serves, read in the main process
     * (no CORS) after redirects. Used once, after the URL-chosen web engine
     * failed to start, to pick the engine that matches the response.
     */
    sniffStreamUrl?: (
        url: string,
        headers?: StreamProbeHeaders
    ) => Promise<ElectronBridgeStreamSniffResult>;
    /**
     * Temporary performance switch; remove within two releases of
     * introduction. While set, `refreshPlaylist` answers with text when the
     * payload has `textResult`; callers use `PlaylistRefreshService`.
     */
    textPlaylistRefreshEnabled?: boolean;
    refreshPlaylist: (
        payload: PlaylistRefreshPayload
    ) => Promise<
        Playlist | PlaylistRefreshTextResult | PlaylistRefreshCancelledResult
    >;
    cancelPlaylistRefresh: (
        operationId: string
    ) => Promise<ElectronBridgeResult>;
    dbCreatePlaylist: (
        playlist: ElectronBridgePlaylistUpsertInput
    ) => Promise<ElectronBridgeResult>;
    dbGetPlaylist: (
        playlistId: string
    ) => Promise<ElectronBridgePlaylistRow | null>;
    /**
     * Records the panel clock learned from account info as one conditional
     * UPDATE on the row payload; a no-op unless the row still points at the
     * given connection (issue #1562).
     */
    dbSetPlaylistServerTimezone: (
        playlistId: string,
        connection: { serverUrl: string; username: string; password: string },
        serverTimezone: string
    ) => Promise<{ updated: boolean }>;
    /** Temporary performance switch; remove within two releases of introduction. */
    compactM3uFavoritesEnabled?: boolean;
    dbMutateM3uFavorites?: (
        playlistId: string,
        mutation: M3uFavoriteMutation
    ) => Promise<M3uFavoriteState>;
    /** Temporary performance switch; remove within two releases of introduction. */
    compactM3uHistoryEnabled?: boolean;
    dbTouchM3uHistory?: (
        playlistId: string,
        item: M3uRecentlyViewedItem
    ) => Promise<M3uHistoryState>;
    /** Temporary performance switch; remove within two releases of introduction. */
    compactM3uMetadataEnabled?: boolean;
    /** An M3U playlist's document without its channels; null when not covered. */
    dbGetM3uDocumentMeta?: (playlistId: string) => Promise<Playlist | null>;
    /** Saves a document read with `dbGetM3uDocumentMeta`; null when not covered. */
    dbSaveM3uDocumentMeta?: (
        playlist: Playlist
    ) => Promise<{ success: true } | null>;
    /**
     * Temporary performance switch; remove within two releases of
     * introduction. While set, `dbUpsertAppPlaylist` also takes the
     * playlist as text (`AppPlaylistTextWrite`) in place of the object;
     * callers use `writeAppPlaylist` instead of building it themselves.
     */
    textPlaylistWriteEnabled?: boolean;
    dbUpsertAppPlaylist: (
        playlist: Playlist,
        /**
         * Instrumentation-only; stripped before the DB invoke.
         * Never enters the DB worker payload or persisted playlist data.
         */
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbMigrateAppPlaylists: (
        playlists: Playlist[]
    ) => Promise<{ success: boolean; count: number }>;
    dbRecoverLegacyPlaylists: () => Promise<void>;
    dbUpsertAppPlaylists: (
        playlists: Playlist[]
    ) => Promise<ElectronBridgeCountResult>;
    dbGetAppPlaylists: () => Promise<Playlist[]>;
    dbGetAppPlaylistMetas: () => Promise<Playlist[]>;
    /**
     * Temporary performance switch; remove within two releases of
     * introduction. While set, `dbGetAppPlaylist` also answers in two parts
     * when given `APP_PLAYLIST_SPLIT_READ` as its third argument; callers
     * use `readAppPlaylist` instead of passing it themselves.
     */
    splitPlaylistReadEnabled?: boolean;
    dbGetAppPlaylist: (
        playlistId: string,
        /**
         * Instrumentation-only; stripped before the DB invoke.
         * Never enters the DB worker payload or persisted playlist data.
         */
        operationId?: string
    ) => Promise<Playlist | null>;
    dbGetAppPlaylistFavoriteChannels: (
        playlistId: string
    ) => Promise<M3uFavoriteChannel[]>;
    dbGetM3uFavoritesDocument: (
        playlistId: string
    ) => Promise<M3uFavoritesDocument | null>;
    dbUpdatePlaylist: (
        playlistId: string,
        updates: Partial<Playlist> | ElectronBridgePlaylistInput,
        condition?: XtreamStartupRefreshCondition
    ) => Promise<ElectronBridgeResult>;
    dbDeletePlaylist: (
        playlistId: string,
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbDeleteXtreamContent: (
        playlistId: string,
        operationId?: string,
        contentTypes?: import('./xtream-content-selection').XtreamContentType[],
        startupCondition?: XtreamStartupRefreshCondition,
        /** Keep the rows: the saves that follow merge into them. */
        retainRows?: boolean
    ) => Promise<{
        success: boolean;
        skipped?: true;
        favorites: XtreamBackupFavoriteItem[];
        recentlyViewed: XtreamBackupRecentlyViewedItem[];
        hiddenCategories: XtreamBackupHiddenCategory[];
    }>;
    dbRestoreXtreamFavorites: (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ) => Promise<ElectronBridgeResult>;
    dbRestoreXtreamUserData: (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        recentlyViewed: XtreamBackupRecentlyViewedItem[],
        operationId?: string
    ) => Promise<
        ElectronBridgeResult & {
            resolvedHistory?: Pick<
                XtreamBackupRecentlyViewedItem,
                'contentType' | 'xtreamId'
            >[];
        }
    >;
    dbHasCategories: (playlistId: string, type: string) => Promise<boolean>;
    dbGetCategories: (
        playlistId: string,
        type: string,
        categorySelection?: CategorySelectionSnapshot
    ) => Promise<ElectronBridgeCategoryRow[]>;
    dbSaveCategories: (
        playlistId: string,
        categories: XtreamCategory[],
        type: string,
        hiddenCategoryXtreamIds?: number[],
        lockedCategoryXtreamIds?: number[],
        retainedCategoryIds?: [number, number][]
    ) => Promise<ElectronBridgeResult>;
    dbGetAllCategories: (
        playlistId: string,
        type: string
    ) => Promise<ElectronBridgeCategoryRow[]>;
    dbRecoverXtreamCategoryIds: (
        playlistId: string,
        categories: XtreamCategory[],
        type: 'live' | 'movies' | 'series',
        instanceId: string
    ) => Promise<void>;
    dbReadStandaloneCategorySelection: (
        playlistId: string,
        type: 'live' | 'movies' | 'series',
        instanceId: string
    ) => Promise<ExistingCategorySelectionRow[] | null>;
    dbUpdateCategoryVisibility: (
        categoryIds: number[],
        hidden: boolean,
        explicit?: boolean
    ) => Promise<ElectronBridgeResult & { explicitRecorded?: true }>;
    /**
     * Re-stamps `categories.locked` for one playlist and type from the given
     * provider category ids: rows in the list become locked, every other row
     * of that playlist/type unlocked. Idempotent, so the renderer can replay
     * its lock store after a refresh or a backup restore.
     */
    dbSetCategoryLocks: (
        playlistId: string,
        type: string,
        lockedXtreamIds: number[]
    ) => Promise<ElectronBridgeResult>;
    dbHasContent: (playlistId: string, type: string) => Promise<boolean>;
    /**
     * Temporary performance switch; remove within two releases of
     * introduction. While set, `dbGetContent` answers with the rows as text
     * (`XtreamContentTextRead`) when given `XTREAM_CONTENT_TEXT_READ` as its
     * third argument; callers use `readXtreamContent` instead of passing it
     * themselves.
     */
    xtreamContentTextReadEnabled?: boolean;
    dbGetContent: XtreamContentRead<ElectronBridgeXtreamContent> &
        ((
            playlistId: string,
            type: string,
            categorySelection?: CategorySelectionSnapshot
        ) => Promise<ElectronBridgeXtreamContent[]>);
    /**
     * The first rows of a saved movie or series list in the catalog view's
     * default order; empty while the type's import has not completed.
     */
    dbGetContentHead: (
        playlistId: string,
        type: 'movie' | 'series',
        limit: number,
        categorySelection?: CategorySelectionSnapshot
    ) => Promise<ElectronBridgeXtreamContent[]>;
    /** The Library lab: see `library-catalog.interface.ts`. */
    dbLibrary: (request: LibraryRequest) => Promise<unknown>;
    dbSaveContent: (
        playlistId: string,
        streams: ElectronBridgeXtreamContentStream[],
        type: string,
        operationId?: string
    ) => Promise<ElectronBridgeCountResult>;
    dbClearXtreamImportCache: (
        playlistId: string,
        type: ElectronBridgePortalContentType
    ) => Promise<ElectronBridgeResult>;
    dbSearchContent: (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        categoryPolicy?: CategorySearchPolicy
    ) => Promise<ElectronBridgeXtreamContent[]>;
    dbGlobalSearch: (
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        sources?: GlobalSearchResultSource[],
        options?: GlobalSearchPaginationOptions
    ) => Promise<ElectronBridgeGlobalSearchResult[]>;
    dbGetGlobalRecentlyAdded: (
        kind: ElectronBridgeGlobalRecentlyAddedKind,
        limit?: number,
        playlistType?: ElectronBridgePlaylistType,
        categoryPolicy?: CategorySearchPolicy
    ) => Promise<ElectronBridgeGlobalRecentlyAddedItem[]>;
    dbGetRecentlyViewed: () => Promise<ElectronBridgeGlobalRecentItem[]>;
    dbClearRecentlyViewed: () => Promise<ElectronBridgeResult>;
    dbAddFavorite: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ) => Promise<ElectronBridgeErrorResult>;
    dbRemoveFavorite: (
        contentId: import('./xtream-favorite.interface').XtreamFavoriteRemovalRef,
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbIsFavorite: (contentId: number, playlistId: string) => Promise<boolean>;
    dbGetFavoritesForBackup: (
        playlistId: string
    ) => Promise<ElectronBridgeXtreamFavorite[]>;
    dbGetFavorites: (
        playlistId: string
    ) => Promise<ElectronBridgeXtreamFavorite[]>;
    dbGetGlobalFavorites: () => Promise<ElectronBridgeGlobalFavoriteItem[]>;
    dbGetAllGlobalFavorites: () => Promise<ElectronBridgeGlobalFavoriteItem[]>;
    dbReorderGlobalFavorites: (
        updates: ElectronBridgeFavoriteReorderUpdate[]
    ) => Promise<ElectronBridgeResult>;
    /** Ordinary reads cap at 100; recovery explicitly requests all entries. */
    dbGetRecentItems: (
        playlistId: string,
        options?: { all?: boolean }
    ) => Promise<ElectronBridgeXtreamContent[]>;
    dbAddRecentItem: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string,
        viewedAt?: string
    ) => Promise<ElectronBridgeResult>;
    dbDeferXtreamLiveHistory?: (
        playlistId: string,
        item: ElectronBridgeXtreamDeferredLiveHistory
    ) => Promise<ElectronBridgeResult>;
    dbClearPlaylistRecentItems: (
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbRemoveRecentItem: (
        contentId: number,
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbRemoveRecentItemsBatch: (
        items: ElectronBridgeRecentItemsBatchItem[]
    ) => Promise<ElectronBridgeCountResult>;
    dbGetContentByXtreamId: (
        xtreamId: number,
        playlistId: string,
        contentType?: ElectronBridgePortalContentType,
        identity?: ContentMetadataPatch,
        categoryId?: number,
        excludeLocked?: boolean,
        fallbackToUniqueCategory?: boolean
    ) => Promise<ElectronBridgeXtreamContent | null>;
    dbSetContentMetadataIfMissing: (
        contentId: number,
        patch?: ContentMetadataPatch
    ) => Promise<ElectronBridgeResult>;
    dbGetAppState: (key: string) => Promise<string | null>;
    dbSetAppState: (
        key: string,
        value: string,
        condition?: XtreamCatalogStateCondition
    ) => Promise<XtreamCatalogStateResult>;
    dbCheckXtreamCatalogConnection: (
        condition: XtreamCatalogStateCondition
    ) => Promise<XtreamCatalogStateResult>;
    // TMDB metadata cache
    dbGetTmdbMetadata: (
        mediaType: TmdbCacheMediaType,
        lookupKey: string,
        language: string
    ) => Promise<TmdbCacheEntry | null>;
    dbSetTmdbMetadata: (entry: TmdbCacheEntry) => Promise<ElectronBridgeResult>;
    /** Row count + payload bytes for the settings cache panel */
    dbGetTmdbCacheStats: () => Promise<TmdbCacheStats>;
    dbClearTmdbMetadata: () => Promise<
        ElectronBridgeResult & { deleted: number }
    >;
    /** Settings → Storage: disk space by part, measured on demand. */
    storageGetUsage: () => Promise<StorageUsage>;
    /** Returns free database pages to the file system (`VACUUM`). */
    storageCompactDatabase: () => Promise<CompactDatabaseResult>;
    storageClearImageCache: () => Promise<ElectronBridgeErrorResult>;
    storageRevealDataDirectory: () => Promise<ElectronBridgeErrorResult>;
    /** Cross-playlist title matching (actor page "All portals" scope) */
    dbMatchTitles: (
        titles: string[],
        options?: CatalogTitleMatchOptions
    ) => Promise<CatalogTitleMatch[]>;
    /** VOD multi-source: every copy of a movie in the user's sources */
    dbFindTitleSources: (request: {
        title: string;
        year?: number | null;
        /** Also read the finished local copies of Stalker catalogs. */
        stalker?: boolean;
    }) => Promise<VodSourceCandidateRow[]>;
    /** Backup stream lab: the same live channel in other Xtream sources */
    dbFindLiveChannelCopies: (
        request: LiveChannelCopiesRequest
    ) => Promise<LiveChannelCopy[]>;
    /** Per-movie pinned source; keys are passed most-trusted first */
    dbGetVodSourcePin: (matchKeys: string[]) => Promise<VodSourcePin | null>;
    /** Every pin pointing at this playlist — used by playlist backup. */
    dbListVodSourcePins: (playlistId: string) => Promise<VodSourcePin[]>;
    /** Bulk clear: not keyed, so no `MAX_KEYS_PER_LOOKUP` truncation. */
    dbClearVodSourcePinsForPlaylist: (
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    /**
     * `aliasKeys` receive the same pin, and `retireKeys` are removed, all in
     * the SAME transaction as the write. Aliases keep a pin readable under the
     * poorer key forms the movie had before enrichment.
     */
    dbSetVodSourcePin: (
        pin: VodSourcePin,
        retireKeys?: string[],
        aliasKeys?: string[]
    ) => Promise<ElectronBridgeResult>;
    /** Makes the playlist's pins exactly `pins`, in one transaction. */
    dbReplaceVodSourcePins: (
        playlistId: string,
        pins: VodSourcePin[]
    ) => Promise<ElectronBridgeResult>;
    dbClearVodSourcePin: (matchKeys: string[]) => Promise<ElectronBridgeResult>;
    /** Crawl position of a Stalker source's local copy; empty when it has none. */
    dbGetStalkerCatalogState: (
        playlistId: string
    ) => Promise<StalkerCatalogTypeState[]>;
    /** Stores one catalog page and the position reached after it. */
    dbSaveStalkerCatalogPage: (
        playlistId: string,
        page: StalkerCatalogPageWrite
    ) => Promise<StalkerCatalogPageResult>;
    dbClearStalkerCatalog: (
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    /**
     * Searches a finished local copy; `null` when this content type has none
     * and the portal has to be asked instead.
     */
    dbSearchStalkerCatalog: (
        playlistId: string,
        query: StalkerCatalogSearchQuery
    ) => Promise<StalkerCatalogSearchPage | null>;
    /**
     * The genre texts of a list the local copy can answer, with their title
     * counts; `null` when the portal has to answer that list.
     */
    dbGetStalkerCatalogGenres: (
        playlistId: string,
        query: StalkerCatalogGenreQuery
    ) => Promise<StalkerCatalogGenreText[] | null>;
    /**
     * One title of the local copy by its portal id, as the portal listed it;
     * `null` when the copy does not hold it.
     */
    dbGetStalkerCatalogItem: (
        playlistId: string,
        type: StalkerCatalogType,
        providerId: string
    ) => Promise<unknown>;
    onChannelChange?: (
        callback: (data: { direction: 'up' | 'down'; steps?: number }) => void
    ) => () => void;
    onRemoteControlCommand?: (
        callback: (data: ElectronBridgeRemoteControlCommand) => void
    ) => () => void;
    updateRemoteControlStatus?: (
        status: ElectronBridgeRemoteControlStatus
    ) => void;
    onPlayerError?: (
        callback: (data: ElectronBridgePlayerError) => void
    ) => void;
    getLocalIpAddresses: () => Promise<string[]>;
    onEpgProgress?: (
        callback: (data: ElectronBridgeEpgProgress) => void
    ) => void;
    onDbSaveContentProgress: (callback: (count: number) => void) => void;
    removeDbSaveContentProgress: () => void;
    onDbOperationEvent?: (
        callback: (data: ElectronBridgeDbOperationEvent) => void
    ) => () => void;
    dbDeleteAllPlaylists: (
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbCancelOperation: (operationId: string) => Promise<ElectronBridgeResult>;
    dbSavePlaybackPosition: (
        playlistId: string,
        data: ElectronBridgePlaybackPositionInput
    ) => Promise<ElectronBridgeResult>;
    dbGetPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: ElectronBridgePlaybackContentType
    ) => Promise<PlaybackPositionData | null>;
    dbGetSeriesPlaybackPositions: (
        playlistId: string,
        seriesXtreamId: number
    ) => Promise<PlaybackPositionData[]>;
    dbGetRecentPlaybackPositions: (
        playlistId: string,
        limit?: number
    ) => Promise<PlaybackPositionData[]>;
    dbGetAllPlaybackPositions: (
        playlistId: string
    ) => Promise<PlaybackPositionData[]>;
    dbReplaceAllPlaybackPositions: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) => Promise<ElectronBridgeResult>;
    dbClearAllPlaybackPositions: (
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbClearPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: ElectronBridgePlaybackContentType
    ) => Promise<ElectronBridgeResult>;
    dbSavePlaybackPositionsBatch: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) => Promise<ElectronBridgeResult>;
    dbClearPlaybackPositionsBatch: (
        playlistId: string,
        items: {
            contentXtreamId: number;
            contentType: ElectronBridgePlaybackContentType;
        }[]
    ) => Promise<ElectronBridgeResult>;
    onPlaybackPositionUpdate: (
        callback: (data: PlaybackPositionData) => void
    ) => () => void;
    requestExternalPlayerNext?: (
        sessionId: string,
        launchId: string
    ) => Promise<boolean>;
    requestExternalPlayerPrevious?: (
        sessionId: string,
        launchId: string
    ) => Promise<boolean>;
    setExternalPlayerNavigationState?: (
        sessionId: string,
        launchId: string,
        state: ExternalPlayerNavigationState
    ) => Promise<boolean>;
    onExternalPlayerNavigation?: (
        callback: (data: ExternalPlayerNavigationEvent) => void
    ) => () => void;
    onExternalPlayerSessionUpdate?: (
        callback: (data: ExternalPlayerSession) => void
    ) => () => void;
    onEmbeddedMpvSessionUpdate?: (
        callback: (data: EmbeddedMpvSession) => void
    ) => () => void;
    closeExternalPlayerSession: (
        sessionId: string,
        exact?: boolean
    ) => Promise<ExternalPlayerSession | null>;
    /** Sessions still open in the main process, e.g. after a page reload. */
    listExternalPlayerSessions?: () => Promise<ExternalPlayerSession[]>;
    getEmbeddedMpvSupport: () => Promise<EmbeddedMpvSupport>;
    prepareEmbeddedMpv?: () => Promise<EmbeddedMpvSupport>;
    createEmbeddedMpvSession: (
        bounds: EmbeddedMpvBounds,
        title?: string,
        initialVolume?: number,
        subtitlesOff?: boolean,
        /** Applied before the first frame, after the user's extra options. */
        picture?: PlayerPictureAdjustments
    ) => Promise<EmbeddedMpvSession>;
    loadEmbeddedMpvPlayback: (
        sessionId: string,
        playback: ResolvedPortalPlayback
    ) => Promise<void>;
    setEmbeddedMpvBounds: (
        sessionId: string,
        bounds: EmbeddedMpvBounds
    ) => Promise<void>;
    setEmbeddedMpvPaused: (
        sessionId: string,
        paused: boolean
    ) => Promise<EmbeddedMpvSession | null>;
    seekEmbeddedMpv: (
        sessionId: string,
        seconds: number
    ) => Promise<EmbeddedMpvSession | null>;
    /**
     * Relative seek by `deltaSeconds` (negative = backwards), resolved by mpv
     * against its own playback position. Keyboard and button steps must use
     * this instead of `seekEmbeddedMpv(position + delta)`: the renderer's
     * `positionSeconds` is a whole-second snapshot refreshed at most every
     * 500 ms and a seek reply does not carry the new position yet, so rapid
     * presses computed from it collapse onto one target. mpv merges queued
     * relative seeks instead, so presses accumulate.
     */
    seekEmbeddedMpvBy?: (
        sessionId: string,
        deltaSeconds: number
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvVolume: (
        sessionId: string,
        volume: number
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvAudioTrack: (
        sessionId: string,
        trackId: number
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvSubtitleTrack?: (
        sessionId: string,
        trackId: number
    ) => Promise<EmbeddedMpvSession | null>;
    /** Loads an external subtitle file (absolute path) via mpv `sub-add`. */
    addEmbeddedMpvSubtitle?: (
        sessionId: string,
        filePath: string
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvSubtitleDelay?: (
        sessionId: string,
        seconds: number
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvSubtitleStyle?: (
        sessionId: string,
        style: EmbeddedMpvSubtitleStyle
    ) => Promise<EmbeddedMpvSession | null>;
    /** Opens the main-process subtitle file dialog; null when cancelled. */
    selectEmbeddedMpvSubtitleFile?: () => Promise<string | null>;
    setEmbeddedMpvSpeed?: (
        sessionId: string,
        speed: number
    ) => Promise<EmbeddedMpvSession | null>;
    /** Live video equalizer values; see `PlayerPictureAdjustments`. */
    setEmbeddedMpvPictureAdjustments?: (
        sessionId: string,
        values: PlayerPictureAdjustments
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvVideoFit?: (
        sessionId: string,
        mode: 'original' | 'crop' | 'stretch'
    ) => Promise<EmbeddedMpvSession | null>;
    setEmbeddedMpvAspect?: (
        sessionId: string,
        aspect: string
    ) => Promise<EmbeddedMpvSession | null>;
    startEmbeddedMpvRecording?: (
        sessionId: string,
        options: EmbeddedMpvRecordingStartOptions
    ) => Promise<EmbeddedMpvSession | null>;
    stopEmbeddedMpvRecording?: (
        sessionId: string
    ) => Promise<EmbeddedMpvSession | null>;
    getEmbeddedMpvDefaultRecordingFolder?: () => Promise<string>;
    selectEmbeddedMpvRecordingFolder?: () => Promise<string | null>;
    disposeEmbeddedMpvSession: (
        sessionId: string
    ) => Promise<EmbeddedMpvSession | null>;
    /**
     * Frame-copy engine only: start/stop the preload frame pump that
     * uploads helper frames onto the renderer's
     * `<canvas data-embedded-mpv-frame>` element. Optional because older
     * preload builds do not ship the pump.
     */
    attachEmbeddedMpvFrameView?: (sessionId: string) => Promise<boolean>;
    detachEmbeddedMpvFrameView?: (sessionId?: string) => void;
    downloadsStart: (
        data: ElectronBridgeDownloadStartPayload
    ) => Promise<ElectronBridgeDownloadStartResult>;
    downloadsCancel: (downloadId: number) => Promise<ElectronBridgeErrorResult>;
    downloadsPause: (downloadId: number) => Promise<ElectronBridgeErrorResult>;
    downloadsResume: (
        downloadId: number,
        downloadFolder: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsRetry: (
        downloadId: number,
        downloadFolder: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsRedownloadMissing: (
        downloadId: number
    ) => Promise<ElectronBridgeDownloadRedownloadResult>;
    downloadsRemove: (downloadId: number) => Promise<DownloadRecoveryResult>;
    /** Settings → Storage: a finished movie or episode and its file. */
    downloadsDeleteWithFile: (
        downloadId: number
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsGetList: (playlistId?: string) => Promise<ElectronDownloadItem[]>;
    downloadsGet: (downloadId: number) => Promise<ElectronDownloadItem | null>;
    downloadsUpdateMetadata: (
        downloadId: number,
        metadataSnapshot: DownloadMetadataSnapshot
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsGetDefaultFolder: () => Promise<string>;
    downloadsSelectFolder: () => Promise<string | null>;
    downloadsRevealFile: (
        filePath: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsPlayFile: (filePath: string) => Promise<ElectronBridgeErrorResult>;
    downloadsClearCompleted: (
        playlistId?: string
    ) => Promise<DownloadRecoveryResult>;
    onDownloadsUpdate: (callback: () => void) => () => void;
    // Live-TV recordings surface. Optional: older Electron builds have no
    // recordings bridge, and `supportsRecordings` (not `supportsDownloads`)
    // gates every consumer.
    recordingsGetList?: (
        playlistId?: string
    ) => Promise<ElectronRecordingItem[]>;
    recordingsGet?: (
        recordingId: number
    ) => Promise<ElectronRecordingItem | null>;
    recordingsStop?: (
        recordingId: number
    ) => Promise<ElectronBridgeErrorResult>;
    recordingsRemove?: (
        recordingId: number
    ) => Promise<ElectronBridgeErrorResult>;
    recordingsUpdatePrograms?: (
        targetPath: string,
        programs: RecordingProgramSnapshot[]
    ) => Promise<ElectronBridgeErrorResult>;
    recordingsRevealFile?: (
        filePath: string
    ) => Promise<ElectronBridgeErrorResult>;
    recordingsPlayFile?: (
        filePath: string
    ) => Promise<ElectronBridgeErrorResult>;
    onRecordingsUpdate?: (callback: () => void) => () => void;
}
