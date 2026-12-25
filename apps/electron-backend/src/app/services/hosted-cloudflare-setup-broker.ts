import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type {
    CloudflareSetupChoice,
    CloudflareSetupCommand,
    CloudflareSetupDiagnostic,
    CloudflareSetupIssue,
    CloudflareSetupPhase,
    CloudflareSetupResult,
    CloudflareSetupRoute,
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import {
    CloudflareCliFailure,
    CloudflareCleanupFailure,
    type CloudflareSetupCli,
} from './cloudflare-setup-cli';
import {
    findCloudflareSetupRoutes,
    parseCloudflareChoices,
    requireTunnelToken,
} from './cloudflare-setup-discovery';

type Active = {
    cli: CloudflareSetupCli;
    abort: AbortController;
    accounts: CloudflareSetupChoice[];
    account?: string;
    tunnels: CloudflareSetupChoice[];
    tunnel?: string;
    routes: CloudflareSetupRoute[];
};
export class HostedCloudflareSetupBroker {
    private active?: Active;
    private operation?: Promise<CloudflareSetupResult>;
    private cancelled = false;
    private deadline?: ReturnType<typeof setTimeout>;
    private lastResult?: CloudflareSetupResult;
    private diagnostic?: CloudflareSetupDiagnostic;
    get hasActiveSetup(): boolean {
        return !!this.active || !!this.operation;
    }
    constructor(
        private readonly available: () => boolean,
        private readonly create: () => CloudflareSetupCli,
        private readonly connect: (
            configuration: HostedServerMode,
            token: string
        ) => Promise<HostedServerStatus>,
        private readonly ownedTls: () =>
            { certificatePath: string; keyPath: string } | undefined = () =>
            undefined,
        private readonly saveDiagnostic: (
            diagnostic: CloudflareSetupDiagnostic
        ) => void = () => undefined,
        recoveredDiagnostic?: CloudflareSetupDiagnostic
    ) {
        if (
            recoveredDiagnostic &&
            (recoveredDiagnostic.outcome === 'pending' ||
                recoveredDiagnostic.outcome === 'error')
        ) {
            this.diagnostic = recoveredDiagnostic;
            this.lastResult = {
                stage: 'error',
                issue: recoveredDiagnostic.issue ?? 'interrupted',
            };
        }
    }

    private mark(
        phase: CloudflareSetupPhase,
        outcome: CloudflareSetupDiagnostic['outcome'] = 'pending',
        issue?: CloudflareSetupIssue
    ): void {
        this.diagnostic = {
            phase,
            outcome,
            ...(issue ? { issue } : {}),
            at: Date.now(),
        };
        try {
            this.saveDiagnostic(this.diagnostic);
        } catch {
            /* UI diagnostics remain available in memory. */
        }
    }
    private remember(result: CloudflareSetupResult): CloudflareSetupResult {
        this.lastResult = result;
        const phase = this.diagnostic?.phase;
        if (phase) {
            if (
                result.stage === 'error' ||
                (result.stage === 'routes' && (result.issue || result.tlsError))
            )
                this.mark(phase, 'error', result.issue);
            else if (result.stage === 'connected') this.mark(phase, 'complete');
            else if (result.stage === 'cancelled')
                this.mark(phase, 'cancelled');
        }
        return result;
    }

    async command(
        command: CloudflareSetupCommand
    ): Promise<CloudflareSetupResult> {
        if (command.action === 'status') {
            if (this.operation)
                return { stage: 'busy', diagnostic: this.diagnostic };
            if (
                this.lastResult &&
                this.lastResult.stage !== 'connected' &&
                this.lastResult.stage !== 'cancelled'
            )
                return {
                    ...this.lastResult,
                    ...(this.diagnostic ? { diagnostic: this.diagnostic } : {}),
                };
            return { stage: this.available() ? 'idle' : 'unavailable' };
        }
        if (command.action === 'cancel') return this.cancel();
        if (this.operation) return { stage: 'busy' };
        this.cancelled = false;
        const op = this.perform(command).catch(async (error) => {
            try {
                await this.close();
            } catch (cleanup) {
                return {
                    stage: 'error',
                    issue: this.cleanupIssue(cleanup),
                } as const;
            }
            if (error instanceof CloudflareCleanupFailure)
                return {
                    stage: 'error',
                    issue: this.cleanupIssue(error),
                } as const;
            return { stage: 'error' } as const;
        });
        this.operation = op;
        try {
            return this.remember(await op);
        } finally {
            if (this.operation === op) this.operation = undefined;
        }
    }

    async cancel(): Promise<CloudflareSetupResult> {
        // Once the explicitly confirmed local start begins, let its result settle.
        if (this.operation && this.diagnostic?.phase === 'local-start')
            return this.operation;
        this.cancelled = true;
        this.active?.abort.abort();
        await this.operation;
        try {
            await this.close();
            return this.remember({ stage: 'cancelled' });
        } catch (error) {
            return this.remember({
                stage: 'error',
                issue: this.cleanupIssue(error),
            });
        }
    }
    blockedHost(): CloudflareSetupResult {
        if (this.operation)
            return { stage: 'busy', diagnostic: this.diagnostic };
        this.mark('local-start', 'error', 'host-start');
        return this.remember({ stage: 'error', issue: 'host-start' });
    }
    private cleanupIssue(error: unknown): CloudflareSetupIssue {
        return error instanceof CloudflareCleanupFailure
            ? error.reason === 'profile-delete'
                ? 'session-profile-delete'
                : 'session-local-files'
            : 'session-cleanup';
    }
    private async close(): Promise<void> {
        if (this.deadline) clearTimeout(this.deadline);
        this.deadline = undefined;
        const active = this.active;
        try {
            if (active) await active.cli.dispose();
            if (this.active === active) this.active = undefined;
        } catch (error) {
            if (
                error instanceof CloudflareCleanupFailure &&
                error.reason === 'local-files'
            ) {
                active?.abort.abort();
            } else if (this.active === active) this.active = undefined;
            throw error;
        }
    }
    private async perform(
        command: Exclude<
            CloudflareSetupCommand,
            { action: 'status' | 'cancel' }
        >
    ): Promise<CloudflareSetupResult> {
        switch (command.action) {
            case 'begin':
                return this.begin();
            case 'account':
                return this.chooseAccount(command.id);
            case 'tunnel':
                return this.chooseTunnel(command.id);
            case 'connect':
                return this.useRoute(
                    command.origin,
                    command.certificatePath,
                    command.keyPath
                );
        }
        return { stage: 'error' };
    }
    private requireActive(): Active {
        if (!this.active || this.active.abort.signal.aborted)
            throw new Error('Setup cancelled');
        return this.active;
    }
    private async begin(): Promise<CloudflareSetupResult> {
        await this.close();
        if (this.cancelled) return { stage: 'cancelled' };
        if (!this.available()) return { stage: 'unavailable' };
        this.mark('authorization');
        const active: Active = {
            cli: this.create(),
            abort: new AbortController(),
            accounts: [],
            tunnels: [],
            routes: [],
        };
        this.active = active;
        this.deadline = setTimeout(() => {
            void this.cancel().then((result) => {
                if (result.stage === 'cancelled')
                    this.remember({ stage: 'error', issue: 'interrupted' });
            });
        }, 600_000);
        this.deadline.unref();
        await active.cli.authorize(active.abort.signal);
        this.mark('accounts');
        active.accounts = parseCloudflareChoices(
            await active.cli.request(['accounts', 'list'], active.abort.signal),
            'accounts'
        );
        this.requireActive();
        if (active.accounts.length === 1)
            return this.chooseAccount(active.accounts[0].id);
        return { stage: 'accounts', choices: active.accounts };
    }
    private async chooseAccount(id: string): Promise<CloudflareSetupResult> {
        const active = this.requireActive();
        if (!active.accounts.some((a) => a.id === id))
            throw new Error('Unselected account');
        active.account = id;
        this.mark('tunnels');
        active.tunnel = undefined;
        active.routes = [];
        active.tunnels = parseCloudflareChoices(
            await active.cli.request(
                [
                    'tunnels',
                    'list',
                    '--tun-types',
                    'cfd_tunnel',
                    '--is-deleted',
                    'false',
                ],
                active.abort.signal,
                id
            ),
            'tunnels'
        );
        if (!active.tunnels.length) {
            active.tunnels = parseCloudflareChoices(
                await active.cli.request(
                    ['tunnels', 'list', '--is-deleted', 'false'],
                    active.abort.signal,
                    id
                ),
                'tunnels'
            );
        }
        this.requireActive();
        if (active.tunnels.length === 1)
            return this.chooseTunnel(active.tunnels[0].id);
        return { stage: 'tunnels', choices: active.tunnels };
    }
    private async chooseTunnel(id: string): Promise<CloudflareSetupResult> {
        const active = this.requireActive();
        if (!active.account || !active.tunnels.some((t) => t.id === id))
            throw new Error('Unselected tunnel');
        active.tunnel = id;
        this.mark('route-discovery');
        active.routes = await this.discover(active);
        this.requireActive();
        return { stage: 'routes', routes: active.routes };
    }
    private async discover(active: Active): Promise<CloudflareSetupRoute[]> {
        if (!active.account || !active.tunnel)
            throw new Error('Unselected tunnel');
        const get = (args: string[]) =>
            active.cli.request(args, active.abort.signal, active.account);
        // Do not run requests concurrently: the CLI may refresh its scoped session.
        const config = await get(['tunnels', 'config', 'get', active.tunnel]);
        const apps = await get([
            'zero-trust',
            'access',
            'applications',
            'list',
        ]);
        const organization = await get(['zero-trust', 'organization', 'get']);
        return findCloudflareSetupRoutes(config, apps, organization);
    }
    private async useRoute(
        origin: string,
        certificatePath?: string,
        keyPath?: string
    ): Promise<CloudflareSetupResult> {
        const active = this.requireActive();
        const selected = active.routes.find((r) => r.origin === origin);
        if (!selected || !active.account || !active.tunnel)
            throw new Error('Unselected route');
        let fresh: CloudflareSetupRoute | undefined;
        this.mark('route-recheck');
        try {
            fresh = (await this.discover(active)).find(
                (r) => r.origin === origin
            );
        } catch {
            if (active.abort.signal.aborted) return { stage: 'cancelled' };
            return {
                stage: 'routes',
                routes: active.routes,
                issue: 'route-check',
            };
        }
        if (
            !fresh ||
            fresh.team !== selected.team ||
            fresh.audience !== selected.audience ||
            fresh.tlsHostname !== selected.tlsHostname ||
            fresh.tlsCaPath !== selected.tlsCaPath
        ) {
            active.routes = [];
            return { stage: 'routes', routes: [], issue: 'route-changed' };
        }
        if (fresh.tlsHostname) {
            this.mark('tls-check');
            try {
                const owned = this.ownedTls();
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
                    !cert.checkHost(fresh.tlsHostname) ||
                    !cert.checkPrivateKey(key) ||
                    Date.now() < Date.parse(cert.validFrom) ||
                    Date.now() >= Date.parse(cert.validTo)
                )
                    throw new Error('Invalid TLS files');
            } catch {
                return {
                    stage: 'routes',
                    routes: active.routes,
                    tlsError: true,
                };
            }
        } else {
            certificatePath = '';
            keyPath = '';
        }
        let rawToken: unknown;
        this.mark('credential-request');
        try {
            rawToken = await active.cli.request(
                ['tunnels', 'token', 'get', active.tunnel],
                active.abort.signal,
                active.account
            );
        } catch (error) {
            if (active.abort.signal.aborted) return { stage: 'cancelled' };
            const reason =
                error instanceof CloudflareCliFailure
                    ? error.reason
                    : undefined;
            return {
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
            };
        }
        let token: string;
        try {
            token = requireTunnelToken(rawToken);
        } catch {
            return {
                stage: 'routes',
                routes: active.routes,
                issue: 'token-response',
            };
        }
        this.requireActive();
        // Delete the temporary account authorization before persisting the tunnel token.
        this.mark('session-cleanup');
        try {
            await this.close();
        } catch (error) {
            return { stage: 'error', issue: this.cleanupIssue(error) };
        }
        if (this.cancelled || active.abort.signal.aborted)
            return { stage: 'cancelled' };
        const configuration: HostedServerMode = {
            mode: 'cloudflare',
            origin: fresh.origin,
            team: fresh.team,
            audience: fresh.audience,
            certificatePath: certificatePath || '',
            keyPath: keyPath || '',
            managed: true,
        };
        this.mark('local-start');
        try {
            const status = await this.connect(configuration, token);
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
}
