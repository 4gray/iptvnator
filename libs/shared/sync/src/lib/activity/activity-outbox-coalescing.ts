import type {
    ActivityOperation,
    ActivityPendingOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivitySyncClient } from './activity-sync-client';

type Foreign = (intent: ActivityPendingOperation) => boolean;

/**
 * Temporary rollback kill switch for the bounded outbox. Set
 * `localStorage['activity-sync:outbox-coalescing'] = 'off'` to queue every
 * checkpoint again and skip the one-time compaction. Scheduled for removal
 * within two releases.
 */
export const ACTIVITY_OUTBOX_COALESCING_KILL_SWITCH_KEY =
    'activity-sync:outbox-coalescing';

function isActivityOutboxCoalescingEnabled(): boolean {
    try {
        return (
            typeof localStorage === 'undefined' ||
            localStorage.getItem(ACTIVITY_OUTBOX_COALESCING_KILL_SWITCH_KEY) !==
                'off'
        );
    } catch {
        return true;
    }
}

/** Mirrors the reducer: a checkpoint at 90% or later marks the item watched for good. */
function completes(
    operation: Extract<ActivityOperation, { kind: 'checkpoint' }>
): boolean {
    const { positionSeconds, durationSeconds } = operation.resume;
    return (
        !!durationSeconds &&
        Math.round((positionSeconds / durationSeconds) * 100) >= 90
    );
}

/**
 * A later checkpoint of the same playback makes the queued one redundant: the
 * server keeps only the last resume point. It may not erase an automatic
 * watched mark, cross a consent or ownership change, or take over an intent
 * another window is delivering.
 */
function supersedes(
    queued: ActivityPendingOperation,
    next: ActivityPendingOperation,
    foreign: Foreign
): boolean {
    const a = queued.operation;
    const b = next.operation;
    return (
        a.kind === 'checkpoint' &&
        b.kind === 'checkpoint' &&
        a.sessionId === b.sessionId &&
        a.deviceId === b.deviceId &&
        a.generation === b.generation &&
        a.sequence < b.sequence &&
        queued.consentGeneration === next.consentGeneration &&
        !foreign(queued) &&
        (!completes(a) || completes(b))
    );
}

/**
 * Queues an intent, replacing the checkpoint it supersedes. The head is never
 * replaced: a delivery may already hold it. Begin, reset, mark and import
 * intents keep their place, so their order survives.
 */
export function queueActivityIntent(
    pending: ActivityPendingOperation[],
    next: ActivityPendingOperation,
    foreign: Foreign
): { pending: ActivityPendingOperation[]; replaced?: string } {
    const tail = pending.length - 1;
    if (
        tail >= 1 &&
        isActivityOutboxCoalescingEnabled() &&
        supersedes(pending[tail], next, foreign)
    )
        return {
            pending: [...pending.slice(0, tail), next],
            replaced: pending[tail].operation.operationId,
        };
    return { pending: [...pending, next] };
}

/**
 * Applies the queueing rule to a queue recorded before checkpoints were
 * coalesced. Every queued operation advances the server revision by one, so
 * each dropped checkpoint lowers the revision later commands expect and the
 * optimistic local revision. A queue whose revisions do not form that chain is
 * left as recorded.
 */
export function compactActivityOutbox(
    pending: ActivityPendingOperation[],
    foreign: Foreign,
    revision: number
): {
    pending: ActivityPendingOperation[];
    removed: string[];
    revision: number;
} {
    let compact: ActivityPendingOperation[] = [];
    const removed: string[] = [];
    let expected: number | undefined;
    let chained = true;
    for (const intent of pending) {
        let next = intent;
        const operation = intent.operation;
        if (operation.kind === 'checkpoint') {
            if (expected !== undefined) expected++;
        } else {
            const shifted = operation.expectedRevision - removed.length;
            chained &&=
                shifted >= 0 &&
                (expected === undefined ||
                    expected === operation.expectedRevision);
            expected = operation.expectedRevision + 1;
            if (removed.length)
                next = {
                    ...intent,
                    operation: { ...operation, expectedRevision: shifted },
                };
        }
        const queued = queueActivityIntent(compact, next, foreign);
        compact = queued.pending;
        if (queued.replaced) removed.push(queued.replaced);
    }
    chained &&=
        revision >= removed.length &&
        (expected === undefined || expected === revision);
    return removed.length && chained
        ? { pending: compact, removed, revision: revision - removed.length }
        : { pending, removed: [], revision };
}

/** One pass per client: an offline device may hold thousands of redundant checkpoints. */
export async function compactActivityOutboxes(
    client: ActivitySyncClient
): Promise<void> {
    if (!isActivityOutboxCoalescingEnabled()) return;
    const foreign: Foreign = (intent) => client.delivery.foreign(intent);
    for (const source of client.contexts.keys())
        for (const entry of await client.store.entries(source)) {
            if (
                !compactActivityOutbox(
                    entry.record.pending,
                    foreign,
                    entry.record.state.revision
                ).removed.length
            )
                continue;
            let removed: string[] = [];
            await client.store.mutate(entry.address, (current) => {
                removed = [];
                if (!current) throw new Error('Activity outbox disappeared');
                const compact = compactActivityOutbox(
                    current.pending,
                    foreign,
                    current.state.revision
                );
                if (!compact.removed.length) return current;
                removed = compact.removed;
                return {
                    ...current,
                    state: { ...current.state, revision: compact.revision },
                    pending: compact.pending,
                };
            });
            for (const id of removed) client.delivery.settled(id);
        }
}
