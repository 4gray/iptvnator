import { DOCUMENT } from '@angular/common';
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
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import {
    findWhatsNewRelease,
    pickWhatsNewCards,
    WhatsNewAudienceService,
    WhatsNewCardComponent,
} from '@iptvnator/workspace/whats-new/ui';
import { PwaUpdateService } from '@iptvnator/workspace/runtime/data-access';
import { filter, map } from 'rxjs';

/** Pages without a player of their own: the dashboard and the source list. */
const QUIET_PAGE = /^\/workspace\/(?:dashboard|sources)\/?(?:[?#]|$)/;

/**
 * Decides whether and when the "What's new" card shows after an update.
 * Loaded by `WhatsNewPanelComponent`. An app without sources is a first
 * start: everything is new there, so the card is skipped for good.
 */
@Component({
    selector: 'app-whats-new-host',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [WhatsNewCardComponent],
    template: `
        @if (visible() && release(); as current) {
            <app-whats-new-card
                [version]="current.version"
                [cards]="cards()"
                [(step)]="step"
                (closed)="close()"
            />
        }
    `,
})
export class WhatsNewHostComponent {
    private readonly document = inject(DOCUMENT);
    private readonly router = inject(Router);
    private readonly store = inject(Store);
    private readonly audience = inject(WhatsNewAudienceService).audience;
    private readonly miniPlayer = inject(MiniPlayerService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly pwaUpdates = inject(PwaUpdateService);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK, {
        optional: true,
    });

    /** The installed version. */
    readonly version = input.required<string>();
    /** An update notification holds the corner. */
    readonly blocked = input(false);
    /** The card was closed, or this start has no use for it. */
    readonly finished = output<void>();

    protected readonly release = computed(() =>
        findWhatsNewRelease(this.version())
    );
    protected readonly step = signal(0);
    protected readonly cards = computed(() => {
        const release = this.release();
        return release ? pickWhatsNewCards(release, this.audience()) : [];
    });

    private readonly playlists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly playlistsLoaded = this.store.selectSignal(
        selectPlaylistsLoadingFlag
    );
    private readonly url = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map((event) => event.urlAfterRedirects)
        ),
        { initialValue: this.router.url }
    );
    private readonly offered = signal(false);

    protected readonly visible = computed(
        () =>
            this.offered() &&
            !this.blocked() &&
            QUIET_PAGE.test(this.url()) &&
            !this.miniPlayer.session() &&
            !this.externalPlayback?.visibleSession() &&
            !this.parentalLock.forced() &&
            !this.pwaUpdates.notice()
    );

    constructor() {
        const decision = effect(() => {
            if (!this.playlistsLoaded()) return;
            decision.destroy();
            untracked(() => this.decide());
        });
    }

    protected close(): void {
        this.finished.emit();
        this.document
            .querySelector<HTMLElement>('main.workspace-content')
            ?.focus({ preventScroll: true });
    }

    private decide(): void {
        if (this.playlists().length === 0 || this.cards().length === 0) {
            this.finished.emit();
            return;
        }
        this.offered.set(true);
    }
}
