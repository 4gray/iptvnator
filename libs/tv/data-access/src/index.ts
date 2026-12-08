import { Source, ProviderClient } from '@iptvnator/tv/util';
import { ProviderTransport } from './transport';
import type { ProviderGateway } from './gateway';
import { catalogFingerprint } from './catalog-cache';
import { defaultCatalogCache } from './catalog-store';
import { XtreamProvider } from './xtream';
import { StalkerProvider } from './stalker';
import { M3uProvider } from './m3u';
export * from './storage';
export * from './player';
export { ProviderTransport };
export {
    CATALOG_REFRESH_MS,
    InvalidCatalogError,
    ResidentLists,
    catalogFingerprint,
    pruneCatalogs,
    type CatalogCache,
    type CatalogEntry,
    type CatalogStore,
} from './catalog-cache';
export { CatalogLists } from './catalog-lists';
export { IndexedDbCatalogStore, pruneStoredCatalogs } from './catalog-store';
export { describeError, exceedsSizeLimit, failureOf } from './failure-reason';
export {
    isTvLogEntry,
    startTvLog,
    TV_LOG_LIMIT,
    TvLog,
    tvLog,
    type TvLogEntry,
    type TvLogLevel,
} from './tv-log';
export { LoggedGateway } from './logged-gateway';
export { readDeviceServiceLog } from './device-log';
export { XtreamAccountError } from '@iptvnator/portal/xtream/client';
export {
    PROVIDER_CLIENT_TIMEOUT_MS,
    ProviderRequestError,
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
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
    type DeviceService,
    type DeviceServiceLocator,
} from './device-service';
export {
    createProviderGateway,
    deviceServiceLocator,
    loggedProviderGateway,
    providerGatewayMode,
    type ProviderGatewayMode,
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

export { StalkerSession } from './stalker-session';
export { stalkerEpisodes } from './stalker-series';
export { probeDirect } from './direct-probe';
export { TvMetadata, checkTmdbKey } from './tmdb';
export {
    findFilmographyTitle,
    type FilmographyMatch,
} from './filmography-search';
export * from './backend';
export * from './pairing';
export { storedMediaPoster } from './stored-artwork';
export { findParentSeries } from './parent-series';

export * from './library';
export * from './library-sources';
export * from './favorites-projection';
export * from './favorites-refs';
export * from './favorites-sync';
export * from './favorites-scope';
export * from './favorites-server';
export * from './favorites-import';

export { hydrateStalkerFavorite } from './favorites-stalker';
