import { ServerCatalogueLibrary } from './server-catalogue-library';
import { ServerCatalogProvider } from './server-catalog-provider';
import { Source, ProviderClient, UserData } from '@iptvnator/tv/util';
import { ProviderTransport } from './transport';
import type { ProviderGateway } from './gateway';
import { catalogFingerprint } from './catalog-cache';
import { defaultCatalogCache } from './catalog-store';
import { XtreamProvider } from './xtream';
import { StalkerProvider } from './stalker';
import { M3uProvider } from './m3u';
export { tvLibraryReadOptimizations } from './library-read-optimizations';
export * from './storage';
export * from './player';
export { fileSubtitles, subtitleEvent } from './avplay-session';
export { restoreSubtitleLanguage } from './avplay-subtitle-options';
export {
    avplayForLive,
    installAvplay,
    samsungFilePlayer,
} from './avplay-video';
export { ProviderTransport };
export {
    CATALOG_REFRESH_MS,
    InvalidCatalogError,
    ResidentLists,
    catalogFingerprint,
    pruneCatalogs,
    type CatalogEntry,
    type CatalogStore,
} from './catalog-cache';
export { IndexedDbCatalogStore, pruneStoredCatalogs } from './catalog-store';
export { describeError, exceedsSizeLimit, failureOf } from './failure-reason';
export {
    startTvLog,
    TV_LOG_LIMIT,
    TvLog,
    tvLog,
    type TvLogEntry,
} from './tv-log';
export { LoggedGateway } from './logged-gateway';
export { readDeviceServiceLog } from './device-log';
export { XtreamAccountError } from '@iptvnator/portal/xtream/client';
export {
    ProviderRequestError,
    ProviderUnavailableError,
    type ProviderGateway,
} from './gateway';
export {
    DirectProviderTransport,
    STALKER_NEEDS_SERVER,
} from './direct-transport';
export {
    DEVICE_SERVICE_UNAVAILABLE,
    DeviceServiceTransport,
    webOsDeviceServiceUri,
    WebOsDeviceService,
} from './device-service';
export {
    createProviderGateway,
    deviceServiceLocator,
    loggedProviderGateway,
    providerGatewayMode,
} from './provider-gateway';
export function createProvider(
    source: Source,
    transport: ProviderGateway,
    save: (s: Source) => Promise<void>,
    /** Defaults to the TV's stored lists where IndexedDB is available. */
    cache = defaultCatalogCache()
): ProviderClient {
    // Only the opened source's whole lists stay in memory, whatever its provider.
    cache?.resident.retain(new Map([[source.id, catalogFingerprint(source)]]));
    if (source.provider === 'xtream')
        return new XtreamProvider(source, transport, cache);
    if (source.provider === 'stalker')
        return new StalkerProvider(source, transport, save);
    return new M3uProvider(source, transport, cache);
}

export function createBrowsingProvider(
    source: Source,
    transport: ProviderGateway,
    data: Pick<UserData, 'library'>,
    save: (s: Source) => Promise<void>
): ProviderClient {
    if (
        source.searchBrowsing !== 'server' ||
        source.provider !== 'xtream' ||
        !source.libraryId
    )
        return createProvider(source, transport, save);
    const cache = defaultCatalogCache();
    cache?.resident.retain(new Map());
    const settings = data.library;
    return new ServerCatalogProvider(
        source,
        new XtreamProvider(source, transport, cache),
        settings &&
            new ServerCatalogueLibrary(
                settings.url,
                settings.token,
                settings.instanceId,
                settings.access
            )
    );
}
export { verifyCatalogueSource } from './server-catalog-provider';
export { StalkerSession } from './stalker-session';
export { stalkerEpisodes } from './stalker-series';
export { probeDirect } from './direct-probe';
export { TvMetadata, checkTmdbKey, tmdbTitleQuery } from './tmdb';
export {
    findFilmographyTitle,
    type FilmographyMatch,
} from './filmography-search';
export * from './backend';
export * from './pairing';
export { storedMediaPoster } from './stored-artwork';
export { findParentSeries } from './parent-series';

