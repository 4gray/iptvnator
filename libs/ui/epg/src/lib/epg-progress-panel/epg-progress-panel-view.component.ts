import {
    Component,
    computed,
    inject,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    EpgImportProgress,
    EpgProgressService,
} from '@iptvnator/epg/data-access';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { formatEpgImportDisplayUrl } from './epg-import-display-url';
import {
    EpgTrustConfirmDialogComponent,
    EpgTrustConfirmDialogData,
} from './epg-trust-confirm-dialog.component';

/**
 * The import progress panel itself. `EpgProgressPanelComponent` defers it
 * until the first import starts, so this file and its Material dependencies
 * (tooltip, progress bar, icon, dialog) must stay out of every file that
 * loads with the app.
 */
@Component({
    selector: 'app-epg-progress-panel-view',
    imports: [
        MatButtonModule,
        MatDialogModule,
        MatIconModule,
        MatTooltip,
        MatProgressBar,
        TranslatePipe,
    ],
    templateUrl: './epg-progress-panel-view.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './epg-progress-panel-view.component.scss',
})
export class EpgProgressPanelViewComponent {
    private readonly epgProgress = inject(EpgProgressService);
    private readonly dialog = inject(MatDialog);
    private readonly translate = inject(TranslateService);

    readonly imports = this.epgProgress.imports;
    readonly isVisible = this.epgProgress.isVisible;
    readonly queuedCount = this.epgProgress.queuedCount;
    readonly activeCount = this.epgProgress.activeCount;
    readonly minimized = signal(false);

    readonly loadingCount = computed(
        () => this.imports().filter((i) => i.status === 'loading').length
    );

    get canCancel(): boolean {
        return this.epgProgress.canCancel;
    }

    isCancelling(url: string): boolean {
        return this.epgProgress.isCancelling(url);
    }

    isSavingPhase(item: EpgImportProgress): boolean {
        return item.status === 'loading' && item.phase === 'saving';
    }

    getSavingPercent(item: EpgImportProgress): number | null {
        if (
            !this.isSavingPhase(item) ||
            !item.stats ||
            item.stats.totalPrograms <= 0 ||
            typeof item.committedPrograms !== 'number'
        ) {
            return null;
        }
        return Math.min(
            100,
            Math.max(
                0,
                Math.round(
                    (item.committedPrograms / item.stats.totalPrograms) * 100
                )
            )
        );
    }

    getPhaseLabelKey(item: EpgImportProgress): string {
        if (item.phase === 'saving') {
            return 'EPG.PHASE_SAVING';
        }
        if (
            item.stats &&
            (item.stats.totalChannels > 0 || item.stats.totalPrograms > 0)
        ) {
            return 'EPG.PHASE_PARSING';
        }
        return 'EPG.LOADING';
    }

    toggleMinimize(): void {
        this.minimized.update((v) => !v);
    }

    get activeImports() {
        return this.imports().filter((item) => item.status !== 'queued');
    }

    get queuedImports() {
        return this.imports()
            .filter((item) => item.status === 'queued')
            .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
    }

    getStatusIcon(status: EpgImportProgress['status']): string {
        switch (status) {
            case 'queued':
                return 'schedule';
            case 'loading':
                return 'sync';
            case 'complete':
                return 'check_circle';
            case 'error':
                return 'error';
            case 'cancelled':
                return 'cancel';
        }
    }

    getStatusClass(status: EpgImportProgress['status']): string {
        return `status-${status}`;
    }

    getDisplayUrl(url: string): string {
        return formatEpgImportDisplayUrl(url);
    }

    formatCount(value: number): string {
        // App language codes are not all BCP 47 tags (`zhtw`, `ary`, `by`);
        // the date pipes already map those aliases for Intl.
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
        try {
            return new Intl.NumberFormat(locale).format(value);
        } catch {
            return String(value);
        }
    }

    cancel(item: EpgImportProgress | string): void {
        if (typeof item === 'string') {
            void this.epgProgress.cancel(item);
            return;
        }
        void this.epgProgress.cancel(item.url, {
            generation: item.generation,
            importId: item.importId,
        });
    }

    dismiss(url: string): void {
        this.epgProgress.dismiss(url);
    }

    dismissAll(): void {
        this.epgProgress.dismissAll();
    }

    retry(url: string): void {
        this.epgProgress.retry(url);
    }

    isActionableSecurityError(item: EpgImportProgress): boolean {
        return (
            item.errorCode ===
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked ||
            item.errorCode ===
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate
        );
    }

    getActionLabel(item: EpgImportProgress): string {
        if (
            item.errorCode ===
            ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked
        ) {
            return this.translate.instant('EPG.ALLOW_PRIVATE_SOURCE');
        }

        return this.translate.instant('EPG.TRUST_TLS_HOST');
    }

    confirmTrust(item: EpgImportProgress): void {
        if (
            item.errorCode ===
            ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked
        ) {
            this.openTrustDialog(
                {
                    title: this.translate.instant(
                        'EPG.ALLOW_PRIVATE_SOURCE_TITLE'
                    ),
                    subtitle: this.getDisplayUrl(item.url),
                    message: this.translate.instant(
                        'EPG.ALLOW_PRIVATE_SOURCE_WARNING'
                    ),
                    confirmLabel: this.translate.instant(
                        'EPG.ALLOW_PRIVATE_SOURCE'
                    ),
                },
                () => {
                    void this.epgProgress.trustPrivateNetworkSourceAndRetry(
                        item.url
                    );
                }
            );
            return;
        }

        this.openTrustDialog(
            {
                title: this.translate.instant('EPG.TRUST_TLS_HOST_TITLE'),
                subtitle: item.errorHost
                    ? this.translate.instant('DIALOGS.TLS_HOST', {
                          host: item.errorHost,
                      })
                    : this.getDisplayUrl(item.url),
                message: this.translate.instant('EPG.TRUST_TLS_HOST_WARNING'),
                confirmLabel: this.translate.instant('EPG.TRUST_TLS_HOST'),
            },
            () => {
                void this.epgProgress.trustInsecureTlsHostAndRetry(
                    item.url,
                    item.errorHost
                );
            }
        );
    }

    private openTrustDialog(
        data: EpgTrustConfirmDialogData,
        onConfirm: () => void
    ): void {
        this.dialog
            .open<EpgTrustConfirmDialogComponent, EpgTrustConfirmDialogData>(
                EpgTrustConfirmDialogComponent,
                { ...dialogSize('sm'), data }
            )
            .afterClosed()
            .subscribe((confirmed) => {
                if (confirmed) {
                    onConfirm();
                }
            });
    }
}
