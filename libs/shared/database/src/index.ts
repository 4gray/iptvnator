/**
 * Shared Database module for IPTVnator
 * Provides Drizzle ORM schema and connection utilities for SQLite database
 */

export * from './lib/schema';
export * from './lib/connection';
export * from './lib/path-utils';
export * from './lib/connection-observer';
export * from './lib/epg-start-index';
export * from './lib/app-playlist';
export * from './lib/playlist-payloads-table';
export * from './lib/playlist-document-meta-table';
export * from './lib/m3u-search-index-table';
export * from './lib/stalker-catalog-table';
export * from './lib/stream-passports-table';
export { RECENTLY_VIEWED_CHRONOLOGY } from './lib/recent-history-order';
export * from './lib/hosted-pairing-reset';
