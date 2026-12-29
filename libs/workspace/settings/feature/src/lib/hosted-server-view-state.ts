import { computed, signal } from '@angular/core';
import type {
    HostedCloudflareStatus,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { SERVER_GUIDES } from './settings-server-about-dialog.component';
import {
    parseTunnelToken,
    validCloudflareAccountFields,
} from './cloudflare-guided-setup';
import {
    ACCESS_MODE_LABELS,
    SERVER_STATUS_LABELS,
    SERVER_ERROR_LABELS,
    CONNECTOR_STATUS_LABELS,
    type Mode,
} from './hosted-server-draft';

/** Presentation state only. Host operation ordering and polling live in the component. */
export class HostedServerViewState {
    readonly guides = SERVER_GUIDES;
    readonly modeOptions = (Object.keys(ACCESS_MODE_LABELS) as Mode[]).map(
        (mode) => ({ mode, labelKey: ACCESS_MODE_LABELS[mode] })
    );
    readonly status = signal<HostedServerStatus>({ state: 'unavailable' });
    readonly connector = signal<HostedCloudflareStatus | undefined>(undefined);
    readonly canManageConnector = computed(() => {
        const connector = this.connector();
        return !!connector?.secureStorage && connector.state !== 'unavailable';
    });
    readonly connectorStatusLabels = CONNECTOR_STATUS_LABELS;
    readonly statusLabel = computed(
        () => SERVER_STATUS_LABELS[this.status().state]
    );
    readonly busy = signal(false);
    readonly error = signal('');
    readonly errorLabel = computed(() => {
        const statusError = this.status().error;
        return (
            this.error() ||
            (statusError ? SERVER_ERROR_LABELS[statusError] : '')
        );
    });
    readonly feedback = signal('');
    readonly remoteFeedback = signal('');
    readonly testingRemote = signal(false);
    readonly mode = signal<Mode>('lan');
    readonly address = signal('');
    readonly lanShareAddress = signal('');
    readonly origin = signal('');
    readonly certificate = signal('');
    readonly key = signal('');
    readonly team = signal('');
    readonly audience = signal('');
    readonly managed = signal(false);
    readonly token = signal('');
    readonly guidedSetup = signal(false);
    readonly advancedCloudflare = signal(false);
    readonly manualOnly = signal(false);
    readonly guidedConfirmed = signal(false);
    readonly endpoint = computed(
        () =>
            this.status().endpoint ??
            this.status().lanUrl ??
            this.status().httpsOrigin
    );
    readonly accessModeLabel = computed(() => {
        if (!this.endpoint()) return 'HOSTED_SERVER.PC_ONLY';
        const status = this.status();
        const mode = status.mode;
        return ACCESS_MODE_LABELS[
            mode && mode !== 'proxy'
                ? mode
                : status.httpsOrigin
                  ? 'https'
                  : 'lan'
        ];
    });
    readonly managedCloudflare = computed(() => {
        const { configuration, mode } = this.status();
        return (
            mode === 'cloudflare' &&
            configuration?.mode === 'cloudflare' &&
            configuration.managed
        );
    });
    readonly connectorState = computed(() => {
        const connector = this.connector();
        if (connector?.state === 'running' && connector.ready !== true)
            return connector.ready === false ? 'error' : 'starting';
        return connector?.state ?? 'unavailable';
    });
    readonly canRetryConnector = computed(() => {
        const connector = this.connector();
        return (
            this.status().state === 'running' &&
            this.managedCloudflare() &&
            !this.busy() &&
            !!connector?.savedToken &&
            !!connector.secureStorage &&
            (connector.state === 'error' || connector.state === 'stopped')
        );
    });
    readonly canPair = computed(
        () =>
            this.status().state === 'running' &&
            !!this.endpoint() &&
            (this.status().mode !== 'cloudflare' ||
                (this.status().publicRoute === 'access-protected' &&
                    (!this.managedCloudflare() ||
                        this.connectorState() === 'running')))
    );
    readonly pairingUnavailableReason = computed(() => {
        const { mode, publicRoute } = this.status();
        if (this.managedCloudflare() && this.connectorState() !== 'running')
            return this.connectorStatusLabels[this.connectorState()];
        return mode === 'cloudflare' && !this.canPair()
            ? `HOSTED_SERVER.ROUTE_${publicRoute ?? 'unchecked'}`
            : undefined;
    });
    readonly canShareOnLan = computed(
        () =>
            this.status().state === 'running' &&
            !this.busy() &&
            !this.endpoint() &&
            !!this.status().availableAddresses?.includes(this.lanShareAddress())
    );
    readonly canSubmit = computed(() => {
        if (this.busy() || this.status().error === 'reset') return false;
        if (this.mode() === 'lan') return true;
        if (!this.origin().trim()) return false;
        if (this.mode() === 'https')
            return !!this.certificate().trim() && !!this.key().trim();
        return !!(
            validCloudflareAccountFields(
                this.origin(),
                this.team(),
                this.audience()
            ) &&
            (!this.guidedSetup() || this.guidedConfirmed()) &&
            (!this.managed() ||
                (this.canManageConnector() &&
                    (this.token().trim()
                        ? parseTunnelToken(this.token())
                        : this.connector()?.savedToken)))
        );
    });
}
