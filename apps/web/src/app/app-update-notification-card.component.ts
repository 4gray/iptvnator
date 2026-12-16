import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ELECTRON_BRIDGE_APP_UPDATE_STATUSES,
    ElectronBridgeAppUpdateStatus,
} from '@iptvnator/shared/interfaces';
import { AppUpdateInstallService } from '@iptvnator/workspace/runtime/data-access';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('App update');

/**
 * The update notification itself: the card with its download, install and
 * release-notes actions. `AppUpdateNotificationPanelComponent` defers it
 * until an update is available, so this file and its Material imports must
 * stay out of every file that loads with the app.
 */
@Component({
    selector: 'app-update-notification-card',
    imports: [MatButtonModule, MatIconModule, MatProgressBar, TranslatePipe],
    template: `
        <section
            class="app-update-notification"
            data-test-id="app-update-notification"
        >
            <header class="app-update-notification__header">
                <span class="app-update-notification__title">
                    <mat-icon>system_update</mat-icon>
                    {{ 'SETTINGS.APP_UPDATE_TITLE' | translate }}
                </span>
                <button
                    mat-icon-button
                    type="button"
                    class="app-update-notification__close"
                    (click)="dismissed.emit()"
                    [attr.aria-label]="'CLOSE' | translate"
                >
                    <mat-icon>close</mat-icon>
                </button>
            </header>

            <div
                class="app-update-notification__body"
                [attr.role]="
                    status().status === appUpdateStatuses.Error ? 'alert' : null
                "
            >
                <strong>
                    {{
                        labelKey()
                            | translate
                                : {
                                      version:
                                          status().latestVersion ||
                                          status().currentVersion,
                                  }
                    }}
                </strong>
                @if (status().status === appUpdateStatuses.Error) {
                    <span>{{ status().error }}</span>
                }
                @if (status().progress; as progress) {
                    <mat-progress-bar
                        mode="determinate"
                        [value]="progress.percent"
                    />
                }
            </div>

            <div class="app-update-notification__actions">
                <button
                    mat-flat-button
                    class="app-update-notification__secondary"
                    type="button"
                    (click)="openReleaseNotes()"
                    data-test-id="app-update-notification-release-notes"
                >
                    <mat-icon>article</mat-icon>
                    {{ 'SETTINGS.APP_UPDATE_RELEASE_NOTES' | translate }}
                </button>

                @if (status().status === appUpdateStatuses.Downloaded) {
                    <button
                        mat-flat-button
                        type="button"
                        (click)="installUpdate()"
                        data-test-id="app-update-notification-install"
                    >
                        <mat-icon>restart_alt</mat-icon>
                        {{ 'SETTINGS.APP_UPDATE_INSTALL' | translate }}
                    </button>
                } @else {
                    <button
                        mat-flat-button
                        type="button"
                        [disabled]="
                            status().status === appUpdateStatuses.Downloading ||
                            status().status === appUpdateStatuses.Checking
                        "
                        (click)="downloadUpdate()"
                        data-test-id="app-update-notification-download"
                    >
                        <mat-icon>{{ primaryActionIcon() }}</mat-icon>
                        {{ primaryActionLabelKey() | translate }}
                    </button>
                }
            </div>
        </section>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './app-update-notification-card.component.scss',
})
export class AppUpdateNotificationCardComponent {
    private readonly dialog = inject(MatDialog);
    private readonly installService = inject(AppUpdateInstallService);

    readonly status = input.required<ElectronBridgeAppUpdateStatus>();
    /** A status the card learnt from the updater (download, install). */
    readonly statusChange = output<ElectronBridgeAppUpdateStatus>();
    readonly dismissed = output<void>();

    readonly appUpdateStatuses = ELECTRON_BRIDGE_APP_UPDATE_STATUSES;
    readonly labelKey = computed(() => {
        switch (this.status().status) {
            case ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error:
                return 'SETTINGS.APP_UPDATE_ERROR';
            case ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Checking:
                return 'SETTINGS.APP_UPDATE_CHECKING';
            case ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Downloaded:
                return 'SETTINGS.APP_UPDATE_DOWNLOADED';
            default:
                return 'SETTINGS.APP_UPDATE_AVAILABLE';
        }
    });
    readonly primaryActionLabelKey = computed(() =>
        this.status().status === ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error
            ? 'SETTINGS.APP_UPDATE_CHECK'
            : this.status().supportedSelfUpdate === false
              ? 'SETTINGS.APP_UPDATE_OPEN_RELEASE'
              : 'SETTINGS.APP_UPDATE_DOWNLOAD'
    );
    readonly primaryActionIcon = computed(() =>
        this.status().status === ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error
            ? 'refresh'
            : this.status().supportedSelfUpdate === false
              ? 'open_in_new'
              : 'download'
    );

    /**
     * Loaded on demand: the dialog renders Markdown with `marked`, which this
     * card would otherwise bring along with the first notification. A field
     * so specs can substitute it.
     */
    loadReleaseNotesDialog = () =>
        import('./settings/app-update-release-notes-dialog.component');

    async openReleaseNotes(): Promise<void> {
        const status = this.status();
        let dialogModule: Awaited<
            ReturnType<typeof this.loadReleaseNotesDialog>
        >;
        try {
            dialogModule = await this.loadReleaseNotesDialog();
        } catch (error) {
            // The same notes are on the releases page; the next click retries.
            logger.error('Could not load the release notes dialog:', error);
            if (status.manualDownloadUrl) {
                window.open(status.manualDownloadUrl, '_blank', 'noreferrer');
            }
            return;
        }
        const { AppUpdateReleaseNotesDialogComponent } = dialogModule;

        AppUpdateReleaseNotesDialogComponent.open(this.dialog, {
            initialVersion: status.latestVersion,
        });
    }

    async downloadUpdate(): Promise<void> {
        const status = this.status();

        if (status.status === ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error) {
            const retry = await window.electron?.checkForAppUpdate?.();
            if (retry) this.statusChange.emit(retry);
            return;
        }

        if (!status.supportedSelfUpdate) {
            window.open(status.manualDownloadUrl, '_blank', 'noreferrer');
            return;
        }

        if (!window.electron?.downloadAppUpdate) {
            return;
        }

        this.statusChange.emit(await window.electron.downloadAppUpdate());
    }

    async installUpdate(): Promise<void> {
        // Never window.electron.installAppUpdate() directly: the install
        // quits the app, and AppUpdateInstallService stands the settings
        // unload guard down first — this panel is global, so the settings
        // form can be dirty right now.
        const status = await this.installService.installAppUpdate();

        if (status) {
            this.statusChange.emit(status);
        }
    }
}
