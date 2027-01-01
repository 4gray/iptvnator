import { Source, ProviderClient } from '@iptvnator/tv/util';
import { ProviderTransport } from './transport';
import { XtreamProvider } from './xtream';
import { M3uProvider } from './m3u';
export * from './storage';
export * from './player';
export { ProviderTransport };
export { ProviderRequestError } from './transport';
export function createProvider(
    source: Source,
    transport: ProviderTransport
): ProviderClient {
    if (source.provider === 'xtream')
        return new XtreamProvider(source, transport);
    return new M3uProvider(source, transport);
}

export { TvMetadata, checkTmdbKey } from './tmdb';
export {
    findFilmographyTitle,
    type FilmographyMatch,
} from './filmography-search';
export { storedMediaPoster } from './stored-artwork';
export { findParentSeries } from './parent-series';

export * from './subtitles';
export * from './intro';
export * from './local-setup';
export { clearCatalogCache } from './catalog-cache';
