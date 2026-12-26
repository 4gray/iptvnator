import {
    CdkDragDrop,
    DragDropModule,
    moveItemInArray,
} from '@angular/cdk/drag-drop';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    keepSourcesChecked,
    SourceStatusService,
    sourceStatusBucket,
} from '@iptvnator/portal/shared/data-access';
import {
    filterSources,
    orderFailingFirst,
    PlaylistContextFacade,
    replacementAfterRemoval,
    SourceBucketOf,
    sourceSortName,
    SourcesViewStateService,
} from '@iptvnator/playlist/shared/util';
import {
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { SortBy, SortService } from '@iptvnator/services/sort';
import {
    getXtreamContentRoute,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import type { PlaylistType } from '../add-playlist-menu/playlist-type';
import { PlaylistRefreshActionService } from '../playlist-refresh-action.service';
import { SourceRemovalService } from '../source-removal/source-removal.service';
import { SourceRowComponent } from '../source-row/source-row.component';
import { EmptyStateComponent } from './empty-state/empty-state.component';
import { openPlaylistInfoDialog } from './playlist-info/playlist-info-dialog';
import { SourceListRefreshService } from './source-list-refresh.service';
import { StateViewComponent } from '@iptvnator/ui/state';

/**
 * The Sources page list: every source that passes the side list's type and
 * status filters and the header search, in the chosen sort order, as
 * `app-source-row`s. Sources being deleted (Undo pending) are left out.
 */
@Component({
    selector: 'app-recent-playlists',
    templateUrl: './recent-playlists.component.html',
    styleUrls: ['./recent-playlists.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SourceListRefreshService],
    imports: [
        StateViewComponent,
        DragDropModule,
        EmptyStateComponent,
        MatButton,
        MatIcon,
        SourceRowComponent,
        TranslatePipe,
    ],
})
export class RecentPlaylistsComponent {
    private readonly dialog = inject(MatDialog);
    private readonly router = inject(Router);
    private readonly sortService = inject(SortService);
    private readonly store = inject(Store);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly statusService = inject(SourceStatusService);
    private readonly viewState = inject(SourcesViewStateService);
    readonly removal = inject(SourceRemovalService);
    readonly refresh = inject(SourceListRefreshService);
    private readonly refreshAction = inject(PlaylistRefreshActionService);
    private readonly activity = inject(SourceActivityService);

    readonly searchQueryInput = input<string>('');
    readonly playlistClicked = output<string>();
    readonly addPlaylistClicked = output<PlaylistType | undefined>();
    /** Text pasted into the first-run welcome field. */
    readonly pasteSubmitted = output<string>();

    readonly allPlaylistsLoaded = this.store.selectSignal(
        selectPlaylistsLoadingFlag
    );
    private readonly allPlaylists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    readonly activePlaylistId = this.playlistContext.resolvedPlaylistId;
    private readonly sortOptions = toSignal(this.sortService.getSortOptions(), {
        requireSync: true,
    });
    readonly isCustomSort = computed(
        () => this.sortOptions().by === SortBy.CUSTOM
    );
    readonly hasFilters = computed(() => {
        const filter = this.viewState.filter();
        return filter.type !== 'all' || filter.status !== 'all';
    });

    /** Every source except those whose delete is pending. */
    readonly playlists = computed(() => {
        const pending = this.removal.pendingIds();
        return this.allPlaylists().filter(
            (playlist) => !pending.has(playlist._id)
        );
    });

    readonly visiblePlaylists = computed(() => {
        const bucketOf: SourceBucketOf = (playlist) => {
            const status = this.statusService.statusOf(playlist);
            return status ? sourceStatusBucket(status.reachability) : null;
        };
        const options = this.sortOptions();
        const filter = this.viewState.filter();
        const matching = filterSources(
            this.playlists(),
            this.statusService.supportsStatusFilter
                ? filter
                : { ...filter, status: 'all' },
            this.searchQueryInput(),
            bucketOf
        );
        // A running delete keeps its row, whatever the filters: its
        // progress and Cancel live there (one started from the switcher
        // has nowhere else to show).
        const filtered = this.playlists().filter(
            (playlist) =>
                matching.includes(playlist) ||
                this.removal.progress.isDeleting(playlist._id)
        );
        const sorted = this.sortService.sortPlaylists(
            filtered,
            options,
            sourceSortName
        );
        return options.failingFirst && options.by !== SortBy.CUSTOM
            ? orderFailingFirst(sorted, bucketOf)
            : sorted;
    });

    constructor() {
        // A status filter hides the sources it has no result for, so the
        // checks follow the library rather than the rows on screen.
        keepSourcesChecked(() => this.playlists());
    }

    resetFilters(): void {
        this.viewState.reset();
    }

    /**
     * Applies a drag in custom order to the whole library: the shown rows
     * trade places among the slots they occupy, and sources a filter hides
     * keep theirs, so every position stays unique. Only sources whose
     * position changes are sent, as each one is a storage write.
     */
    drop(event: CdkDragDrop<PlaylistMeta[]>): void {
        const visible = [...this.visiblePlaylists()];
        moveItemInArray(visible, event.previousIndex, event.currentIndex);
        const visibleIds = new Set(visible.map((item) => item._id));
        const ordered = this.sortService.sortPlaylists(
            this.allPlaylists(),
            this.sortOptions(),
            sourceSortName
        );
        let shown = 0;
        const merged = ordered.map((item) =>
            visibleIds.has(item._id) ? visible[shown++] : item
        );
        this.store.dispatch(
            PlaylistActions.updatePlaylistPositions({
                positionUpdates: merged
                    .map((item, position) => ({ item, position }))
                    .filter(({ item, position }) => item.position !== position)
                    .map(({ item, position }) => ({
                        id: item._id,
                        changes: { position },
                    })),
            })
        );
    }

    open(playlist: PlaylistMeta): void {
        if (playlist.serverUrl) {
            const section = this.runtime.supportsXtreamSqliteDataSource
                ? getXtreamContentRoute(playlist.xtreamContentTypes)
                : null;
            void this.router.navigate([
                '/workspace',
                'xtreams',
                playlist._id,
                ...(section ? [section] : []),
            ]);
        } else if (playlist.macAddress) {
            void this.router.navigate(['/workspace', 'stalker', playlist._id]);
        } else {
            void this.router.navigate([
                '/workspace',
                'playlists',
                playlist._id,
            ]);
            this.playlistClicked.emit(playlist._id);
        }
    }

    /** Full screen: which live channels of the source are listed. */
    editChannels(playlist: PlaylistMeta): void {
        void this.router.navigate([
            '/workspace',
            'sources',
            playlist._id,
            'channels',
        ]);
    }

    edit(playlist: PlaylistMeta): void {
        void openPlaylistInfoDialog(this.dialog, playlist);
    }

    /** Deletes with Undo; the active source hands over to its neighbour. */
    remove(playlist: PlaylistMeta): void {
        if (this.refresh.isRefreshing(playlist._id)) {
            return;
        }
        const next = replacementAfterRemoval(
            this.visiblePlaylists(),
            playlist._id,
            (row) => !this.removal.canTakeOver(row._id)
        );
        this.removal.remove(playlist, next);
    }

    /** Refreshing from this page, or from the playlist switcher. */
    isRefreshing(item: PlaylistMeta): boolean {
        return (
            this.refresh.isRefreshing(item._id) ||
            this.refreshAction.isSourceBusy(item._id)
        );
    }

    /**
     * Refresh is offered while it can run, and kept (with its spinner)
     * while this source refreshes. Held by anything else (the startup
     * auto-refresh, an import, a delete), refresh() would refuse it.
     */
    canRefresh(item: PlaylistMeta): boolean {
        return (
            this.refresh.canRefresh(item) &&
            (this.isRefreshing(item) || !this.activity.isBusy(item._id))
        );
    }

    /** Nothing else (a refresh, the startup auto-refresh) holds it. */
    isRemovable(item: PlaylistMeta): boolean {
        return !this.activity.isBusy(item._id);
    }

    busyMessage(item: PlaylistMeta): string {
        return (
            this.removal.progress.message(item._id) ||
            this.refresh.message(item)
        );
    }

    busyProgress(item: PlaylistMeta): number | null {
        return this.removal.progress.isDeleting(item._id)
            ? this.removal.progress.progress(item._id)
            : this.refresh.progress(item._id);
    }

    canCancelBusy(item: PlaylistMeta): boolean {
        return (
            this.removal.progress.canCancel(item._id) ||
            this.refresh.canCancel(item)
        );
    }

    cancelBusy(item: PlaylistMeta): void {
        if (this.removal.progress.isDeleting(item._id)) {
            void this.removal.progress.cancel(item._id);
        } else {
            void this.refresh.cancel(item);
        }
    }

    onAddPlaylist(type?: PlaylistType): void {
        this.addPlaylistClicked.emit(type);
    }

    isDeletePending(playlistId: string): boolean {
        return this.removal.isPending(playlistId);
    }

    isRefreshPending(playlistId: string): boolean {
        return this.refresh.isRefreshing(playlistId);
    }
}
