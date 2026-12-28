import { isolatedCloudflareEnvironment } from './cloudflare-setup-environment';
import { resolve } from 'node:path';
import type { CloudflareSetupDiagnostic } from '@iptvnator/shared/interfaces';
import { HostedCloudflareSetupBroker } from './hosted-cloudflare-setup-broker';
import {
    CloudflareCliFailure,
    CloudflareCleanupFailure,
    type CloudflareSetupCli,
} from './cloudflare-setup-cli';

const account = 'a'.repeat(32),
    tunnel = '11111111-1111-4111-8111-111111111111';
const origin = 'https://library.example.test',
    audience = 'a'.repeat(64),
    secret = 'synthetic-tunnel-secret-1234';
function fixture(
    ownedTls?: () => { certificatePath: string; keyPath: string },
    saveDiagnostic?: (d: CloudflareSetupDiagnostic) => void,
    recoveredDiagnostic?: CloudflareSetupDiagnostic
) {
    const req = jest.fn(async (args: readonly string[]): Promise<unknown> => {
        const cmd = args.join(' ');
        if (cmd === 'accounts list --page 1 --per-page 20')
            return [{ id: account, name: 'Synthetic account' }];
        if (cmd.startsWith('tunnels list'))
            return [
                {
                    id: tunnel,
                    name: 'Existing remote',
                    config_src: 'cloudflare',
                },
                {
                    id: '22222222-2222-4222-8222-222222222222',
                    name: 'Local',
                    config_src: 'local',
                },
            ];
        if (cmd.startsWith('tunnels config get'))
            return {
                config: {
                    ingress: [
                        {
                            hostname: 'library.example.test',
                            service: 'http://127.0.0.1:4335',
                        },
                    ],
                },
            };
        if (
            cmd === 'zero-trust access applications list --page 1 --per-page 20'
        )
            return [
                {
                    type: 'self_hosted',
                    domain: 'library.example.test',
                    aud: audience,
                    oauth_configuration: {
                        enabled: true,
                        dynamic_client_registration: {
                            enabled: true,
                            allowed_uris: [
                                'org.tvshell.iptvnator://oauth/callback',
                            ],
                        },
                    },
                },
            ];
        if (cmd === 'zero-trust organization get')
            return { auth_domain: 'team.cloudflareaccess.com' };
        if (cmd.startsWith('tunnels token get')) return secret;
        throw new Error('Unexpected command');
    });
    const cli: CloudflareSetupCli = {
        authorize: jest.fn(async () => undefined),
        request: req,
        dispose: jest.fn(async () => undefined),
    };
    const connect = jest.fn(async () => ({ state: 'running' as const }));
    return {
        cli,
        req,
        connect,
        broker: new HostedCloudflareSetupBroker(
            () => true,
            () => cli,
            connect,
            ownedTls,
            saveDiagnostic,
            recoveredDiagnostic
        ),
    };
}
async function select(f: ReturnType<typeof fixture>) {
    return f.broker.command({ action: 'begin' });
}

