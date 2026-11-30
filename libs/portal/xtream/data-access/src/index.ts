export * from './lib/account-info/account-info.interface';
export * from './lib/data-sources';
export * from './lib/services';
export * from './lib/stores';
export * from './lib/with-favorites.feature';
export {
    withRecentItems,
    loadXtreamRecentOperations,
} from './lib/with-recent-items';
export type { NativeXtreamMovieIdentity } from './lib/data-sources/native-xtream-movie-identity';
export * from './lib/xtream-content-metadata.util';
export * from './lib/xtream-state';

// Keep VOD recovery out of the startup bundle with the details request.
export const loadXtreamVodDetailsRequest = () =>
    import('./lib/stores/xtream-details-request');
export const loadNativeXtreamMovieIdentity = () =>
    import('./lib/data-sources/native-xtream-movie-identity');
