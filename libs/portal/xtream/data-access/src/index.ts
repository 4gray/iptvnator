export * from './lib/account-info/account-info.interface';
export * from './lib/data-sources';
export * from './lib/services';
export * from './lib/stores';
export * from './lib/with-favorites.feature';
export { withRecentItems } from './lib/with-recent-items';
export * from './lib/content-metadata-backfill';
export * from './lib/xtream-content-metadata.util';
export type { NativeXtreamFavoriteLookup } from './lib/data-sources/native-xtream-favorite-lookup';
export * from './lib/xtream-state';

// Keep VOD recovery out of the startup bundle with the details request.
export const loadXtreamVodDetailsRequest = () =>
    import('./lib/stores/xtream-details-request');
export const loadNativeXtreamFavoriteLookup = () =>
    import('./lib/data-sources/native-xtream-favorite-lookup');
