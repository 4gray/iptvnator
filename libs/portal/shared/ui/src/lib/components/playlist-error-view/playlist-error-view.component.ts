import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { NotificationService } from '@iptvnator/services/notifications';
import { Router, RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    openPlaylistInfoDialog,
    PlaylistSwitcherOpenService,
} from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { SourceActivityService } from '@iptvnator/services';
import { PlaylistDeleteActionService } from '@iptvnator/services/playlist-delete-action';
import {
    PlaylistMeta,
    sourceDialogSubtitle,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { StateViewComponent } from '@iptvnator/ui/state';
import { SourceSignalViewComponent } from '../source-signal-view/source-signal-view.component';
import { SourceSignalKind } from '../source-signal-view/source-signal-painter';

interface SignalCopyKeys {
    readonly plate: string;
    readonly title: string;
    readonly description: string;
}

const SIGNAL_COPY: Readonly<Record<SourceSignalKind, SignalCopyKeys>> = {
    'no-signal': {
        plate: 'PORTALS.SIGNAL_VIEW.NO_SIGNAL.PLATE',
        title: 'PORTALS.SIGNAL_VIEW.NO_SIGNAL.TITLE',
        description: 'PORTALS.SIGNAL_VIEW.NO_SIGNAL.DESCRIPTION',
    },
    'off-air': {
        plate: 'PORTALS.SIGNAL_VIEW.OFF_AIR.PLATE',
        title: 'PORTALS.SIGNAL_VIEW.OFF_AIR.TITLE',
        description: 'PORTALS.SIGNAL_VIEW.OFF_AIR.DESCRIPTION',
    },
    scrambled: {
        plate: 'PORTALS.SIGNAL_VIEW.SCRAMBLED.PLATE',
        title: 'PORTALS.SIGNAL_VIEW.SCRAMBLED.TITLE',
        description: 'PORTALS.SIGNAL_VIEW.SCRAMBLED.DESCRIPTION',
    },
    interference: {
        plate: 'PORTALS.SIGNAL_VIEW.INTERFERENCE.PLATE',
        title: 'PORTALS.SIGNAL_VIEW.INTERFERENCE.TITLE',
        description: 'PORTALS.SIGNAL_VIEW.INTERFERENCE.DESCRIPTION',
    },
};

/**
 * A source that cannot show its content. With a `signal` it is the source
 * signal screen (a broken TV picture per cause, UI guidelines); without one
 * the shared state view with Retry, the source's settings, Home and Delete.
 * Empty and no-results states use `app-state-view` directly.
 */
@Component({
    selector: 'app-playlist-error-view',
    templateUrl: './playlist-error-view.component.html',
    styleUrls: ['./playlist-error-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        RouterLink,
        SourceSignalViewComponent,
        StateViewComponent,
        TranslateModule,
    ],
})
export class PlaylistErrorViewComponent {
    private dialog = inject(MatDialog);
    private dialogService = inject(DialogService);
    private readonly activity = inject(SourceActivityService);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly playlistDeleteAction = inject(PlaylistDeleteActionService);
    private router = inject(Router);
    private readonly notifications = inject(NotificationService);
    private store = inject(Store);
    private translate = inject(TranslateService);

    private readonly playlistSwitcher = inject(PlaylistSwitcherOpenService);

    private readonly currentPlaylist = this.playlistContext.activePlaylist;

    readonly description = input<string | undefined>(undefined);
    readonly showActionButtons = input(true);
    readonly title = input<string | undefined>(undefined);
    /** `offline` when the source is unreachable rather than failing. */
    readonly variant = input<'error' | 'offline'>('error');
    /** Leads with Retry; the host reloads on `retry`. */
    readonly retryable = input(false);
    readonly retry = output<void>();
    /**
     * Draws the source signal screen for a source that failed to answer,
     * expired, refused the login or answered with an error.
     */
    readonly signal = input<SourceSignalKind | null>(null);
    /** One line under the description on the signal screen. */
    readonly note = input<string | null>(null);

    readonly signalCopy = computed(() => {
        const signal = this.signal();
        return signal ? SIGNAL_COPY[signal] : null;
    });
    readonly sourceName = computed(
        () => this.currentPlaylist()?.title?.trim() || null
    );
    /** An expired or refused account is fixed in its login, not by retrying. */
    readonly loginFirst = computed(
        () =>
            this.showActionButtons() &&
            (this.signal() === 'off-air' || this.signal() === 'scrambled')
    );
    /** The header's source switcher is on screen to take the request. */
    canSwitchSource(): boolean {
        return this.playlistSwitcher.available;
    }

    switchSource(): void {
        this.playlistSwitcher.request();
    }

    openPlaylistDetails() {
        const playlist = this.currentPlaylist();
        if (!playlist) return;
        void openPlaylistInfoDialog(this.dialog, playlist);
    }

    removeClicked(): void {
        const currentPlaylist = this.currentPlaylist();
        if (
            !currentPlaylist?._id ||
            this.activity.isBusy(currentPlaylist._id)
        ) {
            return;
        }

        this.dialogService.openConfirmDialog({
            title: this.translate.instant('HOME.PLAYLISTS.REMOVE'),
            subtitle: sourceDialogSubtitle(currentPlaylist, (key) =>
                this.translate.instant(key)
            ),
            message: this.translate.instant(
                'HOME.PLAYLISTS.REMOVE_DIALOG.MESSAGE'
            ),
            confirmLabel: this.translate.instant('HOME.PLAYLISTS.REMOVE'),
            tone: 'destructive',
            onConfirm: (): void => void this.removePlaylist(currentPlaylist),
        });
    }

    /**
     * Same path as every other source removal: the shared delete action marks
     * the source busy, lets persistence drop the Xtream cache and cleanups,
     * and only a completed delete is committed to the store.
     */
    async removePlaylist(playlist: PlaylistMeta): Promise<void> {
        if (this.activity.isBusy(playlist._id)) {
            return;
        }

        const deleted =
            await this.playlistDeleteAction.deletePlaylist(playlist);
        if (!deleted) {
            return;
        }

        this.store.dispatch(
            PlaylistActions.playlistRemovalCommitted({
                playlistId: playlist._id,
            })
        );
        this.notifications.success('HOME.PLAYLISTS.REMOVE_DIALOG.SUCCESS');
        void this.router.navigate(['/']);
    }
}
