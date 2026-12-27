import { verifySourceInstance } from './source-authorization';
import { saveBrowserSourceConnection } from './source-browser-settings';
import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { NotificationService } from '../notifications/notification.service';
import { NgxIndexedDBService } from 'ngx-indexed-db';
import { Subject } from 'rxjs';
import {
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import { DataService } from '../data.service';
import { PLAYLIST_DELETE_CLEANUP } from '../playlist-delete-cleanup.token';
import { PlaylistStorageBackend } from '../playlist-storage-backend';
import { indexedDbDocumentStore } from './indexeddb-document-store';
import { requestSourceServer } from './source-api';
import {
    assertSourceInstance,
    invalidateSourceVerification,
    pairedBrowserTokenKey,
    sourceVerificationEpoch,
    sourceConnection,
    sourceConnectionReadFailed,
    sourceProfileName,
    tokenKey,
} from './source-connection';
import { SyncedPlaylistStore } from './synced-playlist-store';
import { materializeSource } from './source-materializer';
import { migrateLegacyPlaylistActivity } from './legacy-playlist-activity';
import { recoverPendingStatelessBackend } from './pending-source-discovery';
import { SourceCleanupQueue } from './source-cleanup-queue';
import type { SyncedSource } from './source-inventory-reconciliation';
import { retireFavoriteSourceContext } from '../favorites-sync/favorites-source-contexts';

@Injectable({ providedIn: 'root' })
export class SourceSyncService {
    private readonly backend = inject(PlaylistStorageBackend);
    private readonly db = inject(NgxIndexedDBService);
    private readonly data = inject(DataService);
    private readonly notifications = inject(NotificationService);
    private readonly destroy = inject(DestroyRef);
    private readonly cleanups =
        inject(PLAYLIST_DELETE_CLEANUP, { optional: true }) ?? [];
    readonly connection = sourceConnection();
    readonly connectionReadFailed = sourceConnectionReadFailed();
    readonly state = signal<
        'local' | 'connecting' | 'connected' | 'offline' | 'locked' | 'conflict'
    >('local');
    readonly stateKey = computed(
        () =>
            ({
                local: 'SOURCE_SYNC.STATE_local',
                connecting: 'SOURCE_SYNC.STATE_connecting',
                connected: 'SOURCE_SYNC.STATE_connected',
                offline: 'SOURCE_SYNC.STATE_offline',
                locked: 'SOURCE_SYNC.STATE_locked',
                conflict: 'SOURCE_SYNC.STATE_conflict',
            })[this.state()]
    );
    readonly lastSync = signal<number | null>(null);
    readonly errorKey = signal<string | null>(null);
    readonly sourceIds = signal<ReadonlySet<string>>(new Set());
    readonly capabilities = signal<ReadonlySet<string>>(new Set());
    readonly changes = new Subject<void>();
    private store?: SyncedPlaylistStore;
    private refreshing?: Promise<void>;
    private failures = 0;
    private nextPollAt = 0;
    private browserProfile = false;
    private offersBrowserPairing = false;
    private metadataDirty = false;
    private acceptedSources: readonly SyncedSource[] | null = null;
    private cleanupQueue?: SourceCleanupQueue;

    get hasCachedLibrary(): boolean {
        return this.store?.ready ?? false;
    }

    /**
     * Sources of the last accepted inventory, without reading their documents.
     * Null before the first one and while an accepted edit of this window waits
     * for the next: only the stored rows are current then. The connection never
     * changes within a page (selecting another server reloads it).
     */
    get inventory(): readonly SyncedSource[] | null {
        return this.metadataDirty ? null : this.acceptedSources;
    }

    async initialize(): Promise<void> {
        if (!this.connection) {
            if (this.connectionReadFailed) {
                this.state.set('offline');
                this.backend.finishServerInitialization();
            }
            return;
        }
        const native = this.backend.localDocumentStore();
        this.browserProfile = !native;
        const local = native
            ? { ...native }
            : indexedDbDocumentStore(this.db, sourceProfileName());
        this.cleanupQueue = new SourceCleanupQueue(local, [
            (id) =>
                retireFavoriteSourceContext(this.connection!.instanceId, id),
            ...this.cleanups.map((cleanup) => (id: string) => {
                // Cleanup may await settings, whose EPG reconciliation reads this
                // store. Release that wait; ready=false still rejects partial reads.
                this.backend.finishServerInitialization();
                return cleanup(id);
            }),
        ]);
        const mutate = local.dbMutateAppPlaylist;
        if (mutate)
            local.dbMutateAppPlaylist = (id, update) =>
                mutate(id, (current) => {
                    this.cleanupQueue!.assertWritable(id);
                    return update(current);
                });
        local.dbDeletePlaylist = this.cleanupQueue.remove;
        local.dbDeleteAllPlaylists = this.cleanupQueue.clear;
        this.store = new SyncedPlaylistStore(
            local,
            (request) => this.request(request),
            (source, current) => materializeSource(source, current, this.data),
            this.connection.instanceId,
            (id, revision) => this.cleanupQueue!.prune(id, revision),
            (id) => retireFavoriteSourceContext(this.connection!.instanceId, id)
        );
        this.backend.installServerStore(this.store);
        let initialRefresh: Promise<void> | undefined;
        try {
            this.store.ready =
                (await local.dbGetAppState('source-sync-initialized')) === '1';
            this.state.set('connecting');
            const refresh = this.refresh();
            void refresh.catch(() => this.state.set('offline'));
            if (!this.store.ready) initialRefresh = refresh;
        } catch {
            this.state.set('offline');
        } finally {
            const finish = () => this.backend.finishServerInitialization();
            if (initialRefresh) void initialRefresh.then(finish, finish);
            else finish();
        }
        const resume = () => {
            if (!document.hidden) void this.refresh();
        };
        const timer = setInterval(() => {
            if (Date.now() >= this.nextPollAt && this.state() !== 'locked')
                resume();
        }, 15000);
        window.addEventListener('online', resume);
        window.addEventListener('focus', resume);
        document.addEventListener('visibilitychange', resume);
        const stopResume = window.electron?.onSourceSyncResume?.(resume);
        this.destroy.onDestroy(() => {
            clearInterval(timer);
            window.removeEventListener('online', resume);
            window.removeEventListener('focus', resume);
            document.removeEventListener('visibilitychange', resume);
            stopResume?.();
        });
    }

    refresh(): Promise<void> {
        if (!this.store) return Promise.resolve();
        if (this.refreshing) return this.refreshing;
        this.refreshing = this.store
            .exclusive(async () => {
                try {
                    const wasReady = this.store!.ready;
                    if (!this.store!.ready) this.state.set('connecting');
                    // Finish previous deletions before a reused ID can be projected.
                    await this.cleanupQueue!.retry();
                    const epoch = sourceVerificationEpoch();
                    const probe = await this.request({ operation: 'instance' });
                    if (
                        this.browserProfile &&
                        recoverPendingStatelessBackend(
                            this.connection!,
                            probe.body,
                            undefined,
                            probe.status
                        )
                    )
                        return;
                    if (
                        this.connection!.instanceId.startsWith('pending:') &&
                        !window.electron?.sourceSyncConnection
                    ) {
                        assertSourceInstance(probe.body);
                        if (
                            probe.body.instanceId !==
                            this.connection!.instanceId
                        ) {
                            saveBrowserSourceConnection(
                                {
                                    ...this.connection!,
                                    instanceId: probe.body.instanceId!,
                                },
                                sessionStorage.getItem(
                                    tokenKey(this.connection!)
                                ) ?? '',
                                this.connection!
                            );
                            location.reload();
                            return;
                        }
                    }
                    verifySourceInstance(probe.body, this.connection, epoch);
                    this.capabilities.set(new Set(probe.body.capabilities));
                    this.offersBrowserPairing =
                        this.browserProfile &&
                        !!pairedBrowserTokenKey(this.connection!) &&
                        !!probe.body.capabilities?.includes(
                            'browser-pairing-v1'
                        );
                    const response = await this.request({
                        operation: 'list',
                        revision: this.store!.pendingSources.size
                            ? undefined
                            : this.store!.collectionRevision,
                    });
                    if (response.status === 304) {
                        this.failures = 0;
                        this.nextPollAt = 0;
                        this.errorKey.set(null);
                        this.state.set('connected');
                        this.lastSync.set(Date.now());
                        if (this.metadataDirty) {
                            this.metadataDirty = false;
                            this.changes.next();
                        }
                        return;
                    }
                    const { prepareSourceInventory, reconcileSourceInventory } =
                        await import('./source-inventory-reconciliation');
                    const inventory = await prepareSourceInventory(
                        this.store!,
                        response,
                        (request) => this.request(request)
                    );
                    if (!wasReady && this.browserProfile)
                        await migrateLegacyPlaylistActivity(
                            this.store!.local,
                            this.connection!,
                            new Set(
                                inventory.entries.map(
                                    (entry) => entry.source.id
                                )
                            )
                        );
                    const result = await reconcileSourceInventory(
                        this.store!,
                        inventory.entries,
                        inventory.observed,
                        (request) => this.request(request),
                        (id, revision) => this.cleanupQueue!.prune(id, revision)
                    );
                    this.sourceIds.set(result.ids);
                    const changed =
                        this.metadataDirty ||
                        result.changed ||
                        inventory.revision !== this.store!.collectionRevision;
                    const receipt = await this.store!.local.dbSetAppState(
                        'source-sync-initialized',
                        '1'
                    );
                    if (receipt?.success === false)
                        throw new Error('SOURCE_SYNC.REQUEST_FAILED');
                    this.store!.collectionRevision = inventory.revision;
                    this.store!.ready = true;
                    this.acceptedSources = result.sources;
                    this.failures = 0;
                    this.nextPollAt = 0;
                    this.errorKey.set(null);
                    this.state.set('connected');
                    this.lastSync.set(Date.now());
                    this.metadataDirty = false;
                    if (changed || !wasReady) this.changes.next();
                } catch (error) {
                    invalidateSourceVerification();
                    const key = error instanceof Error ? error.message : '';
                    this.state.set(
                        key === 'SOURCE_SYNC.LOCKED'
                            ? 'locked'
                            : key === 'SOURCE_SYNC.CONFLICT'
                              ? 'conflict'
                              : 'offline'
                    );
                    this.nextPollAt =
                        Date.now() +
                        Math.min(120000, 15000 * 2 ** this.failures++);
                    this.reportError(
                        key.startsWith('SOURCE_SYNC.') ? key : null
                    );
                    if (key === 'SOURCE_SYNC.INSTANCE_CHANGED') {
                        this.notifications.error(key, undefined, {
                            duration: 'sticky',
                        });
                    }
                }
            })
            .finally(() => {
                this.refreshing = undefined;
            });
        return this.refreshing;
    }

    private async request(
        request: SourceServerRequest
    ): Promise<SourceServerResponse> {
        const mutation = !['instance', 'list', 'get'].includes(
            request.operation
        );
        try {
            if (mutation && this.state() !== 'connected') {
                throw new Error(
                    this.state() === 'locked'
                        ? 'SOURCE_SYNC.LOCKED'
                        : (this.errorKey() ?? 'SOURCE_SYNC.OFFLINE')
                );
            }
            if (mutation) await this.cleanupQueue!.retry();
            const response = await requestSourceServer(request);
            if (request.operation === 'instance' && response.status === 404)
                return response;
            if (response.status >= 400) {
                const key =
                    response.status === 409 &&
                    (response.body as { code?: string })?.code ===
                        'instance_changed'
                        ? 'INSTANCE_CHANGED'
                        : response.status >= 500
                          ? 'OFFLINE'
                          : response.status === 401
                            ? 'LOCKED'
                            : response.status === 412
                              ? 'CONFLICT'
                              : 'REQUEST_FAILED';
                this.state.set(
                    response.status === 401
                        ? 'locked'
                        : response.status === 412
                          ? 'conflict'
                          : 'offline'
                );
                throw new Error(`SOURCE_SYNC.${key}`);
            }
            if (mutation) {
                this.metadataDirty = true;
                queueMicrotask(() => void this.refresh());
            }
            return response;
        } catch (error) {
            const key =
                error instanceof Error
                    ? error.message.match(/SOURCE_SYNC\.[A-Z_]+/)?.[0]
                    : undefined;
            if (key === 'SOURCE_SYNC.INSTANCE_CHANGED')
                invalidateSourceVerification();
            if (mutation || key === 'SOURCE_SYNC.INSTANCE_CHANGED')
                this.reportError(key ?? 'SOURCE_SYNC.REQUEST_FAILED');
            if (key === 'SOURCE_SYNC.LOCKED') this.state.set('locked');
            if (!['locked', 'conflict'].includes(this.state()))
                this.state.set('offline');
            if (mutation) {
                this.notifications.error(key ?? 'SOURCE_SYNC.REQUEST_FAILED');
            }
            throw new Error(key ?? 'SOURCE_SYNC.OFFLINE', { cause: error });
        }
    }

    private reportError(key: string | null): void {
        this.errorKey.set(
            key === 'SOURCE_SYNC.LOCKED' && this.offersBrowserPairing
                ? 'SOURCE_SYNC.BROWSER_PAIRING_REQUIRED'
                : key
        );
    }
}
