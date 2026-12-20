import {
    activityAddressKey,
    type ActivityAddress,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { ScopeRefusal } from '@iptvnator/services/sync-support';
import type { ActivitySyncClient } from './activity-sync-client';

/** A failed activity request; `refusal` is set when the server refused the profile scope itself. */
export class ActivityRequestError extends Error {
    constructor(readonly refusal: ScopeRefusal | null = null) {
        super('Activity request failed');
    }
}

/**
 * One scope's refusal never stops the others. A deleted profile's queue is
 * dropped with it; a switched-off scope keeps its queue, released for a later
 * pass.
 */
export async function parkRefusedActivity(
    client: ActivitySyncClient,
    address: ActivityAddress,
    refusal: ScopeRefusal
): Promise<void> {
    if (refusal === 'profile_missing') {
        await dropMissingActivityScope(client, address.scope);
        return;
    }
    await client.store.mutate(address, (current) => {
        if (!current) throw new Error('Activity outbox disappeared');
        return {
            ...current,
            pending: current.pending.map((intent) => {
                const released = { ...intent };
                delete released.deliveryLease;
                return released;
            }),
        };
    });
}

/** Retired and conflicted queues belong to the deleted profile too. */
export async function dropMissingActivityScope(
    client: ActivitySyncClient,
    scope: PersonalScope
): Promise<void> {
    const addresses = new Map<string, ActivityAddress>();
    for (const { address } of await client.store.pending())
        if (
            address.instanceId === client.options.instanceId &&
            address.scope === scope
        )
            addresses.set(activityAddressKey(address), address);
    for (const address of addresses.values()) {
        const dropped: string[] = [];
        await client.store.mutate(address, (current) => {
            if (!current) throw new Error('Activity outbox disappeared');
            dropped.length = 0;
            for (const { operation } of current.pending)
                dropped.push(operation.operationId);
            return { ...current, pending: [] };
        });
        for (const id of dropped) client.delivery.settled(id);
    }
}
