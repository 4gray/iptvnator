import {
    activityAddressKey,
    assertActivityLocalRecord,
    assertActivityToken,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
    type ActivityPendingOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import { IndexedDbSyncRecordStore } from '../source-sync/indexeddb-sync-record-store';

/** Separate opt-in DB; never upgrades, reads or migrates the source/legacy activity DBs. */
export class IndexedDbActivityLocalStore
    extends IndexedDbSyncRecordStore<
        ActivityAddress,
        ActivityLocalRecord,
        ActivityPendingOperation
    >
    implements ActivityLocalStore
{
    constructor(instanceId: string) {
        assertActivityToken(instanceId);
        super(instanceId, {
            databasePrefix: 'iptvnator-activity-v1',
            label: 'Activity',
            addressKey: activityAddressKey,
            assertRecord: assertActivityLocalRecord,
        });
    }
}
