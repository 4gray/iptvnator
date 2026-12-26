export * from './lib/account-info/account-info.interface';
export * from './lib/data-sources';
export * from './lib/services';
// The store and its feature slices are `@iptvnator/portal/xtream/data-access/store`
// (see the Stalker `store.ts` entry for why).
export * from './lib/with-favorites.feature';
export * from './lib/content-metadata-backfill';
export * from './lib/xtream-content-metadata.util';
export * from './lib/xtream-state';
export { createXtreamChannelIdentifier } from './lib/stores/features/xtream-channel-visibility';

// Keep VOD recovery out of the startup bundle with the details request.
export const loadXtreamVodDetailsRequest = () =>
    import('./lib/stores/xtream-details-request');

export const loadXtreamRecentOperations = () =>
    import('./lib/xtream-recent-operations');
