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
        this.pending.set(playlistId, {
            owner,
            settled,
            release: () => {
                if (this.portalTails.get(portalKey) === tail) {
                    this.portalTails.delete(portalKey);
                }
                release();
            },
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