export * from './device-pairing';
export * from './library';
export * from './library-sources';
export * from './favorites-projection';
export * from './favorites-refs';
export * from './favorites-sync';
export * from './favorites-scope';
export * from './favorites-server';
export * from './favorites-import';

export { hydrateStalkerFavorite } from './favorites-stalker';
export { ProfileRuntime, ProfileCheckpointError } from './profile-runtime';
export type { PlayerSaveScope } from './player-save-scope';

export * from './server-activity';
export * from './activity-projection';

export * from './tv-activity-writer';
export { TvActivityTransport } from './tv-activity-transport';
export * from './tv-activity-position';
export * from './tv-activity-store';
export * from './activity-episode-identity';

export * from './server-history';
export * from './history-projection';

export * from './tv-history-store';
export * from './tv-history-writer';
export { TvHistoryTransport } from './tv-history-transport';

export { ServerCatalogueLibrary } from './server-catalogue-library';
export {
    catalogueArtwork,
    catalogueArtworkEnabled,
    safeCataloguePoster,
} from './catalogue-artwork';
export { checkpointFingerprint } from './playback-journal';

export { libraryFetch } from './native-library-fetch';
export {
    nativeFreshStateStore,
    FRESH_STATE_KEY,
    FRESH_STATE_LIMIT,
} from './db8-server-state-store';
export {
    nativePersonalOutboxStore,
    PERSONAL_OUTBOX_KEY,
    PERSONAL_OUTBOX_LIMIT,
} from './db8-personal-outbox-store';
export {
    createNativeFavoriteView,
    NativeFavoriteView,
} from './native-favorite-view';
export {
    createFreshStateDatabase,
    freshClientStateDatabase,
} from './fresh-client-state-db';

export {
    authorizeTv,
    reauthorizeCloudflareTv,
    TvPairingExpiredError,
} from './cloudflare-tv-enrollment';
export {
    accessFor,
    CloudflareRenewalError,
    libraryCredentialKey,
    subscribeAccessRenewal,
    validateAccess,
} from './cloudflare-access-session';

export {
    nativeTrackLists,
    nativeTrackOptions,
    type TrackOption,
} from './native-media-tracks';

export { NativeLiveStall } from './native-live-stall';

export { CategorySelectionLibrary } from './category-selection-library';
export {
    MediaTracks,
    nameTracks,
    sourceTracks,
    SUBTITLE_DELAY_STEP_MS,
} from './media-tracks';
export { subtitleChoices, type SubtitleSetting } from './subtitle-style';
export { mediaTrackOptions } from './media-track-options';

export { receivePersonalState } from './personal-state-receive';
export {
    activityResumePreviews,
    filterSupersededSeriesResumes,
    carryVerifiedResumeMappings,
    findActivityPreview,
    observeActivityEpisodes,
} from './activity-visible-resume';
export {
    ActivityResumeLibrary,
    readResumePage,
    visibleResumeEntries,
    filterResumeEntries,
    verifyResumePage,
    type ResumePreviewPage,
} from './activity-resume-preview';

export * from './server-profile-sync';
export {
    ResumeSourceWarmup,
    warmableResumeSource,
} from './resume-source-warmup';

export {
    chooseResumePrefetch,
    validResumePrefetchGrant,
} from './resume-prefetch-grant';
export type { ResumePrefetchEligibility } from './resume-prefetch-eligibility';
export {
    ResumePrefetch,
    type ResumePrefetchContext,
} from './resume-prefetch-transport';

export { ResumeArtworkMemory } from './resume-prefetch-artwork';
export {
    resumePrefetchTrace,
    resumePrefetchTracing,
} from './resume-prefetch-trace';

export { ResumeArtworkReferenceCache } from './resume-artwork-reference-cache';
export { warmResumePrefetchArtwork } from './resume-prefetch-artwork';
export { rememberAuthenticatedPrefetchList } from './prefetch-profile-list';
export { markUserDataOwner } from './profile-runtime-owner';
