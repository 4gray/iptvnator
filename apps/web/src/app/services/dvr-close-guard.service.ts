import { inject, Injectable, OnDestroy } from '@angular/core';
import type { MatDialog } from '@angular/material/dialog';
import { RecordingsService } from '@iptvnator/services';
import type {
    DvrCloseConfirmRequest,
    DvrCloseConfirmResponse,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components/confirm-dialog';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { AppUpdateInstallService } from './app-update-install.service';

/**
 * Prompts the user before closing or quitting Electron while active or
 * scheduled DVR recordings exist.
 *
 * Dialog modules are imported dynamically on first prompt so the initial web
 * bundle does not pull `@angular/material/dialog` or `ConfirmDialogComponent`.
 */
@Injectable({ providedIn: 'root' })
export class DvrCloseGuardService implements OnDestroy {
    private readonly translate = inject(TranslateService);
    private readonly recordings = inject(RecordingsService);
    private readonly installService = inject(AppUpdateInstallService);
    private readonly lazyDialog = inject(LazyMatDialog);
    private readonly dialogService = inject(DialogService);

    private started = false;
    private suspended = false;
    private pendingPrompt: Promise<boolean> | null = null;
    private unsubscribeCloseConfirm: (() => void) | null = null;
    private unregisterInstallGuard: (() => void) | null = null;

    /** Dynamic loaders exposed as fields so unit specs can substitute them. */
    loadDialog: () => Promise<MatDialog> = () => this.lazyDialog.resolve();
    loadConfirmDialog: () => ReturnType<DialogService['loadConfirmDialog']> =
        () => this.dialogService.loadConfirmDialog();

    start(): void {
        if (this.started || typeof window === 'undefined') {
            return;
        }
        const electron = window.electron;
        if (!electron) {
            return;
        }

        this.started = true;
        this.unsubscribeCloseConfirm =
            electron.onDvrCloseConfirmRequested?.((request) => {
                void this.handleCloseConfirmRequest(request);
            }) ?? null;

        this.unregisterInstallGuard = this.installService.registerUnloadGuard({
            confirmAppQuit: () => this.confirmAppQuit(),
            suspendForAppQuit: () => {
                this.suspended = true;
            },
            resumeAfterAbortedAppQuit: () => {
                this.suspended = false;
            },
        });
    }

    stop(): void {
        this.unsubscribeCloseConfirm?.();
        this.unsubscribeCloseConfirm = null;
        this.unregisterInstallGuard?.();
        this.unregisterInstallGuard = null;
        this.pendingPrompt = null;
        this.suspended = false;
        this.started = false;
    }

    ngOnDestroy(): void {
        this.stop();
    }

    private async handleCloseConfirmRequest(
        request: DvrCloseConfirmRequest
    ): Promise<void> {
        const confirmed = this.suspended
            ? true
            : await this.promptUser(
                  request.activeCount,
                  request.scheduledCount
              );
        await this.sendConfirmResponse({
            requestId: request.requestId,
            confirmed,
        });
    }

    private async confirmAppQuit(): Promise<boolean> {
        const activeCount = this.recordings.activeRecordings().length;
        const scheduledCount = this.recordings.scheduledRecordings().length;
        if (activeCount === 0 && scheduledCount === 0) {
            return true;
        }
        return this.promptUser(activeCount, scheduledCount);
    }

    private promptUser(
        activeCount: number,
        scheduledCount: number
    ): Promise<boolean> {
        if (this.pendingPrompt) {
            return this.pendingPrompt;
        }
        const prompt = this.openConfirmDialog(
            activeCount,
            scheduledCount
        ).finally(() => {
            if (this.pendingPrompt === prompt) {
                this.pendingPrompt = null;
            }
        });
        this.pendingPrompt = prompt;
        return prompt;
    }

    private async openConfirmDialog(
        activeCount: number,
        scheduledCount: number
    ): Promise<boolean> {
        let dialog: MatDialog;
        let confirmDialogModule: Awaited<
            ReturnType<typeof this.loadConfirmDialog>
        >;
        try {
            [dialog, confirmDialogModule] = await Promise.all([
                this.loadDialog(),
                this.loadConfirmDialog(),
            ]);
        } catch (error) {
            console.error(
                '[DvrCloseGuardService] Could not open close confirmation dialog:',
                error
            );
            return false;
        }

        const dialogRef = dialog.open(
            confirmDialogModule.ConfirmDialogComponent,
            {
                width: '440px',
                maxWidth: 'calc(100vw - 32px)',
                maxHeight: 'calc(100vh - 32px)',
                data: {
                    title: this.translate.instant(
                        'RECORDINGS.CLOSE_CONFIRM.TITLE'
                    ),
                    subtitle: '',
                    message: this.buildMessage(activeCount, scheduledCount),
                    confirmLabel: this.translate.instant(
                        'RECORDINGS.CLOSE_CONFIRM.CONFIRM'
                    ),
                    cancelLabel: this.translate.instant(
                        'RECORDINGS.CLOSE_CONFIRM.STAY'
                    ),
                    tone: activeCount > 0 ? 'destructive' : 'default',
                    onConfirm: () => undefined,
                },
            }
        );

        return (
            (await firstValueFrom(dialogRef.afterClosed(), {
                defaultValue: false,
            })) === true
        );
    }

    private buildMessage(
        activeCount: number,
        scheduledCount: number
    ): string {
        if (activeCount > 0 && scheduledCount > 0) {
            return this.translate.instant(
                'RECORDINGS.CLOSE_CONFIRM.MESSAGE_BOTH',
                { active: activeCount, scheduled: scheduledCount }
            );
        }
        if (activeCount > 0) {
            return this.translate.instant(
                'RECORDINGS.CLOSE_CONFIRM.MESSAGE_ACTIVE',
                { active: activeCount }
            );
        }
        return this.translate.instant(
            'RECORDINGS.CLOSE_CONFIRM.MESSAGE_SCHEDULED',
            { scheduled: scheduledCount }
        );
    }

    private async sendConfirmResponse(
        response: DvrCloseConfirmResponse
    ): Promise<void> {
        try {
            await window.electron?.respondDvrCloseConfirm?.(response);
        } catch (error) {
            console.error(
                '[DvrCloseGuardService] Failed to send close confirmation response:',
                error
            );
        }
    }
}