describe('browser Cloudflare setup broker', () => {
    it('selects a configured remote tunnel, keeps secrets in main and disposes the OAuth session before starting connector', async () => {
        const f = fixture();
        const routes = await select(f);
        expect(routes).toEqual({
            stage: 'routes',
            routes: [{ origin, team: 'team', audience }],
        });
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'connected',
            status: { state: 'running' },
        });
        expect(f.connect).toHaveBeenCalledWith(
            {
                mode: 'cloudflare',
                origin,
                team: 'team',
                audience,
                certificatePath: '',
                keyPath: '',
                managed: true,
            },
            secret
        );
        expect(
            (f.cli.dispose as jest.Mock).mock.invocationCallOrder[0]
        ).toBeLessThan(f.connect.mock.invocationCallOrder[0]);
        expect(JSON.stringify(routes)).not.toContain(secret);
    });
    it('keeps multiple accounts and tunnels explicit and requires Start', async () => {
        const f = fixture();
        const previous = f.req.getMockImplementation()!;
        const otherAccount = 'b'.repeat(32);
        const otherTunnel = '33333333-3333-4333-8333-333333333333';
        f.req.mockImplementation(async (args) => {
            if (args.join(' ') === 'accounts list --page 1 --per-page 20')
                return [
                    { id: account, name: 'A' },
                    { id: otherAccount, name: 'B' },
                ];
            if (args.join(' ').startsWith('tunnels list'))
                return [
                    { id: tunnel, name: 'T', remote_config: true },
                    { id: otherTunnel, name: 'U', remote_config: true },
                ];
            return previous(args);
        });
        expect(await f.broker.command({ action: 'begin' })).toMatchObject({
            stage: 'accounts',
            choices: [{ id: account }, { id: otherAccount }],
        });
        expect(
            await f.broker.command({ action: 'account', id: account })
        ).toMatchObject({
            stage: 'tunnels',
            choices: [{ id: tunnel }, { id: otherTunnel }],
        });
        expect(
            await f.broker.command({ action: 'tunnel', id: tunnel })
        ).toMatchObject({ stage: 'routes', routes: [{ origin }] });
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
        await f.broker.cancel();
    });
    it('does not invent selections when no account or tunnel exists', async () => {
        const f = fixture();
        f.req.mockResolvedValueOnce([]);
        expect(await f.broker.command({ action: 'begin' })).toEqual({
            stage: 'accounts',
            choices: [],
        });
        await f.broker.cancel();
        const g = fixture();
        const previous = g.req.getMockImplementation()!;
        g.req.mockImplementation(async (args) =>
            args[0] === 'tunnels' ? [] : previous(args)
        );
        expect(await g.broker.command({ action: 'begin' })).toEqual({
            stage: 'tunnels',
            choices: [],
        });
        expect(g.connect).not.toHaveBeenCalled();
        await g.broker.cancel();
    });
    it('rejects IDs outside authorized lists and never reads credentials', async () => {
        const f = fixture();
        await f.broker.command({ action: 'begin' });
        expect(
            await f.broker.command({ action: 'account', id: 'unapproved' })
        ).toEqual({ stage: 'error' });
        expect(f.cli.dispose).toHaveBeenCalled();
        expect(f.connect).not.toHaveBeenCalled();
    });
    it('rejects a route changed since discovery and never fetches the connector credential', async () => {
        const f = fixture();
        await select(f);
        f.req.mockImplementationOnce(async () => ({ config: { ingress: [] } }));
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'routes',
            routes: [],
            issue: 'route-changed',
        });
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
    });
    it('cancels pending auth and never starts hosting', async () => {
        const f = fixture();
        f.cli.authorize = jest.fn(
            (signal) =>
                new Promise((_r, reject) =>
                    signal.addEventListener(
                        'abort',
                        () => reject(Error('cancelled')),
                        { once: true }
                    )
                )
        );
        const begin = f.broker.command({ action: 'begin' });
        await Promise.resolve();
        await f.broker.command({ action: 'cancel' });
        await begin;
        expect(f.cli.dispose).toHaveBeenCalled();
        expect(f.connect).not.toHaveBeenCalled();
    });
    it('fails closed if account profile cleanup fails', async () => {
        const f = fixture();
        await select(f);
        f.cli.dispose = jest.fn(async () => {
            throw Error('cleanup');
        });
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'error',
            issue: 'session-cleanup',
        });
        expect(f.connect).not.toHaveBeenCalled();
    });
    it('retains only cleanup ownership after local-file removal failure and retries it before a new sign-in', async () => {
        const f = fixture();
        await select(f);
        f.cli.dispose = jest
            .fn()
            .mockRejectedValueOnce(new CloudflareCleanupFailure('local-files'))
            .mockResolvedValue(undefined);
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'error',
            issue: 'session-local-files',
        });
        expect(f.broker.hasActiveSetup).toBe(true);
        expect(f.connect).not.toHaveBeenCalled();
        expect(await f.broker.command({ action: 'begin' })).toMatchObject({
            stage: 'routes',
        });
        expect(f.cli.dispose).toHaveBeenCalledTimes(2);
        expect(f.cli.authorize).toHaveBeenCalledTimes(2);
    });
    it('retains selection on token permission failure, never leaks errors and can retry', async () => {
        const f = fixture();
        await select(f);
        const previous = f.req.getMockImplementation()!;
        f.req.mockImplementation(async (args) => {
            if (args.includes('token'))
                throw new CloudflareCliFailure('permission-denied');
            return previous(args);
        });
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'routes',
            routes: [{ origin, team: 'team', audience }],
            issue: 'token-permission',
        });
        expect(f.cli.dispose).not.toHaveBeenCalled();
        expect(f.connect).not.toHaveBeenCalled();
        f.req.mockImplementation(previous);
        expect(
            await f.broker.command({ action: 'connect', origin })
        ).toMatchObject({ stage: 'connected' });
    });
    it('status refresh while final action is pending does not reset or cancel; recoverable failure survives remount', async () => {
        const save = jest.fn();
        const f = fixture(undefined, save);
        await select(f);
        let rejectToken!: (error: Error) => void;
        let entered!: () => void;
        const pending = new Promise<void>((r) => {
            entered = r;
        });
        const previous = f.req.getMockImplementation()!;
        f.req.mockImplementation(async (args) => {
            if (args.includes('token')) {
                entered();
                return new Promise((_r, reject) => {
                    rejectToken = reject;
                });
            }
            return previous(args);
        });
        const connect = f.broker.command({ action: 'connect', origin });
        await pending;
        expect(await f.broker.command({ action: 'status' })).toMatchObject({
            stage: 'busy',
            diagnostic: { phase: 'credential-request', outcome: 'pending' },
        });
        rejectToken(new CloudflareCliFailure('permission-denied'));
        expect(await connect).toMatchObject({
            stage: 'routes',
            issue: 'token-permission',
        });
        expect(await f.broker.command({ action: 'status' })).toMatchObject({
            stage: 'routes',
            routes: [{ origin }],
            issue: 'token-permission',
            diagnostic: { phase: 'credential-request', outcome: 'error' },
        });
        expect(f.cli.dispose).not.toHaveBeenCalled();
        expect(save).toHaveBeenLastCalledWith(
            expect.objectContaining({
                phase: 'credential-request',
                outcome: 'error',
                issue: 'token-permission',
            })
        );
        expect(JSON.stringify(save.mock.calls)).not.toContain(origin);
        await f.broker.cancel();
    });
    it('restores only redacted failure on process restart, never an old token or selection', async () => {
        const f = fixture(undefined, undefined, {
            phase: 'session-cleanup',
            outcome: 'pending',
            at: 123,
        });
        expect(await f.broker.command({ action: 'status' })).toEqual({
            stage: 'error',
            issue: 'interrupted',
            diagnostic: {
                phase: 'session-cleanup',
                outcome: 'pending',
                at: 123,
            },
        });
        expect(f.broker.hasActiveSetup).toBe(false);
        expect(f.connect).not.toHaveBeenCalled();
    });
    it('classifies invalid token payload without passing secret or closing selection', async () => {
        const f = fixture();
        await select(f);
        const previous = f.req.getMockImplementation()!;
        f.req.mockImplementation(async (args) =>
            args.includes('token') ? { unexpected: secret } : previous(args)
        );
        const result = await f.broker.command({ action: 'connect', origin });
        expect(result).toMatchObject({
            stage: 'routes',
            issue: 'token-response',
        });
        expect(JSON.stringify(result)).not.toContain(secret);
        expect(f.connect).not.toHaveBeenCalled();
        await f.broker.cancel();
    });
    it('does not report local host startup failure as connection success', async () => {
        const f = fixture();
        await select(f);
        f.connect.mockResolvedValueOnce({
            state: 'error',
            error: 'connector',
        } as never);
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'error',
            issue: 'host-connector',
        });
    });

    it('reflects idle, unavailable, blocked and busy states without starting an unconfirmed host', async () => {
        const f = fixture();
        const unavailable = new HostedCloudflareSetupBroker(
            () => false,
            () => f.cli,
            f.connect
        );
        expect(await unavailable.command({ action: 'status' })).toEqual({
            stage: 'unavailable',
        });
        expect(await unavailable.command({ action: 'begin' })).toEqual({
            stage: 'unavailable',
        });
        expect(await f.broker.command({ action: 'status' })).toEqual({
            stage: 'idle',
        });
        expect(f.broker.blockedHost()).toEqual({
            stage: 'error',
            issue: 'host-start',
        });
        expect(f.broker.hasActiveSetup).toBe(false);
        expect(f.connect).not.toHaveBeenCalled();
        expect(
            await f.broker.command({ action: 'tunnel', id: tunnel })
        ).toEqual({ stage: 'error' });
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'error',
        });
    });

    it('does not fetch credentials or connect after a route-recheck request fails', async () => {
        const f = fixture(undefined, () => {
            throw new Error('diagnostic storage unavailable');
        });
        await select(f);
        f.req.mockRejectedValueOnce(
            new Error('synthetic route response failure')
        );
        expect(
            await f.broker.command({ action: 'connect', origin })
        ).toMatchObject({ stage: 'routes', issue: 'route-check' });
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
        expect(f.connect).not.toHaveBeenCalled();
        await f.broker.cancel();
    });

    it.each([
        ['timeout', 'token-timeout'],
        ['invalid-response', 'token-response'],
        ['command-failed', 'token-command'],
    ] as const)(
        'redacts credential failure %s and keeps the route retryable',
        async (reason, issue) => {
            const f = fixture();
            await select(f);
            const previous = f.req.getMockImplementation();
            if (!previous) throw new Error('Missing fixture implementation');
            f.req.mockImplementation(async (args) => {
                if (args.includes('token'))
                    throw new CloudflareCliFailure(reason);
                return previous(args);
            });
            expect(
                await f.broker.command({ action: 'connect', origin })
            ).toEqual({
                stage: 'routes',
                routes: [{ origin, team: 'team', audience }],
                issue,
            });
            expect(f.connect).not.toHaveBeenCalled();
            await f.broker.cancel();
        }
    );

    it.each([
        ['tls', 'host-tls'],
        ['port', 'host-port'],
        ['unknown', 'host-start'],
    ] as const)(
        'reports local hosting failure %s separately from discovery',
        async (error, issue) => {
            const f = fixture();
            await select(f);
            f.connect.mockResolvedValueOnce({ state: 'error', error } as never);
            expect(
                await f.broker.command({ action: 'connect', origin })
            ).toEqual({ stage: 'error', issue });
        }
    );

    it('reports a rejected local start without claiming a connected host', async () => {
        const f = fixture();
        await select(f);
        f.connect.mockRejectedValueOnce(
            new Error('synthetic local startup failure')
        );
        expect(await f.broker.command({ action: 'connect', origin })).toEqual({
            stage: 'error',
            issue: 'host-start',
        });
    });

    it('does not abandon confirmed local start on cancel or a competing command', async () => {
        const f = fixture();
        await select(f);
        let entered!: () => void;
        const starting = new Promise<void>((r) => {
            entered = r;
        });
        let finish!: (status: { state: 'running' }) => void;
        f.connect.mockImplementation(async () => {
            entered();
            return new Promise((r) => {
                finish = r;
            });
        });
        const connect = f.broker.command({ action: 'connect', origin });
        await starting;
        expect(await f.broker.command({ action: 'begin' })).toEqual({
            stage: 'busy',
        });
        expect(f.broker.blockedHost()).toMatchObject({
            stage: 'busy',
            diagnostic: { phase: 'local-start' },
        });
        const cancel = f.broker.command({ action: 'cancel' });
        finish({ state: 'running' });
        expect(await cancel).toMatchObject({ stage: 'connected' });
        expect(await connect).toMatchObject({ stage: 'connected' });
        expect(await f.broker.command({ action: 'status' })).toEqual({
            stage: 'idle',
        });
    });

    it('shares cleanup across concurrent cancellations and blocks a new sign-in', async () => {
        const f = fixture();
        await select(f);
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
            release = resolve;
        });
        f.cli.dispose = jest.fn(() => pending);
        const first = f.broker.cancel();
        const second = f.broker.command({ action: 'cancel' });
        await Promise.resolve();
        const status = await f.broker.command({ action: 'status' });
        const restart = f.broker.command({ action: 'begin' });
        release();
        expect(await first).toEqual({ stage: 'cancelled' });
        expect(await second).toEqual({ stage: 'cancelled' });
        expect(await restart).toEqual({ stage: 'busy' });
        expect(status.stage).toBe('busy');
        expect(f.cli.dispose).toHaveBeenCalledTimes(1);
        expect(f.broker.hasActiveSetup).toBe(false);
    });

    it.each([
        ['profile-delete', 'error', 'error', 1],
        ['local-files', 'cancelled', 'idle', 2],
    ] as const)(
        'handles %s failure when cancel arrives during connection cleanup',
        async (reason, cancelStage, statusStage, attempts) => {
            const f = fixture();
            await select(f);
            let entered!: () => void;
            const disposing = new Promise<void>((resolve) => {
                entered = resolve;
            });
            let fail!: (error: Error) => void;
            f.cli.dispose = jest
                .fn()
                .mockImplementationOnce(
                    () =>
                        new Promise<void>((_, reject) => {
                            fail = reject;
                            entered();
                        })
                )
                .mockResolvedValue(undefined);
            const connect = f.broker.command({ action: 'connect', origin });
            await disposing;
            const cancel = f.broker.command({ action: 'cancel' });
            fail(new CloudflareCleanupFailure(reason));

            const issue = `session-${reason}`;
            expect(await connect).toEqual({ stage: 'error', issue });
            const details = reason === 'profile-delete' ? { issue } : {};
            expect(await cancel).toEqual({ stage: cancelStage, ...details });
            expect(await f.broker.command({ action: 'status' })).toMatchObject({
                stage: statusStage,
                ...details,
            });
            expect(f.cli.dispose).toHaveBeenCalledTimes(attempts);
            expect(f.broker.hasActiveSetup).toBe(false);
            expect(f.connect).not.toHaveBeenCalled();
        }
    );

    it('classifies failed session cleanup during cancellation and clears profile ownership', async () => {
        const f = fixture();
        await select(f);
        f.cli.dispose = jest
            .fn()
            .mockRejectedValueOnce(
                new CloudflareCleanupFailure('profile-delete')
            );
        expect(await f.broker.cancel()).toEqual({
            stage: 'error',
            issue: 'session-profile-delete',
        });
        expect(f.broker.hasActiveSetup).toBe(false);
        expect(f.connect).not.toHaveBeenCalled();
    });
    it('expires temporary account authorization without changing a local host', async () => {
        jest.useFakeTimers();
        const f = fixture();
        try {
            await select(f);
            await jest.advanceTimersByTimeAsync(600_000);
            expect(f.cli.dispose).toHaveBeenCalledTimes(1);
            expect(f.broker.hasActiveSetup).toBe(false);
            expect(await f.broker.command({ action: 'status' })).toMatchObject({
                stage: 'error',
                issue: 'interrupted',
            });
            expect(f.connect).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('cleans up a selected route if a forged renderer request tries a different origin', async () => {
        const f = fixture();
        await select(f);
        expect(
            await f.broker.command({
                action: 'connect',
                origin: 'https://outside.example.test',
            })
        ).toEqual({ stage: 'error' });
        expect(f.cli.dispose).toHaveBeenCalledTimes(1);
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
    });

    it('does not grant an unselected tunnel after discovering the legitimate one', async () => {
        const f = fixture();
        await select(f);
        expect(
            await f.broker.command({
                action: 'tunnel',
                id: '33333333-3333-4333-8333-333333333333',
            })
        ).toEqual({ stage: 'error' });
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.cli.dispose).toHaveBeenCalledTimes(1);
    });

    it('uses explicitly isolated env, not inherited API credentials or custom endpoint', () => {
        process.env.CLOUDFLARE_API_TOKEN = 'synthetic-inherited';
        process.env.CLOUDFLARE_API_BASE_URL = 'http://evil.example';
        try {
            const env = isolatedCloudflareEnvironment('fixture');
            expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
            expect(env.CLOUDFLARE_API_BASE_URL).toBeUndefined();
            expect(env.CLOUDFLARE_AUTH_USE_KEYRING).toBe('true');
            expect(env.XDG_CONFIG_HOME).toContain('fixture');
        } finally {
            delete process.env.CLOUDFLARE_API_TOKEN;
            delete process.env.CLOUDFLARE_API_BASE_URL;
        }
    });
});

