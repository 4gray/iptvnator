import { latestFavoriteBase } from './favorites-client-state';
import {
    assertFavoriteState,
    type FavoritePending,
    type FavoriteResult,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { FavoritesSyncClient } from './favorites-sync-client';
import {
    FavoriteRequestError,
    FavoriteSupersededError,
} from './favorites-sync-errors';
export async function refreshFavoriteSources(
    client: FavoritesSyncClient,
    sourceIds: string[]
): Promise<void> {
    const ids = new Set(sourceIds);
    for (const id of client.contexts.keys())
        if (!ids.has(id)) client.forget(id);
    for (const id of ids) await client.refresh(id, false);
    await client.flush();
}

export async function deliverFavorites(
    this: FavoritesSyncClient
): Promise<void> {
    const generation = this.generation();
    const refused = new Set<string>();
    let failure: { error: unknown } | undefined;
    let delivered = false;
    for (const intent of await this.store.pending()) {
        this.current(generation);
        if (
            refused.has(intent.address.scope) ||
            !deliverable(this, intent, generation)
        )
            continue;
        const before = await this.store.read(intent.address);
        if (
            before?.conflict ||
            before?.pending[0]?.operation.operationId !==
                intent.operation.operationId
        )
            continue;
        let result: FavoriteResult;
        try {
            result = (await this.request(
                {
                    operation: 'favorites-apply',
                    favorite: {
                        address: {
                            ...intent.address,
                            sourceIncarnation:
                                this.contexts.get(intent.address.sourceId)!
                                    .serverIncarnation ??
                                intent.address.sourceIncarnation,
                        },
                        operation: intent.operation,
                    },
                },
                generation
            )) as FavoriteResult;
            assertFavoriteState(result.state);
            if (!['applied', 'conflict'].includes(result.status))
                throw new Error('Invalid favorite receipt');
        } catch (error) {
            if (error instanceof FavoriteSupersededError) throw error;
            if (error instanceof FavoriteRequestError && error.refusal) {
                // One scope's refusal never blocks the others.
                refused.add(intent.address.scope);
                continue;
            }
            failure ??= { error };
            continue; // Durable intent stays queued for reconnect/restart.
        }
        await this.store.mutate(intent.address, (current) => {
            this.current(generation);
            if (
                !current ||
                this.contexts.get(intent.address.sourceId)
                    ?.sourceIncarnation !== intent.address.sourceIncarnation
            )
                throw new FavoriteSupersededError();
            const head = current.pending[0];
            if (
                head?.operation.operationId !== intent.operation.operationId ||
                head.consentGeneration !== generation
            )
                return current;
            const known = latestFavoriteBase(current);
            const base =
                result.state.revision >= known.revision ? result.state : known;
            if (result.status === 'conflict')
                return { ...current, base, conflict: base };
            const pending = current.pending.slice(1);
            return {
                ...current,
                base,
                pending,
                state: pending.length ? current.state : base,
                conflict: undefined,
            };
        });
        delivered = true;
    }
    // Only a receipt moves a record; skipped or parked intents show nothing new.
    if (delivered) this.options.changed();
    if (failure) throw failure.error;
}

/** An intent this client may send now: same server, consent and source link. */
function deliverable(
    client: FavoritesSyncClient,
    intent: FavoritePending,
    generation: string
): boolean {
    const context = client.contexts.get(intent.address.sourceId);
    return (
        intent.address.instanceId === client.options.instanceId &&
        !context?.unverified &&
        intent.consentGeneration === generation &&
        context?.sourceIncarnation === intent.address.sourceIncarnation
    );
}
