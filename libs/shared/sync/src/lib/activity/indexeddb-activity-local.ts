import {
    activityAddressKey,
    assertActivityLocalRecord,
    assertActivityToken,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
    type ActivityPendingOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import { IndexedDbSyncRecordStore } from '@iptvnator/services/sync-support';

/** Optional client-owned isolation for a browser which binds its records to
 * a library address, personal scope and independently revocable consent. */
export interface ActivityLocalNamespace {
    namespace: string;
    assertAddress?(address: ActivityAddress): void;
    assertRecord?(address: ActivityAddress, record: ActivityLocalRecord): void;
}

/** Separate opt-in DB; never upgrades, reads or migrates the source/legacy activity DBs. */
export class IndexedDbActivityLocalStore
    extends IndexedDbSyncRecordStore<
        ActivityAddress,
        ActivityLocalRecord,
        ActivityPendingOperation
    >
    implements ActivityLocalStore
{
    constructor(instanceId: string, binding?: ActivityLocalNamespace) {
        assertActivityToken(instanceId);
        if (binding) assertActivityToken(binding.namespace);
        super(instanceId, {
            databasePrefix: binding
                ? 'iptvnator-activity-v1-namespaced:' + binding.namespace
                : 'iptvnator-activity-v1',
            label: 'Activity',
            addressKey: (address) => {
                binding?.assertAddress?.(address);
                return activityAddressKey(address);
            },
            assertRecord: (address, record) => {
                binding?.assertAddress?.(address);
                assertActivityLocalRecord(address, record);
                binding?.assertRecord?.(address, record);
            },
        });
    }
}