describe('existing strict HTTPS tunnel compatibility', () => {
    const host = 'library.example.test';
    const tlsHostname = 'origin.example.test';
    const settings = {
        noTLSVerify: false,
        httpHostHeader: host,
        originServerName: tlsHostname,
        caPool: 'local-ca',
    };
    const config = {
        config: {
            ingress: [
                {
                    hostname: host,
                    service: 'https://127.0.0.1:4335',
                    path: '^/api/v1/device-pairing/tv-oauth/start$',
                    originRequest: settings,
                },
                {
                    hostname: host,
                    service: 'https://127.0.0.1:4335',
                    path: '^/api/v1/device-pairing/tv-oauth/claim$',
                    originRequest: settings,
                },
                {
                    hostname: host,
                    service: 'https://127.0.0.1:4335',
                    originRequest: {
                        ...settings,
                        access: {
                            required: true,
                            teamName: 'team',
                            audTag: [audience],
                        },
                    },
                },
            ],
        },
    };
    it('discovers strict HTTPS root and exact pairing paths but never gets token without valid certificate', async () => {
        const f = fixture();
        const previous = f.req.getMockImplementation()!;
        f.req.mockImplementation(async (args) =>
            args.join(' ').startsWith('tunnels config get')
                ? config
                : previous(args)
        );
        expect(await select(f)).toEqual({
            stage: 'routes',
            routes: [
                {
                    origin,
                    team: 'team',
                    audience,
                    tlsHostname,
                    tlsCaPath: 'local-ca',
                },
            ],
        });
        expect(
            await f.broker.command({ action: 'connect', origin })
        ).toMatchObject({ stage: 'routes', tlsError: true });
        expect(f.req.mock.calls.some(([args]) => args.includes('token'))).toBe(
            false
        );
    });
    it('automatically uses matching existing owned origin TLS pair before requesting token', async () => {
        const certificatePath = resolve(
            'apps/web-backend/src/app/testing/provider-test.pem'
        );
        const keyPath = resolve(
            'apps/web-backend/src/app/testing/provider-test.key'
        );
        const f = fixture(() => ({ certificatePath, keyPath }));
        const previous = f.req.getMockImplementation()!;
        const strict = {
            config: {
                ingress: config.config.ingress.map((r) => ({
                    ...r,
                    originRequest: {
                        ...r.originRequest,
                        originServerName: 'provider.example',
                        caPool: certificatePath,
                    },
                })),
            },
        };
        f.req.mockImplementation(async (args) =>
            args.join(' ').startsWith('tunnels config get')
                ? strict
                : previous(args)
        );
        await select(f);
        expect(
            await f.broker.command({ action: 'connect', origin })
        ).toMatchObject({ stage: 'connected' });
        expect(f.connect).toHaveBeenCalledWith(
            expect.objectContaining({
                certificatePath,
                keyPath,
                managed: true,
            }),
            secret
        );
    });
    it('rejects arbitrary additional path override and mismatched root Access audience', async () => {
        for (const broken of [
            {
                config: {
                    ingress: [
                        { ...config.config.ingress[0], path: '^/api/.*$' },
                        ...config.config.ingress.slice(1),
                    ],
                },
            },
            {
                config: {
                    ingress: config.config.ingress.map((r, i) =>
                        i === 2
                            ? {
                                  ...r,
                                  originRequest: {
                                      ...settings,
                                      access: {
                                          required: true,
                                          teamName: 'team',
                                          audTag: ['wrong'],
                                      },
                                  },
                              }
                            : r
                    ),
                },
            },
        ]) {
            const f = fixture();
            const previous = f.req.getMockImplementation()!;
            f.req.mockImplementation(async (args) =>
                args.join(' ').startsWith('tunnels config get')
                    ? broken
                    : previous(args)
            );
            expect(await select(f)).toEqual({ stage: 'routes', routes: [] });
        }
    });
    it('retries empty filtered tunnel list using same account and filters local tunnels', async () => {
        const f = fixture();
        const previous = f.req.getMockImplementation()!;
        f.req.mockImplementation(async (args) =>
            args.includes('--tun-types') ? [] : previous(args)
        );
        expect(await f.broker.command({ action: 'begin' })).toEqual({
            stage: 'routes',
            routes: [{ origin, team: 'team', audience }],
        });
    });
    it('discards a delayed tunnel credential even if its transport ignores cancellation', async () => {
        const f = fixture();
        await select(f);
        const previous = f.req.getMockImplementation();
        if (!previous) throw new Error('Missing request fixture');
        let release!: (value: unknown) => void;
        let tokenRequested!: () => void;
        const reachedToken = new Promise<void>((resolve) => {
            tokenRequested = resolve;
        });
        f.req.mockImplementation(async (args) => {
            if (args.includes('token')) {
                tokenRequested();
                return new Promise((resolve) => {
                    release = resolve;
                });
            }
            return previous(args);
        });
        const pending = f.broker.command({ action: 'connect', origin });
        await reachedToken;
        const cancelled = f.broker.cancel();
        release(secret);
        await pending;
        await expect(cancelled).resolves.toMatchObject({ stage: 'cancelled' });
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.cli.dispose).toHaveBeenCalledTimes(1);
    });
    it('classifies authorization cleanup failure without exposing account details', async () => {
        const f = fixture();
        (f.cli.authorize as jest.Mock).mockRejectedValueOnce(
            new CloudflareCleanupFailure('profile-delete')
        );
        await expect(select(f)).resolves.toEqual({
            stage: 'error',
            issue: 'session-profile-delete',
        });
        expect(f.cli.dispose).toHaveBeenCalledTimes(1);
        expect(f.req).not.toHaveBeenCalled();
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.broker.hasActiveSetup).toBe(false);
    });
    it('prioritizes cleanup failure when initial discovery also fails', async () => {
        const f = fixture();
        f.req.mockRejectedValueOnce(new Error('synthetic discovery failure'));
        (f.cli.dispose as jest.Mock).mockRejectedValueOnce(
            new CloudflareCleanupFailure('local-files')
        );
        await expect(select(f)).resolves.toEqual({
            stage: 'error',
            issue: 'session-local-files',
        });
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.broker.hasActiveSetup).toBe(true);
        await expect(f.broker.cancel()).resolves.toEqual({
            stage: 'cancelled',
        });
        expect(f.broker.hasActiveSetup).toBe(false);
    });
    it('cancels while removing the temporary authorization before local start', async () => {
        const f = fixture();
        await select(f);
        let releaseCleanup!: () => void;
        let cleanupStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            cleanupStarted = resolve;
        });
        (f.cli.dispose as jest.Mock).mockImplementationOnce(() => {
            cleanupStarted();
            return new Promise<void>((resolve) => {
                releaseCleanup = resolve;
            });
        });
        const connecting = f.broker.command({ action: 'connect', origin });
        await started;
        const cancelling = f.broker.cancel();
        releaseCleanup();
        await expect(connecting).resolves.toEqual({ stage: 'cancelled' });
        await expect(cancelling).resolves.toEqual({ stage: 'cancelled' });
        expect(f.connect).not.toHaveBeenCalled();
        expect(f.broker.hasActiveSetup).toBe(false);
    });
});
