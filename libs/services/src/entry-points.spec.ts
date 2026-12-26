import * as serverStorageSupport from './server-storage-support';
import * as syncSupport from './sync-support';
import * as testing from './testing';

// The record store is covered in real Chromium (indexeddb-favorites-local.spec).
// Loading it here too would merge a second, jsdom-instrumented copy of it.
jest.mock('./lib/source-sync/indexeddb-sync-record-store', () => ({
    IndexedDbSyncRecordStore: class IndexedDbSyncRecordStore {},
}));

// The entries other libraries build on must keep exporting what they use.
describe('services entry points', () => {
    it('exposes the server storage support', () => {
        expect(serverStorageSupport.PwaXtreamRestoreProgress).toBeDefined();
        expect(typeof serverStorageSupport.applyExplicitRestoreListEdits).toBe(
            'function'
        );
        expect(serverStorageSupport.XTREAM_RESTORE_RECEIPTS).toBeDefined();
    });

    it('exposes the sync support', () => {
        expect(typeof syncSupport.scopeRefusalOf).toBe('function');
        expect(syncSupport.IndexedDbSyncRecordStore).toBeDefined();
    });

    it('exposes the test helpers', () => {
        expect(typeof testing.createPlaylistBackupService).toBe('function');
    });
});
