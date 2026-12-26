import { Injectable, WritableSignal, inject, signal } from '@angular/core';
import { createLogger } from '@iptvnator/portal/shared/util';
import { DataService } from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import {
    isFullStalkerPortalPlaylist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { StalkerItvChannel } from './models';
import {
    StalkerItvLoadProgress,
    loadFullItvChannelList,
} from './stalker-itv-channel-loader';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { StalkerSessionService } from './stalker-session.service';
import { stalkerSessionFingerprint } from './stalker-session-store';
import { StalkerRequestDeps } from './stores/utils';

export type { StalkerItvLoadProgress };

/**
 * After a transient crawl failure, don't immediately re-crawl the whole portal
 * on the next resource fire — a deterministically-failing page would otherwise
 * trigger an unbounded re-crawl loop that hammers the portal.
 */
const ERROR_COOLDOWN_MS = 30_000;

/**
 * Session cache holding the complete ITV channel list per Stalker portal.
 *
 * Stalker portals paginate `get_ordered_list` with a server-side page size
 * (typically 14), so incremental loading can never power a complete local
 * search. This service loads the full list once per portal: it first tries the
 * Ministra `get_all_channels` action (all channels in a single response) and
 * falls back to crawling `get_ordered_list` pages. Portals where both
 * strategies fail are marked unsupported and keep the legacy paged behavior.
 */
@Injectable({ providedIn: 'root' })
export class StalkerItvCacheService {
    private readonly logger = createLogger('StalkerItvCache');
    private readonly requestDeps: StalkerRequestDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
    };

    /** Portal keys whose full channel list is loaded. */
    private readonly readyKeys = signal<ReadonlySet<string>>(new Set());
    private readonly loadingKeys = signal<ReadonlySet<string>>(new Set());
    private readonly progressByKey = signal<
        Readonly<Record<string, StalkerItvLoadProgress>>
    >({});
    /**
     * Per-portal version counters. Kept as independent signals (not one shared
     * counter) so a resource that reads `versionFor(portal)` only re-fires when
     * THAT portal's list becomes ready or is refreshed — a different portal's
     * background load completing must never re-fire an unrelated resource.
     */
    private readonly versionSignals = new Map<string, WritableSignal<number>>();

    private readonly channelsByKey = new Map<string, StalkerItvChannel[]>();
    /**
     * Portals whose full list cannot be served (legacy paged flow stays in
     * charge). A signal so consumers can wait on "ready OR unsupported".
     */
    private readonly unsupportedKeys = signal<ReadonlySet<string>>(new Set());
    private readonly inflight = new Map<string, Promise<void>>();
    /** Wall-clock (ms) until which a portal's crawl error suppresses retries. */
    private readonly errorCooldownUntil = new Map<string, number>();

    /**
     * Reactive, per-portal readiness token. Changes only when this portal's
     * full channel list becomes ready or is refreshed. Resources that serve
     * from the cache read this to re-fire at the right moment without being
     * disturbed by other portals' loads.
     */
    versionFor(playlist: PlaylistMeta | undefined): number {
        const key = this.keyFor(playlist);
        return key === null ? 0 : this.versionSignalFor(key)();
    }

    isReady(playlist: PlaylistMeta | undefined): boolean {
        const key = this.keyFor(playlist);
        return key !== null && this.readyKeys().has(key);
    }

    isLoading(playlist: PlaylistMeta | undefined): boolean {
        const key = this.keyFor(playlist);
        return key !== null && this.loadingKeys().has(key);
    }

    /** Reactive: the portal answered but cannot provide a full list this session. */
    isUnsupported(playlist: PlaylistMeta | undefined): boolean {
        const key = this.keyFor(playlist);
        return key !== null && this.unsupportedKeys().has(key);
    }

    progressOf(
        playlist: PlaylistMeta | undefined
    ): StalkerItvLoadProgress | null {
        const key = this.keyFor(playlist);
        return key !== null ? (this.progressByKey()[key] ?? null) : null;
    }

    /**
     * Full channel list for the portal, or null while not (yet) loaded.
     * Deliberately NON-reactive: it reads only the plain `channelsByKey` map
     * (an entry exists iff a load succeeded), so computeds that call it don't
     * pick up the shared `readyKeys` signal and re-evaluate when an UNRELATED
     * portal's list becomes ready. Reactive consumers establish their own
     * per-portal dependency via {@link versionFor}; boolean readiness for UI
     * stays on the reactive {@link isReady}.
     */
    getChannels(
        playlist: PlaylistMeta | undefined
    ): StalkerItvChannel[] | null {
        const key = this.keyFor(playlist);
        return key === null ? null : (this.channelsByKey.get(key) ?? null);
    }

    /**
     * Loads the full channel list once per portal. No-op when the list is
     * already loaded, currently loading, or the portal is unsupported.
     */
    async ensureLoaded(playlist: PlaylistMeta | undefined): Promise<void> {
        const key = this.keyFor(playlist);
        if (
            key === null ||
            !playlist ||
            this.readyKeys().has(key) ||
            this.unsupportedKeys().has(key) ||
            this.isInErrorCooldown(key)
        ) {
            return;
        }

        await (this.inflight.get(key) ?? this.runLoad(key, playlist));
    }

    /** Reloads the list while keeping the current cache served in the meantime. */
    async refresh(playlist: PlaylistMeta | undefined): Promise<void> {
        const key = this.keyFor(playlist);
        if (key === null || !playlist) {
            return;
        }

        const pending = this.inflight.get(key);
        if (pending) {
            return pending;
        }

        // Same reason this clears its own error cooldown: the user asked for
        // fresh channels, so a host the main process gave up on must be
        // contacted for real rather than fast-failed.
        await resetHostConnectivityGuard(
            this.requestDeps.dataService,
            playlist.portalUrl
        );

        this.patchKeySet(this.unsupportedKeys, key, false);
        this.errorCooldownUntil.delete(key);
        await this.runLoad(key, playlist);
    }

    /**
     * The playlist plus its connection: editing the portal URL, MAC, device
     * identity, credentials or observed mode keeps `_id`. The channel list
     * belongs to the configuration it was loaded with.
     */
    private keyFor(playlist: PlaylistMeta | undefined): string | null {
        if (!playlist) return null;
        const id = playlist._id ?? playlist.portalUrl;
        if (!id) return null;
        return JSON.stringify([
            id,
            stalkerSessionFingerprint(playlist),
            isFullStalkerPortalPlaylist(playlist),
        ]);
    }

    private versionSignalFor(key: string): WritableSignal<number> {
        let versionSignal = this.versionSignals.get(key);
        if (!versionSignal) {
            versionSignal = signal(0);
            this.versionSignals.set(key, versionSignal);
        }
        return versionSignal;
    }

    private isInErrorCooldown(key: string): boolean {
        const until = this.errorCooldownUntil.get(key);
        if (until === undefined) {
            return false;
        }
        if (Date.now() >= until) {
            this.errorCooldownUntil.delete(key);
            return false;
        }
        return true;
    }

    private runLoad(key: string, playlist: PlaylistMeta): Promise<void> {
        const task = (async () => {
            this.patchKeySet(this.loadingKeys, key, true);
            try {
                const outcome = await loadFullItvChannelList(
                    this.requestDeps,
                    playlist,
                    (loaded, total) => this.reportProgress(key, loaded, total),
                    this.logger
                );
                if (Array.isArray(outcome)) {
                    this.channelsByKey.set(key, outcome);
                    this.errorCooldownUntil.delete(key);
                    this.patchKeySet(this.readyKeys, key, true);
                    this.versionSignalFor(key).update((version) => version + 1);
                } else if (outcome === 'error') {
                    this.errorCooldownUntil.set(
                        key,
                        Date.now() + ERROR_COOLDOWN_MS
                    );
                } else if (!this.readyKeys().has(key)) {
                    this.patchKeySet(this.unsupportedKeys, key, true);
                }
            } finally {
                this.inflight.delete(key);
                this.patchKeySet(this.loadingKeys, key, false);
                this.progressByKey.update((progress) => {
                    const next = { ...progress };
                    delete next[key];
                    return next;
                });
            }
        })();

        this.inflight.set(key, task);
        return task;
    }

    private reportProgress(key: string, loaded: number, total: number): void {
        this.progressByKey.update((progress) => ({
            ...progress,
            [key]: { loaded, total },
        }));
    }

    private patchKeySet(
        target: ReturnType<typeof signal<ReadonlySet<string>>>,
        key: string,
        present: boolean
    ): void {
        target.update((current) => {
            const next = new Set(current);
            if (present) {
                next.add(key);
            } else {
                next.delete(key);
            }
            return next;
        });
    }
}
