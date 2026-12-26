import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type {
    CloudflareSetupPhase,
    CloudflareSetupResult,
    CloudflareSetupRoute,
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import {
    CloudflareCliFailure,
    type CloudflareSetupCli,
} from './cloudflare-setup-cli';
import { requireTunnelToken } from './cloudflare-setup-discovery';

type RouteSetupSession = {
    cli: CloudflareSetupCli;
    abort: AbortController;
    account?: string;
    tunnel?: string;
    routes: CloudflareSetupRoute[];
};
export function validateTlsFiles(
    fresh: CloudflareSetupRoute,
    tlsHostname: string,
    ownedTls: () => { certificatePath: string; keyPath: string } | undefined,
    certificatePath?: string,
    keyPath?: string
): { certificatePath: string; keyPath: string } {
    const owned = ownedTls();
    certificatePath ||= owned?.certificatePath;
    keyPath ||= owned?.keyPath;
    if (
        !certificatePath ||
        !keyPath ||
        !isAbsolute(certificatePath) ||
        !isAbsolute(keyPath)
    )
        throw new Error('Missing TLS files');
    const cert = new X509Certificate(readFileSync(certificatePath));
    if (
        !fresh.tlsCaPath ||
        resolve(fresh.tlsCaPath).toLowerCase() !==
            resolve(certificatePath).toLowerCase() ||
        !cert.verify(cert.publicKey)
    )
        throw new Error(
            'Origin CA does not match the existing local certificate'
        );
    const key = createPrivateKey(readFileSync(keyPath));
    if (
        !cert.checkHost(tlsHostname) ||
        !cert.checkPrivateKey(key) ||
        Date.now() < Date.parse(cert.validFrom) ||
        Date.now() >= Date.parse(cert.validTo)
    )
        throw new Error('Invalid TLS files');
    return { certificatePath, keyPath };
}

export async function requestRouteToken(
    active: RouteSetupSession,
    mark: (phase: CloudflareSetupPhase) => void
): Promise<{ token: string } | { result: CloudflareSetupResult }> {
    let rawToken: unknown;
    mark('credential-request');
    try {
        rawToken = await active.cli.request(
            ['tunnels', 'token', 'get', active.tunnel as string],
            active.abort.signal,
            active.account
        );
    } catch (error) {
        if (active.abort.signal.aborted)
            return { result: { stage: 'cancelled' } };
        const reason =
            error instanceof CloudflareCliFailure ? error.reason : undefined;
        return {
            result: {
                stage: 'routes',
                routes: active.routes,
                issue:
                    reason === 'permission-denied'
                        ? 'token-permission'
                        : reason === 'timeout'
                          ? 'token-timeout'
                          : reason === 'invalid-response'
                            ? 'token-response'
                            : 'token-command',
            },
        };
    }
    let token: string;
    try {
        token = requireTunnelToken(rawToken);
    } catch {
        return {
            result: {
                stage: 'routes',
                routes: active.routes,
                issue: 'token-response',
            },
        };
    }
    return { token };
}

export async function startLocalRoute(
    configuration: HostedServerMode,
    token: string,
    connect: (
        configuration: HostedServerMode,
        token: string
    ) => Promise<HostedServerStatus>,
    mark: (phase: CloudflareSetupPhase) => void
): Promise<CloudflareSetupResult> {
    mark('local-start');
    try {
        const status = await connect(configuration, token);
        if (status.state !== 'running') {
            const issue =
                status.error === 'connector'
                    ? 'host-connector'
                    : status.error === 'tls'
                      ? 'host-tls'
                      : status.error === 'port'
                        ? 'host-port'
                        : 'host-start';
            return { stage: 'error', issue };
        }
        return { stage: 'connected', status };
    } catch {
        return { stage: 'error', issue: 'host-start' };
    }
}
