import { IndexedDbActivityLocalStore } from '@iptvnator/shared/sync/activity';
import {
    parseActivityAddress,
    type ActivityAddress,
    type ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivityReadConsent } from '@iptvnator/tv/util';
import { validateActivityState } from './server-activity';
import { nativeOutbox } from './native-personal-outbox';
import { NativeActivityOutbox } from './native-activity-outbox';

/** One exact TV library/profile/consent namespace; obsolete consent cannot
 * obstruct a new outbox or be replayed under its generation. */
export function tvActivityStore(
    consent: ActivityReadConsent
): ActivityLocalStore {
    const outbox = nativeOutbox();
    if (outbox) return new NativeActivityOutbox(outbox, consent);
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
    const store = new IndexedDbActivityLocalStore(consent.instanceId, {
        namespace:
            'tv:' +
            JSON.stringify([consent.url, consent.scope, consent.generation]),
        assertAddress: verify,
        assertRecord: (_address, record) => {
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
