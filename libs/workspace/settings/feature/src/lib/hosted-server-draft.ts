import { Injectable } from '@angular/core';
import { parseHostedHttpsOrigin } from '@iptvnator/shared/interfaces';
import { parseAccessTeam } from './cloudflare-guided-setup';
import type {
    HostedCloudflareStatus,
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';

export type Mode = Exclude<HostedServerMode['mode'], 'proxy'>;

export const ACCESS_MODE_LABELS = {
    lan: 'HOSTED_SERVER.HOME_NETWORK',
    https: 'HOSTED_SERVER.CUSTOM_HTTPS',
    cloudflare: 'HOSTED_SERVER.TUNNEL',
} satisfies Record<Mode, string>;

export const SERVER_STATUS_LABELS = {
    unavailable: '',
    stopped: 'HOSTED_SERVER.STATE_stopped',
    starting: 'HOSTED_SERVER.STATE_starting',
    running: 'HOSTED_SERVER.STATE_running',
    stopping: 'HOSTED_SERVER.STATE_stopping',
    error: 'HOSTED_SERVER.STATE_error',
} satisfies Record<HostedServerStatus['state'], string>;

export const SERVER_ERROR_LABELS = {
    port: 'HOSTED_SERVER.ERROR_port',
    startup: 'HOSTED_SERVER.ERROR_startup',
    tls: 'HOSTED_SERVER.ERROR_tls',
    connector: 'HOSTED_SERVER.ERROR_connector',
    reset: 'HOSTED_SERVER.SETUP_RESET_FAILED',
} satisfies Record<NonNullable<HostedServerStatus['error']>, string>;

type ServerDraft = {
    address: string;
    origin: string;
    certificate: string;
    key: string;
    team: string;
    audience: string;
    managed: boolean;
    token: string;
    guided: boolean;
};

@Injectable({ providedIn: 'root' })
export class HostedServerDrafts {
    mode?: Mode;
    readonly values = new Map<Mode, ServerDraft>();
}

export const CONNECTOR_STATUS_LABELS = {
    unavailable: 'HOSTED_SERVER.CONNECTOR_unavailable',
    stopped: 'HOSTED_SERVER.CONNECTOR_stopped',
    starting: 'HOSTED_SERVER.CONNECTOR_starting',
    running: 'HOSTED_SERVER.CONNECTOR_running',
    stopping: 'HOSTED_SERVER.CONNECTOR_stopping',
    error: 'HOSTED_SERVER.CONNECTOR_error',
} satisfies Record<HostedCloudflareStatus['state'], string>;

export function resolveHostedServerDraft(
    mode: Mode,
    status: HostedServerStatus,
    draft: ServerDraft | undefined,
    savedToken: boolean
): ServerDraft {
    if (draft) return draft;
    const config =
        status.configuration?.mode === mode
            ? status.configuration
            : status.savedConfigurations?.[mode];
    const firstSetup =
        mode === 'cloudflare' && config?.mode !== 'cloudflare' && !savedToken;
    const result: ServerDraft = {
        address:
            mode === 'lan'
                ? (status.lanAddress ?? status.availableAddresses?.[0] ?? '')
                : '',
        origin: '',
        certificate: '',
        key: '',
        team: '',
        audience: '',
        token: '',
        guided: firstSetup,
        managed: mode === 'cloudflare',
    };
    if (!config) return result;
    if ('address' in config) result.address = config.address;
    if (config.mode === 'lan') return result;
    result.origin = config.origin;
    result.certificate = config.certificatePath;
    result.key = config.keyPath;
    if (config.mode === 'cloudflare') {
        result.team = config.team;
        result.audience = config.audience;
        result.managed = config.managed;
    }
    return result;
}

export function buildHostedConfiguration(
    mode: Mode,
    draft: ServerDraft
): HostedServerMode {
    const { address } = draft;
    if (mode === 'lan') return { mode, address, access: 'paired' };
    const origin = parseHostedHttpsOrigin(draft.origin.trim()).origin;
    const certificatePath = draft.certificate.trim();
    const keyPath = draft.key.trim();
    if (mode === 'https')
        return { mode, origin, address, certificatePath, keyPath };
    const team = parseAccessTeam(draft.team);
    if (!team) throw new Error('Invalid Access team');
    return {
        mode,
        origin,
        certificatePath,
        keyPath,
        team,
        audience: draft.audience.trim(),
        managed: draft.managed,
    };
}
