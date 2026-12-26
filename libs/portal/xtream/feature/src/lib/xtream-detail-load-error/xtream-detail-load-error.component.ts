import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    SourceChoiceService,
    SourceStatusService,
    catalogRowLookup,
    createTitleInOtherSources,
} from '@iptvnator/portal/shared/data-access';
import { TitleOtherSourcesComponent } from '@iptvnator/portal/shared/ui';
import { titleMatchNavigation } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { DatabaseService, type XtreamContent } from '@iptvnator/services';
import {
    type CatalogTitleMatch,
    type SourceStatus,
    cleanTitleForSearch,
} from '@iptvnator/shared/interfaces';
import {
    DetailActionButtonComponent,
    PortalDetailShellComponent,
} from '@iptvnator/ui/components';

/**
 * A movie or series page whose details could not be loaded: what happened,
 * Retry, and the user's other sources that hold the same title.
 *
 * The title comes from the saved catalog, which is there also when the page
 * was opened from Favorites or history without that catalog in memory.
 */
@Component({
    selector: 'app-xtream-detail-load-error',
    imports: [
        DetailActionButtonComponent,
        PortalDetailShellComponent,
        TitleOtherSourcesComponent,
        TranslatePipe,
    ],
    templateUrl: './xtream-detail-load-error.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamDetailLoadErrorComponent {
    readonly type = input.required<'movie' | 'series'>();
    readonly contentId = input.required<number>();
    readonly retry = output<void>();
    readonly back = output<void>();

    private readonly store = inject(XtreamStore);
    private readonly database = inject(DatabaseService);
    private readonly sourceStatus = inject(SourceStatusService);
    private readonly sourceChoice = inject(SourceChoiceService);
    private readonly router = inject(Router);

    private readonly playlistId = computed(
        () => this.store.currentPlaylist()?.id ?? null
    );
    private readonly source = computed(() =>
        this.sourceChoice.sources().get(this.playlistId() ?? '')
    );
    private readonly row = signal<XtreamContent | null>(null);

    protected readonly title = computed(
        () => cleanTitleForSearch(this.row()?.title) || this.row()?.title || ''
    );
    protected readonly otherSources = createTitleInOtherSources({
        lookup: computed(() => {
            const row = this.row();
            return row && catalogRowLookup(this.type(), row);
        }),
        excludePlaylistId: this.playlistId,
    });

    /** Why the source failed, or the request's own error when it answers. */
    protected readonly message = computed<{
        key?: string;
        params?: { name: string };
        text?: string;
    }>(() => {
        const source = this.source();
        const key = source && failureKey(source.status);
        if (key) {
            return {
                key,
                params: {
                    name:
                        source.playlist.title || source.playlist.filename || '',
                },
            };
        }
        const error = this.store.detailsError();
        return error && !isChecking(source?.status)
            ? { text: error }
            : { key: 'PORTALS.DETAILS_LOAD_FAILED' };
    });

    constructor() {
        // The failed request says little about the source, and a success
        // from a minute ago would still count: ask it once.
        effect(() => {
            const playlistId = this.playlistId();
            untracked(() => {
                const playlist = this.source()?.playlist;
                if (playlistId && playlist) {
                    this.sourceStatus.recheck(playlist);
                }
            });
        });
        effect((onCleanup) => {
            const playlistId = this.playlistId();
            const contentId = this.contentId();
            const type = this.type();
            let current = true;
            onCleanup(() => (current = false));
            untracked(() => {
                this.row.set(null);
                if (!playlistId || !Number.isFinite(contentId)) {
                    return;
                }
                void this.database
                    .getContentByXtreamId(contentId, playlistId, type)
                    .then((row) => {
                        if (current) {
                            this.row.set(row);
                        }
                    });
            });
        });
    }

    protected open(match: CatalogTitleMatch): void {
        const target = titleMatchNavigation(match, this.router.url);
        void this.router.navigate(target.link, { state: target.state });
    }
}

function isChecking(status: SourceStatus | undefined): boolean {
    return status?.reachability === 'checking' || status?.pending === true;
}

function failureKey({ reachability, reason }: SourceStatus): string | null {
    if (reachability === 'expired') {
        return 'PORTALS.SIGNAL_VIEW.OFF_AIR.TITLE';
    }
    if (reachability !== 'bad') {
        return null;
    }
    switch (reason) {
        case 'auth':
        case 'disabled':
            return 'PORTALS.SIGNAL_VIEW.SCRAMBLED.TITLE';
        case 'http':
        case 'invalid':
            return 'PORTALS.SIGNAL_VIEW.INTERFERENCE.TITLE';
        default:
            return 'PORTALS.SIGNAL_VIEW.NO_SIGNAL.TITLE';
    }
}
