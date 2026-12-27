import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistErrorViewComponent } from '@iptvnator/portal/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { XtreamCachedOfflineNoticeComponent } from './xtream-cached-offline-notice.component';
import { XtreamBlockedRetryService } from './xtream-blocked-retry.service';
import { xtreamBlockSignal } from './xtream-block-signal';
import { keepSourceStatusInStep } from './xtream-source-status-sync';

@Component({
    selector: 'app-xtream-content-gate',
    standalone: true,
    imports: [
        PlaylistErrorViewComponent,
        RouterOutlet,
        TranslatePipe,
        XtreamCachedOfflineNoticeComponent,
    ],
    providers: [XtreamBlockedRetryService],
    template: `
        @if (xtreamStore.isAwaitingRestoreImport()) {
            <!-- Still gated, but nothing failed: the shell's import overlay covers this. -->
        } @else if (effectiveBlockReason(); as blockReason) {
            <div
                class="xtream-content-gate"
                [class.xtream-content-gate--signal]="!!signal()"
                [attr.data-block-reason]="blockReason"
            >
                <app-playlist-error-view
                    [title]="titleKey() | translate"
                    [description]="descriptionKey() | translate"
                    [variant]="
                        blockReason === 'unavailable' ? 'offline' : 'error'
                    "
                    [signal]="signal()"
                    [note]="noteText()"
                    [retryable]="true"
                    (retry)="retryContentInitialization()"
                />
            </div>
        } @else {
            <app-xtream-cached-offline-notice />
            <div
                class="xtream-route-content"
                [attr.data-xtream-catalog-ready]="catalogReady()"
            >
                <router-outlet />
            </div>
        }
    `,
    styleUrls: [
        './xtream-status-layout.scss',
        './xtream-content-gate.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamContentGateComponent {
    protected readonly xtreamStore = inject(XtreamStore);
    private readonly autoRetry = inject(XtreamBlockedRetryService);

    readonly contentInitBlockReason = this.xtreamStore.contentInitBlockReason;
    protected readonly catalogReady = computed(
        () =>
            this.xtreamStore.isContentInitialized() &&
            !this.xtreamStore.activeImportSessionId()
    );
    readonly effectiveBlockReason = computed(() =>
        this.xtreamStore.isContentBlocked()
            ? (this.contentInitBlockReason() ?? 'error')
            : null
    );
    /** The broken-picture look for a source failure; null keeps the state view. */
    readonly signal = computed(() =>
        xtreamBlockSignal(this.effectiveBlockReason())
    );
    private readonly errorViewKey = computed(() => {
        switch (this.effectiveBlockReason()) {
            case 'cancelled':
                return 'IMPORT_CANCELLED';
            case 'expired':
                return 'ACCOUNT_EXPIRED';
            case 'inactive':
                return 'ACCOUNT_INACTIVE';
            case 'unavailable':
                return 'PORTAL_UNAVAILABLE';
            case 'response-too-large':
                return 'PROVIDER_RESPONSE_TOO_LARGE';
            case 'movie-list-too-large':
                return 'MOVIE_LIST_TOO_LARGE';
            case 'error':
            default:
                return 'UNKNOWN_ERROR';
        }
    });
    readonly titleKey = computed(
        () => `PORTALS.ERROR_VIEW.${this.errorViewKey()}.TITLE`
    );
    readonly descriptionKey = computed(
        () => `PORTALS.ERROR_VIEW.${this.errorViewKey()}.DESCRIPTION`
    );
    /** Next automatic try for an unreachable source, or the expiry date. */
    readonly noteText = computed(() => {
        const reason = this.effectiveBlockReason();
        if (reason === 'unavailable') {
            return this.autoRetry.countdownLabel();
        }
        if (reason === 'expired') {
            return this.autoRetry.expiryLabel(
                this.xtreamStore.portalExpiresAtSeconds()
            );
        }
        return null;
    });

    constructor() {
        keepSourceStatusInStep(this.xtreamStore);
        this.autoRetry.watch(
            () => this.effectiveBlockReason() === 'unavailable',
            () => this.retryContentInitialization(),
            () => this.catalogReady(),
            () => this.xtreamStore.playlistId()
        );
    }

    retryContentInitialization(): void {
        void this.xtreamStore.retryContentInitialization();
    }
}
