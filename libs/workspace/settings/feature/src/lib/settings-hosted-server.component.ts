import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
} from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import {
    type HostedServerMode,
    type HostedServerCommand,
    type HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { pollHostedStatus } from './hosted-status-poll';
import { SettingsHostedDevicesComponent } from './settings-hosted-devices.component';
import { SettingsSyncStatusComponent } from './settings-sync-status.component';

import { CloudflareSetupGuideComponent } from './cloudflare-setup-guide.component';
import { CloudflareBrowserSetupComponent } from './cloudflare-browser-setup.component';
import { parseTunnelToken } from './cloudflare-guided-setup';

import {
    HostedServerDrafts,
    resolveHostedServerDraft,
    buildHostedConfiguration,
    type Mode,
} from './hosted-server-draft';

import { HostedServerViewState } from './hosted-server-view-state';

@Component({
    selector: 'app-settings-hosted-server',
    providers: [provideFormFieldDefaults()],
    imports: [
        SettingsHostedDevicesComponent,
        CloudflareSetupGuideComponent,
        CloudflareBrowserSetupComponent,
        SettingsSyncStatusComponent,
        FormsModule,
        MatButtonModule,
        MatCheckboxModule,
        MatFormFieldModule,
        MatIconModule,
        FieldComponent,
        FieldControlDirective,
        MatSelectModule,
        RadioGroupDirective,
        RadioOptionDirective,
        TranslateModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './settings-hosted-server.component.html',
    styleUrl: './settings-server-section.component.scss',
    // Its sections join the Connectivity group's column of sections.
    styles: [':host { display: contents; }'],
})
export class SettingsHostedServerComponent extends HostedServerViewState {
    private readonly clipboard = inject(Clipboard);
    private readonly dialog = inject(DialogService);
    private readonly translate = inject(TranslateService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly drafts = inject(HostedServerDrafts);
    private initialized = false;
    private readingRevision?: number;
    private revision = 0;

    constructor() {
        super();
        this.destroyRef.onDestroy(() => {
            if (this.initialized) this.rememberDraft();
        });
        pollHostedStatus(0, 3000, (hidden) => {
            // The first read fills the form, so it runs even while hidden.
            if (hidden && this.initialized) return;
            if (!this.busy()) void this.readStatus();
        });
    }

    selectMode(mode: Mode): void {
        if (mode === this.mode()) return;
        if (this.mode() === 'cloudflare' && !this.advancedCloudflare())
            void window.electron
                ?.hostedCloudflareSetupControl?.({ action: 'cancel' })
                .catch(() => undefined);
        this.rememberDraft();
        this.showMode(mode, this.status());
    }
    onBrowserUnavailable(): void {
        this.manualOnly.set(true);
        this.advancedCloudflare.set(true);
        // Keep saved managed configurations intact when opening another build.
        if (
            this.connector()?.state === 'unavailable' &&
            !this.connector()?.savedToken &&
            this.status().configuration?.mode !== 'cloudflare' &&
            !this.status().savedConfigurations?.cloudflare &&
            !this.token()
        ) {
            this.managed.set(false);
        }
    }

    toggleCloudflareAdvanced(): void {
        const advanced = !this.advancedCloudflare();
        if (advanced)
            void window.electron
                ?.hostedCloudflareSetupControl?.({ action: 'cancel' })
                .catch(() => undefined);
        this.advancedCloudflare.set(advanced);
    }

    async start(): Promise<void> {
        if (!this.canSubmit()) return;
        const mode = this.mode();
        let configuration: HostedServerMode;
        try {
            configuration = buildHostedConfiguration(mode, this.readDraft());
        } catch {
            this.error.set('HOSTED_SERVER.HTTPS_INVALID');
            return;
        }
        const connectorToken =
            mode === 'cloudflare' && this.managed()
                ? parseTunnelToken(this.token())
                : undefined;
        if (mode === 'cloudflare') this.token.set('');
        await this.control({
            start: true,
            configuration,
            ...(connectorToken ? { connectorToken } : {}),
        });
    }

    onBrowserSetup(status: HostedServerStatus): void {
        this.revision++;
        this.error.set('');
        this.feedback.set('');
        this.remoteFeedback.set('');
        this.applyStatus(status);
        void this.readStatus();
    }

    async stop(): Promise<void> {
        await this.control('stop');
    }

    confirmResetSetup(): void {
        void this.dialog.openConfirmDialog({
            title: this.translate.instant('HOSTED_SERVER.RESET_SETUP'),
            subtitle: this.translate.instant('HOSTED_SERVER.TITLE'),
            message: this.translate.instant(
                'HOSTED_SERVER.RESET_SETUP_CONFIRM'
            ),
            confirmLabel: this.translate.instant('HOSTED_SERVER.RESET_SETUP'),
            tone: 'destructive',
            onConfirm: () => void this.resetSetup(),
        });
    }

    private async resetSetup(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.revision++;
        this.error.set('');
        this.feedback.set('');
        try {
            const status =
                await window.electron.hostedServerControl!('reset-setup');
            this.status.set(status);
            this.connector.update((connector) =>
                connector
                    ? {
                          ...connector,
                          state:
                              connector.state === 'unavailable'
                                  ? 'unavailable'
                                  : 'stopped',
                          savedToken: false,
                          ready: false,
                      }
                    : undefined
            );
            this.drafts.values.clear();
            this.drafts.mode = undefined;
            this.lanShareAddress.set('');
            this.showMode('lan', status);
            this.feedback.set('HOSTED_SERVER.SETUP_RESET');
        } catch {
            this.error.set('HOSTED_SERVER.SETUP_RESET_FAILED');
        } finally {
            this.busy.set(false);
            void this.readStatus();
        }
    }

    async shareOnLan(): Promise<void> {
        if (!this.canShareOnLan()) return;

        const address = this.lanShareAddress();
        this.selectMode('lan');
        this.address.set(address);
        await this.start();
        if (this.endpoint()) this.lanShareAddress.set('');
    }

    async retryConnector(): Promise<void> {
        if (!this.canRetryConnector()) return;
        const previous = this.connector()!;
        this.busy.set(true);
        this.revision++;
        this.error.set('');
        this.connector.set({ ...previous, state: 'starting' });
        try {
            this.connector.set(
                await window.electron.hostedCloudflareControl!({ start: true })
            );
        } catch {
            this.connector.set({ ...previous, state: 'error' });
            this.error.set('HOSTED_SERVER.ERROR_connector');
        } finally {
            this.busy.set(false);
            void this.readStatus();
        }
    }

    async forgetToken(): Promise<void> {
        if (this.busy() || this.status().state === 'running') return;
        this.busy.set(true);
        this.revision++;
        try {
            this.connector.set(
                await window.electron.hostedCloudflareControl!('forget')
            );
            this.token.set('');
        } catch {
            this.error.set('HOSTED_SERVER.CLOUDFLARE_FORGET_FAILED');
        } finally {
            this.busy.set(false);
        }
    }

    async testRemote(): Promise<void> {
        if (
            this.testingRemote() ||
            this.status().state !== 'running' ||
            this.status().mode !== 'cloudflare'
        )
            return;
        this.testingRemote.set(true);
        this.remoteFeedback.set('');
        const endpoint = this.endpoint();
        try {
            const result =
                await window.electron.hostedServerControl!('test-remote');
            if (
                this.destroyRef.destroyed ||
                this.endpoint() !== endpoint ||
                result.endpoint !== endpoint ||
                result.state !== 'running'
            )
                return;
            this.remoteFeedback.set(
                result.publicRoute === 'access-protected'
                    ? 'HOSTED_SERVER.REMOTE_PROTECTED'
                    : 'HOSTED_SERVER.REMOTE_UNVERIFIED'
            );
        } catch {
            if (!this.destroyRef.destroyed)
                this.remoteFeedback.set('HOSTED_SERVER.REMOTE_UNVERIFIED');
        } finally {
            if (!this.destroyRef.destroyed) this.testingRemote.set(false);
        }
    }

    copyAddress(address: string): void {
        this.feedback.set(
            this.clipboard.copy(address)
                ? 'HOSTED_SERVER.ADDRESS_COPIED'
                : 'HOSTED_SERVER.COPY_FAILED'
        );
    }

    selectPemFile(input: HTMLInputElement, field: 'certificate' | 'key'): void {
        const file = input.files?.[0];
        input.value = '';
        if (!file || this.busy() || this.mode() !== 'https') return;
        const path = window.electron.getPathForFile?.(file);
        if (path) this[field].set(path);
    }

    private async readStatus(): Promise<void> {
        const revision = this.revision;
        if (this.readingRevision === revision) return;
        this.readingRevision = revision;
        try {
            const [status, connector] = await Promise.all([
                window.electron.hostedServerControl!('status'),
                window.electron
                    .hostedCloudflareControl?.('status')
                    .catch(() => undefined),
            ]);
            if (revision !== this.revision || this.destroyRef.destroyed) return;
            this.connector.set(connector);
            this.applyStatus(status);
        } catch {
            if (revision === this.revision)
                this.error.set('HOSTED_SERVER.ERROR_startup');
        } finally {
            if (this.readingRevision === revision)
                this.readingRevision = undefined;
        }
    }

    private applyStatus(status: HostedServerStatus): void {
        const started =
            this.status().state !== 'running' && status.state === 'running';
        this.status.set(status);
        const savedMode = status.configuration?.mode;
        if (started && savedMode === 'cloudflare') {
            // Browser sign-in may finish while Settings is closed. A manual
            // restart must use the configuration that owns the saved token.
            this.drafts.values.delete('cloudflare');
            this.showMode('cloudflare', status);
        } else if (!this.initialized) {
            const supportedMode =
                savedMode === 'proxy'
                    ? status.savedConfigurations?.https
                        ? 'https'
                        : 'lan'
                    : (savedMode ?? 'lan');
            this.showMode(this.drafts.mode ?? supportedMode, status);
        }
        this.initialized = true;
    }

    private rememberDraft(): void {
        const mode = this.mode();
        this.drafts.mode = mode;
        this.drafts.values.set(mode, this.readDraft());
    }

    private readDraft() {
        return {
            address: this.address(),
            origin: this.origin(),
            certificate: this.certificate(),
            key: this.key(),
            team: this.team(),
            audience: this.audience(),
            managed: this.managed(),
            token: this.token(),
            guided: this.guidedSetup(),
        };
    }

    private showMode(mode: Mode, status: HostedServerStatus): void {
        const draft = resolveHostedServerDraft(
            mode,
            status,
            this.drafts.values.get(mode),
            !!this.connector()?.savedToken
        );
        this.mode.set(mode);
        this.address.set(draft.address);
        this.origin.set(draft.origin);
        this.certificate.set(draft.certificate);
        this.key.set(draft.key);
        this.team.set(draft.team);
        this.audience.set(draft.audience);
        this.guidedSetup.set(draft.guided);
        this.guidedConfirmed.set(false);
        this.managed.set(draft.managed);
        this.token.set(draft.token);
        this.drafts.values.delete(mode);
    }

    private async control(
        command: Exclude<HostedServerCommand, 'status'>
    ): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.revision++;
        this.error.set('');
        this.feedback.set('');
        this.remoteFeedback.set('');
        try {
            this.status.set(
                await window.electron.hostedServerControl!(command)
            );
        } catch {
            this.error.set('HOSTED_SERVER.MODE_INVALID');
        } finally {
            this.busy.set(false);
            void this.readStatus();
        }
    }
}
