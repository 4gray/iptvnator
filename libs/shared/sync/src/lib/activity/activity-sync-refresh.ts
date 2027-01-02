import {
    activityAddressKey,
    type ActivityListResponse,
    type ActivityAddress,
    type ActivityLocalRecord,
} from '@iptvnator/shared/interfaces/activity-sync';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { ActivitySupersededError } from './activity-action-fence';
import { projectActivity } from './activity-projection';
import type { ActivitySyncClient } from './activity-sync-client';

/** A queued intent or an equal revision wins: the latter may omit a locally acknowledged capture time. */
function keepsLocalActivity(
    record: ActivityLocalRecord | undefined,
    serverRevision: number
): boolean {
    return (
        !!record &&
        (record.pending.length > 0 || record.state.revision >= serverRevision)
    );
}

function receiveActivityRecord(
    client: ActivitySyncClient,
    address: ActivityAddress,
    change: (record: ActivityLocalRecord | null) => ActivityLocalRecord
) {
    return (client.store.receive ?? client.store.mutate).call(
        client.store,
        address,
        change
    );
}
function observeVerifiedActivity(
    client: ActivitySyncClient,
    entry: ActivityListResponse['entries'][number]
) {
    client.store.observeReceive?.(entry.address, {
        state: entry.state,
        position: projectActivity(
            entry.address,
            entry.state,
            client.alias(entry.address)
        ),
        pending: [],
    });
}

async function beginActivityRefresh(
    client: ActivitySyncClient,
    sourceId: string
) {
    await client.store.beginReceive?.(sourceId);
}

async function completeActivityRefresh(
    client: ActivitySyncClient,
    sourceId: string
) {
    await client.store.finishReceive?.(sourceId);
    client.completeRefreshes.add(sourceId);
}

/** Pulls the server's listing; only entries the server is ahead on touch the store. */
export async function refreshActivity(
    this: ActivitySyncClient,
    sourceId: string
): Promise<void> {
    this.completeRefreshes.delete(sourceId);
    if (!this.options.consent()) return;
    let applied = false;
    let announced = false;
    try {
        const known = this.contexts.get(sourceId)?.sourceIncarnation;
        const context = await this.readContext(sourceId);
        // Another account or endpoint changes which records are projected,
        // even when its listing is empty.
        if (known !== context.sourceIncarnation) applied = true;
        // One listing answers "is the server ahead?" for every entry, so an
        // idle poll costs no per-entry read or write.
        const local = new Map(
            (await this.store.entries(sourceId)).map((entry) => [
                activityAddressKey(entry.address),
                entry.record,
            ])
        );
        await beginActivityRefresh(this, sourceId);
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
            const page = (await this.request({
                operation: 'activity-list',
                id: sourceId,
                cursor,
                ...(this.scope === DEFAULT_PERSONAL_SCOPE
                    ? {}
                    : { scope: this.scope }),
            })) as ActivityListResponse;
            for (const entry of page.entries) {
                if (
                    entry.address.instanceId !== this.options.instanceId ||
                    entry.address.scope !== this.scope ||
                    entry.address.sourceId !== sourceId ||
                    entry.address.sourceIncarnation !==
                        context.sourceIncarnation
                )
                    throw new Error('Activity scope mismatch');
                observeVerifiedActivity(this, entry);
                if (
                    keepsLocalActivity(
                        local.get(activityAddressKey(entry.address)),
                        entry.state.revision
                    )
                )
                    continue;
                let replaced = false;
                await receiveActivityRecord(this, entry.address, (current) => {
                    replaced = false;
                    if (
                        current &&
                        keepsLocalActivity(current, entry.state.revision)
                    )
                        return current;
                    replaced = true;
                    return {
                        state: entry.state,
                        position: projectActivity(
                            entry.address,
                            entry.state,
                            this.alias(entry.address)
                        ),
                        pending: [],
                    };
                });
                applied ||= replaced;
            }
            cursor = page.cursor;
            if (cursor && seen.has(cursor))
                throw new Error('Activity cursor repeated');
            if (cursor) seen.add(cursor);
        } while (cursor);
        await completeActivityRefresh(this, sourceId);
        announced = true;
        if (applied) this.options.changed();
        await this.flush();
    } catch (error) {
        // Pages committed before the failure are current on the next pull,
        // which would then have nothing left to announce.
        if (applied && !announced) this.options.changed();
        if (error instanceof ActivitySupersededError) return;
        this.options.status('offline');
    }
}
