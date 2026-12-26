import type { ActivityApplyResult } from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivitySyncClient } from './activity-sync-client';
import { commitActivityDelivery } from './activity-delivery-response';
import { compactActivityOutboxes } from './activity-outbox-coalescing';
import {
    ActivityRequestError,
    parkRefusedActivity,
} from './activity-scope-refusal';

export async function sendPendingActivity(
    this: ActivitySyncClient
): Promise<void> {
    // Storage trouble here must not read as a server outage; the next pass retries.
    this.outboxCompaction ??= compactActivityOutboxes(this).catch(() => {
        this.outboxCompaction = undefined;
    });
    await this.outboxCompaction;
    try {
        let conflict = false;
        // An idle pass leaves the store untouched and has nothing to announce.
        let attempted = false;
        // Scopes the server refused this pass; their queues wait without blocking the others,
        // and are not asked again this pass (the refusal is about the whole scope).
        const refused = new Map<
            string,
            NonNullable<ActivityRequestError['refusal']>
        >();
        for (const source of this.contexts.keys()) {
            for (const entry of await this.store.entries(source)) {
                if (
                    entry.address.instanceId !== this.options.instanceId ||
                    refused.get(entry.address.scope) === 'profile_missing' ||
                    entry.address.sourceIncarnation !==
                        this.contexts.get(source)?.sourceIncarnation
                )
                    continue;
                let record = entry.record;
                let rebases = 0;
                while (record.pending.length && !record.conflict) {
                    const candidate = record.pending[0];
                    if (candidate.consentGeneration !== this.options.consent())
                        break;
                    attempted = true;
                    this.options.status('pending');
                    const claim = await this.delivery.claim(
                        entry.address,
                        candidate.operation.operationId
                    );
                    if (!claim.record) break;
                    record = claim.record;
                    if (!claim.allowed) {
                        if (
                            record.pending[0]?.operation.operationId !==
                            candidate.operation.operationId
                        )
                            continue;
                        break;
                    }
                    const next = record.pending[0];
                    if (next.consentGeneration !== this.options.consent())
                        break;
                    const known = refused.get(entry.address.scope);
                    if (known) {
                        await parkRefusedActivity(this, entry.address, known);
                        break;
                    }
                    let result: ActivityApplyResult;
                    try {
                        result = (await this.request({
                            operation: 'activity-apply',
                            activity: {
                                address: next.address,
                                operation: next.operation,
                            },
                        })) as ActivityApplyResult;
                    } catch (error) {
                        if (!(error instanceof ActivityRequestError))
                            throw error;
                        if (!error.refusal) throw error;
                        refused.set(entry.address.scope, error.refusal);
                        await parkRefusedActivity(
                            this,
                            entry.address,
                            error.refusal
                        );
                        break;
                    }
                    const response = await commitActivityDelivery(
                        this,
                        entry.address,
                        next,
                        result,
                        rebases
                    );
                    record = response.record;
                    if (response.rebased) rebases++;
                }
                if (record.conflict) {
                    conflict = true;
                    for (const intent of record.pending)
                        this.delivery.settled(intent.operation.operationId);
                    this.options.status('conflict');
                }
            }
        }
        if (attempted) this.options.changed();
        const activePending = (await this.store.pending()).some(
            (intent) =>
                !refused.has(intent.address.scope) &&
                intent.consentGeneration === this.options.consent() &&
                intent.address.instanceId === this.options.instanceId &&
                intent.address.sourceIncarnation ===
                    this.contexts.get(intent.address.sourceId)
                        ?.sourceIncarnation
        );
        if (!conflict && !activePending) this.options.status('ready');
    } catch {
        await this.delivery.release();
        this.options.status('offline');
    }
}
