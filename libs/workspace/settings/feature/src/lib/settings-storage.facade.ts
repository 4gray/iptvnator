import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamRefreshFlowService } from '@iptvnator/playlist/shared/ui';
import {
    ChannelFramesService,
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { DownloadsService } from '@iptvnator/services/downloads';
import { RecordingsService } from '@iptvnator/services/recordings';
import { TmdbCacheService } from '@iptvnator/shared/tmdb-runtime';
import { NotificationService } from '@iptvnator/services/notifications';
import type {
    CompactDatabaseResult,
    StoragePartItem,
    StorageUsage,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import {
    buildChannelFramesPart,
    buildDownloadsPart,
    buildStorageView,
    formatStorageBytes,
    type StorageReclaimEntry,
    type StorageRow,
    type StorageView,
} from './settings-storage.utils';
import {
    deletableDownloads,
    findWatchedDownloads,
    NO_WATCHED_DOWNLOADS,
    type WatchedDownloads,
} from './settings-storage-watched';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Storage');

/** Free pages worth a rewrite of the whole file right after a clean-up. */
export const STORAGE_AUTO_COMPACT_MIN_BYTES = 32 * 1024 * 1024;

export type StorageLoadState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Settings → Storage: measures on demand and runs the clean-ups. Every
 * clean-up that deletes database rows is followed by a compaction, because
 * SQLite keeps the freed pages inside the file otherwise and the number on
 * screen would not move.
 */
@Injectable()
export class SettingsStorageFacade {
    private readonly channelFrames = inject(ChannelFramesService);
    private readonly dialogService = inject(DialogService);
    private readonly downloads = inject(DownloadsService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly notifications = inject(NotificationService);
    private readonly positions = inject(PlaybackPositionRuntimeBridgeService);
    private readonly recordings = inject(RecordingsService);
    private readonly refreshFlow = inject(XtreamRefreshFlowService);
    private readonly router = inject(Router);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sourceActivity = inject(SourceActivityService);
    private readonly store = inject(Store);
    private readonly tmdbCache = inject(TmdbCacheService);
    private readonly translate = inject(TranslateService);

    private readonly playlists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly usage = signal<StorageUsage | null>(null);
    /** Finished downloads watched to the end, found on every measurement. */
    readonly watched = signal<WatchedDownloads>(NO_WATCHED_DOWNLOADS);

    readonly state = signal<StorageLoadState>('idle');
    /** The running clean-up: a part kind, an item id, or `compact`. */
    readonly busy = signal<string | null>(null);

    readonly view = computed<StorageView | null>(() => {
        const usage = this.usage();
        return usage
            ? buildStorageView(
                  usage,
                  buildDownloadsPart(
                      this.downloads.downloads(),
                      this.recordings.recordings()
                  ),
                  buildChannelFramesPart(this.channelFrames.usage())
              )
            : null;
    });
    readonly dataDirectory = computed(() => this.usage()?.dataDirectory ?? '');
    readonly freeDiskBytes = computed(
        () => this.usage()?.freeDiskBytes ?? null
    );

    private get bridge() {
        return this.runtime.supportsStorageUsage ? window.electron : null;
    }

    /** Measures again. Reads every database page: on demand only. */
    async load(): Promise<void> {
        if (this.state() === 'loading') return;
        this.state.set('loading');
        const measured = await this.measure();
        this.state.set(measured ? 'ready' : 'error');
    }

    async revealDataDirectory(): Promise<void> {
        await this.bridge?.storageRevealDataDirectory();
    }

    runAction(row: StorageRow): void {
        switch (row.action) {
            case 'clear-epg':
                return this.confirmClearEpg(row.kind, () =>
                    this.epgBridge.clearEpgData()
                );
            case 'clear-tmdb':
                return void this.clearDatabasePart(row.kind, async () => {
                    return (await this.tmdbCache.clear()) !== null;
                });
            case 'clear-image-cache':
                return void this.clearImageCache();
            case 'clear-channel-frames':
                return void this.clearChannelFrames();
            case 'compact':
                return void this.compactOnRequest();
            case 'manage-downloads':
                return void this.router.navigate(['/workspace', 'downloads']);
        }
    }

    /** A "can free" shortcut: its part's action, or the watched downloads. */
    runReclaim(entry: StorageReclaimEntry): void {
        if (entry.row) return this.runAction(entry.row);
        const { ids, bytes } = this.watched();
        this.dialogService.openConfirmDialog({
            title: this.translate.instant(
                'SETTINGS.STORAGE.DELETE_WATCHED_TITLE'
            ),
            subtitle: this.translate.instant(
                'SETTINGS.STORAGE.WATCHED_DOWNLOADS',
                { count: ids.length }
            ),
            message: this.translate.instant(
                'SETTINGS.STORAGE.DELETE_WATCHED_MESSAGE',
                { size: formatStorageBytes(bytes) }
            ),
            confirmLabel: this.translate.instant(
                'SETTINGS.STORAGE.DELETE_FILES'
            ),
            tone: 'destructive',
            onConfirm: () => void this.deleteWatched(ids),
        });
    }

    private async deleteWatched(ids: readonly number[]): Promise<void> {
        if (this.busy()) return;
        const before = this.view()?.totalBytes ?? 0;
        this.busy.set('watched-downloads');
        try {
            let failed = 0;
            for (const id of ids) {
                const result = await window.electron
                    .downloadsDeleteWithFile(id)
                    .catch(() => null);
                if (!result?.success) failed += 1;
            }
            await this.measure();
            if (failed > 0) {
                return this.notifications.error(
                    'SETTINGS.STORAGE.CLEAR_FAILED'
                );
            }
            this.reportFreed(before);
        } finally {
            this.busy.set(null);
        }
    }

    /** Whether a part's item has a clean-up of its own. */
    canClearItem(row: StorageRow): boolean {
        return row.kind === 'xtream' || row.kind === 'epg';
    }

    clearItem(row: StorageRow, item: StoragePartItem): void {
        if (row.kind === 'epg') {
            return this.confirmClearEpg(
                item.id,
                () => this.epgBridge.clearEpgDataForSource(item.id),
                item.label
            );
        }
        if (row.kind === 'xtream') this.confirmClearCatalog(item);
    }

    private confirmClearEpg(
        busyKey: string,
        clear: () => Promise<{ success?: boolean } | null>,
        subtitle = this.translate.instant('DIALOGS.CLEAR_EPG')
    ): void {
        this.dialogService.openConfirmDialog({
            title: this.translate.instant('SETTINGS.CLEAR_EPG_DIALOG.TITLE'),
            subtitle,
            message: this.translate.instant(
                'SETTINGS.STORAGE.CLEAR_EPG_MESSAGE'
            ),
            confirmLabel: this.translate.instant('SETTINGS.STORAGE.CLEAR'),
            tone: 'destructive',
            onConfirm: () =>
                void this.clearDatabasePart(busyKey, async () => {
                    const result = await clear();
                    return result !== null && result.success !== false;
                }),
        });
    }

    private confirmClearCatalog(item: StoragePartItem): void {
        const playlist = this.playlists().find(({ _id }) => _id === item.id);
        if (!playlist) return;
        this.dialogService.openConfirmDialog({
            title: this.translate.instant(
                'SETTINGS.STORAGE.CLEAR_CATALOG_TITLE'
            ),
            subtitle: item.label,
            message: this.translate.instant(
                'SETTINGS.STORAGE.CLEAR_CATALOG_MESSAGE'
            ),
            confirmLabel: this.translate.instant(
                'SETTINGS.STORAGE.CLEAR_CATALOG'
            ),
            tone: 'destructive',
            onConfirm: () =>
                void this.clearDatabasePart(item.id, () =>
                    this.refreshFlow.clearCatalog(playlist, {
                        isBusy: () => false,
                        begin: () => undefined,
                        report: () => undefined,
                        end: () => undefined,
                    })
                ),
        });
    }

    /** A source that is importing or refreshing cannot lose its catalog now. */
    isItemLocked(row: StorageRow, item: StoragePartItem): boolean {
        return row.kind === 'xtream' && this.sourceActivity.isBusy(item.id);
    }

    private async clearDatabasePart(
        busyKey: string,
        clear: () => Promise<boolean>
    ): Promise<void> {
        if (this.busy()) return;
        const before = this.view()?.totalBytes ?? 0;
        this.busy.set(busyKey);
        try {
            if (!(await clear())) {
                return this.notifications.error(
                    'SETTINGS.STORAGE.CLEAR_FAILED'
                );
            }
            const usage = await this.measure();
            const free =
                usage?.parts.find((part) => part.kind === 'db-free')?.bytes ??
                0;
            if (free >= STORAGE_AUTO_COMPACT_MIN_BYTES) {
                this.busy.set('compact');
                const result = await this.compact();
                if (!result) {
                    return this.notifications.error(
                        'SETTINGS.STORAGE.CLEAR_FAILED'
                    );
                }
                if (result.status !== 'compacted') {
                    return this.reportCompaction(result);
                }
            }
            this.reportFreed(before);
        } catch (error) {
            logger.error('Clean-up failed:', error);
            this.notifications.error('SETTINGS.STORAGE.CLEAR_FAILED');
        } finally {
            this.busy.set(null);
        }
    }

    private async clearImageCache(): Promise<void> {
        if (this.busy()) return;
        const before = this.view()?.totalBytes ?? 0;
        this.busy.set('image-cache');
        try {
            const result = await this.bridge?.storageClearImageCache();
            if (!result?.success) {
                return this.notifications.error(
                    'SETTINGS.STORAGE.CLEAR_FAILED'
                );
            }
            await this.measure();
            this.reportFreed(before);
        } finally {
            this.busy.set(null);
        }
    }

    private async clearChannelFrames(): Promise<void> {
        if (this.busy()) return;
        const before = this.view()?.totalBytes ?? 0;
        this.busy.set('channel-frames');
        try {
            await this.channelFrames.clear();
            this.reportFreed(before);
        } catch (error) {
            console.error('[Storage] Clearing channel frames failed:', error);
            this.notifications.error('SETTINGS.STORAGE.CLEAR_FAILED');
        } finally {
            this.busy.set(null);
        }
    }

    private async compactOnRequest(): Promise<void> {
        if (this.busy()) return;
        const before = this.view()?.totalBytes ?? 0;
        this.busy.set('compact');
        try {
            const result = await this.compact();
            if (!result) {
                return this.notifications.error(
                    'SETTINGS.STORAGE.CLEAR_FAILED'
                );
            }
            if (result.status !== 'compacted') {
                return this.reportCompaction(result);
            }
            this.reportFreed(before);
        } finally {
            this.busy.set(null);
        }
    }

    /** Compacts and measures again; `null` when the bridge call failed. */
    private async compact(): Promise<CompactDatabaseResult | null> {
        try {
            const result = await this.bridge?.storageCompactDatabase();
            await this.measure();
            return result ?? null;
        } catch (error) {
            logger.error('Compaction failed:', error);
            return null;
        }
    }

    private reportCompaction(result: CompactDatabaseResult): void {
        this.notifications.error(
            result.status === 'no-space'
                ? 'SETTINGS.STORAGE.COMPACT_NO_SPACE'
                : 'SETTINGS.STORAGE.COMPACT_BUSY'
        );
    }

    private reportFreed(beforeBytes: number): void {
        const freed = beforeBytes - (this.view()?.totalBytes ?? 0);
        if (freed > 0) {
            this.notifications.success('SETTINGS.STORAGE.FREED', {
                size: formatStorageBytes(freed),
            });
        } else {
            this.notifications.success('SETTINGS.STORAGE.NOTHING_FREED');
        }
    }

    /** Asks each source with finished downloads for its watch progress. */
    private async findWatched(): Promise<WatchedDownloads> {
        if (!this.runtime.supportsDeletingDownloadFiles) {
            return NO_WATCHED_DOWNLOADS;
        }
        const downloads = this.downloads.downloads();
        const sources = [
            ...new Set(deletableDownloads(downloads).map((d) => d.playlistId)),
        ];
        try {
            const positions = await Promise.all(
                sources.map((id) => this.positions.getAllPlaybackPositions(id))
            );
            return findWatchedDownloads(
                downloads,
                new Map(sources.map((id, index) => [id, positions[index]]))
            );
        } catch (error) {
            logger.error('Reading watch progress failed:', error);
            return NO_WATCHED_DOWNLOADS;
        }
    }

    private async measure(): Promise<StorageUsage | null> {
        const bridge = this.bridge;
        if (!bridge) return null;
        try {
            const [usage] = await Promise.all([
                bridge.storageGetUsage(),
                this.channelFrames.load(),
                this.downloads.loadDownloads(),
                this.recordings.loadRecordings(),
            ]);
            this.usage.set(usage);
            this.watched.set(await this.findWatched());
            return usage;
        } catch (error) {
            logger.error('Measuring disk usage failed:', error);
            return null;
        }
    }
}
