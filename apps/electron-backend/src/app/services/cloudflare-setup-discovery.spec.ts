import type { CloudflareSetupCli } from './cloudflare-setup-cli';
import {
    discoverCloudflareChoices,
    discoverCloudflareSetupRoutes,
    findCloudflareSetupRoutes,
    parseCloudflareChoices,
    requireTunnelToken,
} from './cloudflare-setup-discovery';

const hostname = 'library.example.test';
const team = 'team.cloudflareaccess.com';
const audience = 'a'.repeat(64);
const ingress = { hostname, service: 'http://127.0.0.1:4335' };
const application = {
    type: 'self_hosted',
    domain: hostname,
    aud: audience,
    oauth_configuration: {
        enabled: true,
        dynamic_client_registration: {
            enabled: true,
            allowed_uris: ['org.tvshell.iptvnator://oauth/callback'],
        },
    },
};

function routes(
    ingresses: unknown[] = [ingress],
    apps: unknown[] = [application],
    organization: unknown = { auth_domain: team },
    originRequest?: { httpHostHeader: string }
) {
    return findCloudflareSetupRoutes(
        { config: { ingress: ingresses, originRequest } },
        apps,
        organization
    );
}

describe('Cloudflare discovery pagination', () => {
    const account = 'a'.repeat(32);
    const tunnel = '11111111-1111-4111-8111-111111111111';
    const page = (index: number) => [
        '--page',
        String(index),
        '--per-page',
        '20',
    ];
    const session = () => {
        const request = jest.fn<
            Promise<unknown>,
            Parameters<CloudflareSetupCli['request']>
        >();
        return {
            account,
            tunnel,
            abort: new AbortController(),
            cli: { request, authorize: jest.fn(), dispose: jest.fn() },
        };
    };
    const accounts = (start: number) =>
        Array.from({ length: 20 }, (_, i) => ({
            id: (start + i).toString(16).padStart(32, '0'),
            name: 'Synthetic account',
        }));

    it('checks for an empty page after an exact multiple of account results', async () => {
        const active = session();
        const { request } = active.cli;
        const first = accounts(1);
        request.mockResolvedValueOnce(first).mockResolvedValueOnce([]);
        await expect(
            discoverCloudflareChoices(active, 'accounts')
        ).resolves.toEqual(first);
        expect(request.mock.calls).toEqual([
            [['accounts', 'list', ...page(1)], active.abort.signal, undefined],
            [['accounts', 'list', ...page(2)], active.abort.signal, undefined],
        ]);
    });

    it.each([false, true])(
        'continues after a full page of filtered-out tunnels (fallback %s)',
        async (fallback) => {
            const active = session();
            const { request } = active.cli;
            if (fallback) request.mockResolvedValueOnce([]);
            const choice = { id: tunnel, name: 'Remote' };
            request
                .mockResolvedValueOnce(
                    Array.from({ length: 20 }, () => ({
                        ...choice,
                        config_src: 'local',
                    }))
                )
                .mockResolvedValueOnce([{ ...choice, remote_config: true }]);
            await expect(
                discoverCloudflareChoices(active, 'tunnels')
            ).resolves.toEqual([choice]);
            const list = [
                'tunnels',
                'list',
                ...(fallback ? [] : ['--tun-types', 'cfd_tunnel']),
                '--is-deleted',
                'false',
            ];
            expect(request.mock.calls.slice(-2)).toEqual([
                [[...list, ...page(1)], active.abort.signal, account],
                [[...list, ...page(2)], active.abort.signal, account],
            ]);
        }
    );

    it('rejects a matching route when the second Access page overrides a path', async () => {
        const active = session();
        const { request } = active.cli;
        const first = [
            application,
            ...Array.from({ length: 19 }, (_, i) => ({
                domain: `other-${i}.example.test`,
            })),
        ];
        request
            .mockResolvedValueOnce({ config: { ingress: [ingress] } })
            .mockResolvedValueOnce(first)
            .mockResolvedValueOnce([{ domain: hostname + '/public' }])
            .mockResolvedValueOnce({ auth_domain: team });
        await expect(discoverCloudflareSetupRoutes(active)).resolves.toEqual(
            []
        );
        const list = ['zero-trust', 'access', 'applications', 'list'];
        expect(request.mock.calls.slice(1, 3)).toEqual([
            [[...list, ...page(1)], active.abort.signal, account],
            [[...list, ...page(2)], active.abort.signal, account],
        ]);
    });

    it('fails closed on a malformed second page instead of returning partial data', async () => {
        const active = session();
        active.cli.request
            .mockResolvedValueOnce(accounts(1))
            .mockResolvedValueOnce({ result: [] });
        await expect(
            discoverCloudflareChoices(active, 'accounts')
        ).rejects.toThrow('Invalid Cloudflare list');
    });

    it('accepts 1000 results only after an empty final page', async () => {
        const active = session();
        const { request } = active.cli;
        for (let i = 0; i < 50; i++)
            request.mockResolvedValueOnce(accounts(i * 20));
        request.mockResolvedValueOnce([]);
        await expect(
            discoverCloudflareChoices(active, 'accounts')
        ).resolves.toHaveLength(1000);
        expect(request).toHaveBeenCalledTimes(51);
    });

    it('stops without returning a partial list when the CLI keeps sending full pages', async () => {
        const active = session();
        active.cli.request.mockResolvedValue(accounts(1));
        await expect(
            discoverCloudflareChoices(active, 'accounts')
        ).rejects.toThrow('Cloudflare list too large');
        expect(active.cli.request).toHaveBeenCalledTimes(51);
    });

    it('does not request another page after cancellation', async () => {
        const active = session();
        active.cli.request.mockImplementationOnce(async () => {
            active.abort.abort();
            return accounts(1);
        });
        await expect(
            discoverCloudflareChoices(active, 'accounts')
        ).rejects.toThrow();
        expect(active.cli.request).toHaveBeenCalledTimes(1);
    });
});

