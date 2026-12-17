// Internals of services that @iptvnator/shared/sync builds on.
// Kept off the main barrel, which ships in the initial bundle.
export {
    scopeRefusalOf,
    type ScopeRefusal,
} from './lib/profiles/scope-refusal';
export { IndexedDbSyncRecordStore } from './lib/source-sync/indexeddb-sync-record-store';
