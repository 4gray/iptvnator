import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerStalePlaylistError } from './stalker-stale-playlist.error';
import {
    stalkerPortalKey,
    type StalkerTokenCache,
} from './stalker-token-cache';

/** Opaque ownership proof for one lazy-repair authentication fence. */
export interface StalkerPortalRepairDiscoveryFence {
    readonly playlistId: string;
    readonly owner: symbol;
    /** Existing runtime authentication that repair must drain first. */
    readonly drained: Promise<void>;
}

interface PendingPortalRepairDiscovery {
    readonly owner: symbol;
    readonly settled: Promise<void>;
    readonly release: () => void;
    readonly portalTails: Map<string, Promise<void>>;
}

/** Serializes runtime authentication against lazy endpoint repair. */
export class StalkerPortalRepairDiscoveryCoordinator {
    private readonly pending = new Map<string, PendingPortalRepairDiscovery>();
    private readonly portalTails = new Map<string, Promise<void>>();

    constructor(private readonly tokens: StalkerTokenCache) {}

    begin(playlist: PlaylistMeta): StalkerPortalRepairDiscoveryFence {
        const playlistId = playlist._id;
        if (this.pending.has(playlistId)) {
            throw new Error('Stalker portal repair already in progress');
        }

        const owner = Symbol('stalker-portal-repair');
        const portalKey = stalkerPortalKey(playlist);
        const previous = this.portalTails.get(portalKey);
        let release: () => void = () => undefined;
        const settled = new Promise<void>((resolve) => {
            release = resolve;
        });
        const tail = previous ? previous.then(() => settled) : settled;
        this.portalTails.set(portalKey, tail);
        const ownedTails = new Map([[portalKey, tail]]);
        this.pending.set(playlistId, {
            owner,
            settled,
            release: () => {
                for (const [key, ownedTail] of ownedTails) {
                    if (this.portalTails.get(key) === ownedTail) {
                        this.portalTails.delete(key);
                    }
                }
                release();
            },
            portalTails: ownedTails,
        });
        const drained = (async () => {
            await previous;
            await this.tokens
                .getPending(portalKey)
                ?.promise.catch(() => undefined);
            if (this.pending.get(playlistId)?.owner !== owner) {
                throw new Error('Stale Stalker portal repair fence');
            }
        })();

        return { playlistId, owner, drained };
    }

    complete(fence: StalkerPortalRepairDiscoveryFence): void {
        const pending = this.pending.get(fence.playlistId);
        if (pending?.owner !== fence.owner) {
            return;
        }
        this.pending.delete(fence.playlistId);
        pending.release();
    }

    /**
     * Adds another endpoint to a live repair fence and returns authentication
     * that must finish before discovery may authenticate there.
     */
    includePortal(
        fence: StalkerPortalRepairDiscoveryFence,
        playlist: PlaylistMeta
    ): Promise<void> {
        const pending = this.pending.get(fence.playlistId);
        if (pending?.owner !== fence.owner) {
            throw new Error('Stale Stalker portal repair fence');
        }
        const portalKey = stalkerPortalKey(playlist);
        const authentication = this.tokens.getPending(portalKey)?.promise.then(
            () => undefined,
            () => undefined
        );
        if (!pending.portalTails.has(portalKey)) {
            const previous = this.portalTails.get(portalKey);
            const tail = previous
                ? previous.then(() => pending.settled)
                : pending.settled;
            this.portalTails.set(portalKey, tail);
            pending.portalTails.set(portalKey, tail);
        }
        return authentication ?? Promise.resolve();
    }

    /** Returns the repair blocking this exact row, if any. */
    waitIfPlaylistPending(playlistId: string): Promise<void> | undefined {
        return this.pending.get(playlistId)?.settled;
    }

    /** Returns the repair blocking this row or its portal, if any. */
    waitIfPending(playlist: PlaylistMeta): Promise<void> | undefined {
        return (
            this.waitIfPlaylistPending(playlist._id) ??
            this.portalTails.get(stalkerPortalKey(playlist))
        );
    }

    authenticationBlocker(
        playlist: PlaylistMeta,
        portalKey: string
    ): Promise<unknown> | undefined {
        return (
            this.waitIfPending(playlist) ??
            this.tokens.getPending(portalKey)?.promise
        );
    }

    assertAvailable(playlistId: string): void {
        if (this.pending.has(playlistId)) {
            throw new StalkerStalePlaylistError();
        }
    }
}
