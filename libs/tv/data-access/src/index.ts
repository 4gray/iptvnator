import { Source, ProviderClient } from '@iptvnator/tv/util';
import { ProviderTransport } from './transport';
import type { ProviderGateway } from './gateway';
import { XtreamProvider } from './xtream';
import { StalkerProvider } from './stalker';
import { M3uProvider } from './m3u';
export * from './storage';
export * from './player';
export { ProviderTransport };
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
    providerGatewayMode,
    type ProviderGatewayMode,
} from './provider-gateway';
export function createProvider(
    source: Source,
    transport: ProviderGateway,
    save: (s: Source) => Promise<void>
): ProviderClient {
    if (source.provider === 'xtream')
        return new XtreamProvider(source, transport);
    if (source.provider === 'stalker')
        return new StalkerProvider(source, transport, save);
    return new M3uProvider(source, transport);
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
