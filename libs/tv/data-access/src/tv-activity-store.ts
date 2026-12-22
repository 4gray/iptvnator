import { IndexedDbSyncRecordStore } from '@iptvnator/services/sync-support';
import {
    activityAddressKey,
    assertActivityLocalRecord,
    parseActivityAddress,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
    type ActivityPendingOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivityReadConsent } from '@iptvnator/tv/util';
import { validateActivityState } from './server-activity';

/** One exact TV library/profile/consent namespace; obsolete consent cannot
 * obstruct a new outbox or be replayed under its generation. */
export function tvActivityStore(
    consent: ActivityReadConsent
): ActivityLocalStore {
    const verify = (address: ActivityAddress) => {
        const parsed = parseActivityAddress(address);
        if (
            parsed.instanceId !== consent.instanceId ||
            parsed.scope !== consent.scope
        )
            throw new Error('Activity record belongs to another profile.');
        return parsed;
    };
    const owned = (address: ActivityAddress) =>
        address.instanceId === consent.instanceId &&
        address.scope === consent.scope;
    const store = new IndexedDbSyncRecordStore<
        ActivityAddress,
        ActivityLocalRecord,
        ActivityPendingOperation
    >(consent.instanceId, {
        databasePrefix:
            'iptvnator-tv-activity-v1:' +
            JSON.stringify([consent.url, consent.scope, consent.generation]),
        label: 'TV activity',
        addressKey: (address) => activityAddressKey(verify(address)),
        assertRecord: (address, record) => {
            verify(address);
            assertActivityLocalRecord(address, record);
            validateActivityState(record.state);
            if (record.conflict) validateActivityState(record.conflict);
            if (
                record.pending.some(
                    (intent) =>
                        !owned(intent.address) ||
                        intent.consentGeneration !== consent.generation
                )
            )
                throw new Error('Activity outbox belongs to another consent.');
        },
    });
    return {
        read: (address) => store.read(verify(address)),
        mutate: (address, change) => store.mutate(verify(address), change),
        entries: async (sourceId) =>
            (await store.entries(sourceId)).filter((entry) =>
                owned(entry.address)
            ),
        pending: async () =>
            (await store.pending()).filter(
                (intent) =>
                    owned(intent.address) &&
                    intent.consentGeneration === consent.generation
            ),
    };
}