describe('Cloudflare discovery response validation', () => {
    it('filters malformed account and tunnel entries without inventing choices', () => {
        expect(() => parseCloudflareChoices(null, 'accounts')).toThrow(
            'Invalid Cloudflare list'
        );
        const id = 'a'.repeat(32);
        expect(
            parseCloudflareChoices(
                [
                    null,
                    [],
                    12,
                    { id },
                    { id: 'invalid', name: 'A' },
                    { id, name: 1 },
                    { id, name: 'x'.repeat(161) },
                    { id, name: 'Account' },
                ],
                'accounts'
            )
        ).toEqual([{ id, name: 'Account' }]);
        const tunnel = {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Tunnel',
            remote_config: true,
        };
        expect(
            parseCloudflareChoices(
                [
                    { ...tunnel, deleted_at: '2026-01-01' },
                    { ...tunnel, tun_type: 'warp_connector' },
                    { ...tunnel, remote_config: false, config_src: 'local' },
                    { ...tunnel, tun_type: 'cfd_tunnel' },
                ],
                'tunnels'
            )
        ).toEqual([{ id: tunnel.id, name: tunnel.name }]);
    });

    it.each([
        { ...ingress, service: 'http://127.0.0.1:4444' },
        { ...ingress, hostname: 'bad host' },
        { ...ingress, path: '^/public$' },
        { ...ingress, originRequest: { httpHostHeader: 'other.example.test' } },
    ])('rejects an incompatible ingress', (invalid) => {
        expect(routes([invalid])).toEqual([]);
    });

    it('rejects ambiguous routes, catchall precedence and mismatched global origin headers', () => {
        expect(routes([ingress, ingress])).toEqual([]);
        expect(
            routes([
                {
                    hostname: '*.example.test',
                    service: 'http://127.0.0.1:4335',
                },
                ingress,
            ])
        ).toEqual([]);
        expect(
            routes([ingress], undefined, undefined, {
                httpHostHeader: 'other.example.test',
            })
        ).toEqual([]);
        expect(
            routes([ingress], undefined, {
                auth_domain: 'outside.example.test',
            })
        ).toEqual([]);
        expect(routes([ingress], undefined, {})).toEqual([]);
        expect(
            routes([{ ...ingress, service: 'http://localhost:4335' }])
        ).toHaveLength(1);
    });

    it.each([
        { ...application, type: 'other' },
        { ...application, domain: 'different.example.test' },
        { ...application, aud: 'invalid' },
        { ...application, oauth_configuration: { enabled: false } },
        {
            ...application,
            oauth_configuration: {
                enabled: true,
                dynamic_client_registration: { enabled: false },
            },
        },
        {
            ...application,
            oauth_configuration: {
                enabled: true,
                dynamic_client_registration: {
                    enabled: true,
                    allowed_uris: ['https://different.example.test'],
                },
            },
        },
        {
            ...application,
            destinations: [{ overrides: [{ behavior: 'public' }] }],
        },
    ])('rejects an incompatible Access application', (invalid) => {
        expect(routes([ingress], [invalid])).toEqual([]);
    });

    it('rejects any unrecognized path-specific Access override or duplicate matching application', () => {
        expect(routes([ingress], [application, application])).toEqual([]);
        expect(
            routes([ingress], [application, { domain: hostname + '/public' }])
        ).toEqual([]);
        expect(
            routes(
                [ingress],
                [
                    application,
                    {
                        domain:
                            hostname + '/api/v1/device-pairing/tv-oauth/start',
                    },
                ]
            )
        ).toHaveLength(1);
        expect(routes([ingress], [application, null])).toHaveLength(1);
    });

    it('returns distinct protected routes with their own audience and rejects unmatched aliases', () => {
        const otherHost = 'second.example.test';
        const otherAudience = 'b'.repeat(64);
        expect(
            routes(
                [
                    ingress,
                    { ...ingress, hostname: otherHost },
                    { ...ingress, hostname: 'unmatched.example.test' },
                ],
                [
                    application,
                    { ...application, domain: otherHost, aud: otherAudience },
                ]
            )
        ).toEqual([
            { origin: 'https://' + hostname, team: 'team', audience },
            {
                origin: 'https://' + otherHost,
                team: 'team',
                audience: otherAudience,
            },
        ]);
    });
    it('does not accept malformed or unbounded credentials', () => {
        for (const token of [
            null,
            '',
            'x'.repeat(8193),
            'invalid secret 12345678',
        ]) {
            expect(() => requireTunnelToken(token)).toThrow(
                'Invalid tunnel credential'
            );
        }
        expect(requireTunnelToken('synthetic-tunnel-secret-1234')).toBe(
            'synthetic-tunnel-secret-1234'
        );
    });
});
