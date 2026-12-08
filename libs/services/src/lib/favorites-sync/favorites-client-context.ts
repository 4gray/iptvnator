import { createRandomId } from '@iptvnator/shared/interfaces';
import type {
    FavoriteReference,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { FavoritesSyncClient } from './favorites-sync-client';
import {
    FavoriteRequestError,
    FavoriteSupersededError,
} from './favorites-sync-errors';

/** A local namespace is never sent as a server incarnation. Keep its rows in place on verification. */
export interface FavoriteClientContext extends FavoriteSourceContext {
    unverified?: true;
    serverIncarnation?: string;
}

export class FavoriteClientContexts {
    private readonly requests = new Map<string, number>();
    private readonly accepted = new Map<string, number>();
    constructor(private readonly client: FavoritesSyncClient) {}

    async read(
        sourceId: string,
        generation: string
    ): Promise<FavoriteClientContext> {
        const client = this.client;
        this.synchronize();
        const owner = (this.requests.get(sourceId) ?? 0) + 1;
        this.requests.set(sourceId, owner);
        try {
            const received = (await client.request(
                { operation: 'favorites-context', id: sourceId },
                generation
            )) as FavoriteSourceContext;
            if (
                !received ||
                typeof received !== 'object' ||
                received.sourceId !== sourceId ||
                !received.sourceIncarnation ||
                !['m3u', 'xtream', 'stalker'].includes(received.provider)
            )
                throw new Error('Invalid favorite source');
            return await this.exclusive(() => {
                client.current(generation);
                // Construct an allowlisted context: local routing metadata cannot come from the server.
                let context: FavoriteClientContext = {
                    sourceId,
                    sourceIncarnation: received.sourceIncarnation,
                    provider: received.provider,
                };
                this.synchronize();
                const cached = client.contexts.get(sourceId);
                if (
                    cached?.provider === context.provider &&
                    (cached.unverified ||
                        cached.serverIncarnation === context.sourceIncarnation)
                )
                    context = {
                        ...context,
                        sourceIncarnation: cached.sourceIncarnation,
                        serverIncarnation: context.sourceIncarnation,
                    };
                if (owner < (this.accepted.get(sourceId) ?? 0)) {
                    if (
                        cached?.sourceIncarnation ===
                            context.sourceIncarnation &&
                        cached.provider === context.provider
                    )
                        return cached;
                    throw new FavoriteSupersededError();
                }
                this.remember(context);
                this.accepted.set(sourceId, owner);
                return context;
            });
        } catch (error) {
            client.current(generation);
            if (
                owner < (this.accepted.get(sourceId) ?? 0) ||
                error instanceof FavoriteSupersededError
            )
                throw new FavoriteSupersededError();
            if (error instanceof FavoriteRequestError && !error.transient)
                throw error;
            this.synchronize();
            const cached = client.contexts.get(sourceId);
            if (cached) return cached;
            throw error;
        }
    }

    async writable(
        sourceId: string,
        provider: FavoriteReference['provider'],
        generation: string
    ) {
        this.client.current(generation);
        this.assertWritable();
        this.synchronize();
        const local = this.client.contexts.get(sourceId);
        // Ordinary writes leave verification to the inventory-first refresh.
        if (local?.unverified) return local;
        try {
            return await this.read(sourceId, generation);
        } catch (error) {
            this.client.current(generation);
            // Only transport outages permit an unverified local namespace. Refusals and bad responses do not.
            const offline =
                error instanceof FavoriteRequestError
                    ? error.transient
                    : error instanceof TypeError ||
                      (error instanceof Error &&
                          error.message.match(/SOURCE_SYNC\.[A-Z_]+/)?.[0] ===
                              'SOURCE_SYNC.OFFLINE');
            if (!offline) throw error;
            const accepted = this.accepted.get(sourceId);
            return this.exclusive(() => {
                this.client.current(generation);
                this.assertWritable();
                if (this.accepted.get(sourceId) !== accepted)
                    throw new FavoriteSupersededError();
                this.synchronize();
                const cached = this.client.contexts.get(sourceId);
                if (cached) return cached;
                const context: FavoriteClientContext = {
                    sourceId,
                    provider,
                    sourceIncarnation: `local:${createRandomId()}`,
                    unverified: true,
                };
                this.remember(context);
                return context;
            });
        }
    }

    forget(sourceId: string, persist: boolean) {
        this.synchronize();
        const next = (this.requests.get(sourceId) ?? 0) + 1;
        this.requests.set(sourceId, next);
        this.accepted.set(sourceId, next);
        this.client.contexts.delete(sourceId);
        if (persist)
            this.client.options.remember([...this.client.contexts.values()]);
    }

    private exclusive<T>(change: () => T): Promise<T> {
        return (
            this.client.options.serializeContexts?.(change) ??
            Promise.resolve().then(change)
        );
    }

    private assertWritable() {
        const refusal = this.client.options.contextRefusal?.();
        if (refusal) throw new FavoriteRequestError(refusal);
    }

    private synchronize() {
        const saved = this.client.options.readContexts?.();
        if (!saved) return;
        this.client.contexts.clear();
        for (const context of saved)
            this.client.contexts.set(context.sourceId, context);
    }

    private remember(context: FavoriteClientContext) {
        const next = new Map(this.client.contexts).set(
            context.sourceId,
            context
        );
        this.client.options.remember([...next.values()]);
        this.client.contexts.set(context.sourceId, context);
    }
}
