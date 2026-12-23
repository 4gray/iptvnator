import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import createDebug from 'debug';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import {
    applyTargetTlsTrust,
    createProxyAgentFactory,
    proxyAppliesToUrl,
    suppressProxyAgentDebug,
    withConnectDeadline,
} from './proxy-agent';

function proxy(overrides: Partial<ResolvedProxy> = {}): ResolvedProxy {
    return { url: 'http://proxy.test:8080', bypass: [], ...overrides };
}

describe('proxyAppliesToUrl', () => {
    it('applies to a host that is not bypassed', () => {
        expect(
            proxyAppliesToUrl(proxy(), new URL('https://portal.example/live'))
        ).toBe(true);
    });

    it('bypasses an exact host match', () => {
        expect(
            proxyAppliesToUrl(
                proxy({ bypass: ['portal.example'] }),
                new URL('https://portal.example/live')
            )
        ).toBe(false);
    });

    it('bypasses a dotted-suffix and leading-dot domain match', () => {
        const p = proxy({ bypass: ['.example'] });
        expect(proxyAppliesToUrl(p, new URL('https://portal.example/'))).toBe(
            false
        );
        expect(proxyAppliesToUrl(p, new URL('https://a.b.example/'))).toBe(
            false
        );
        expect(proxyAppliesToUrl(p, new URL('https://example.org/'))).toBe(
            true
        );
    });

    it('honours a port-qualified bypass entry', () => {
        const p = proxy({ bypass: ['portal.example:8443'] });
        expect(
            proxyAppliesToUrl(p, new URL('https://portal.example:8443/'))
        ).toBe(false);
        expect(proxyAppliesToUrl(p, new URL('https://portal.example/'))).toBe(
            true
        );
    });

    it('bypasses a bracketed IPv6 entry, with and without a port', () => {
        const withPort = proxy({ bypass: ['[2001:db8::1]:8080'] });
        expect(
            proxyAppliesToUrl(withPort, new URL('http://[2001:db8::1]:8080/'))
        ).toBe(false);
        // Same host on another port is not bypassed.
        expect(
            proxyAppliesToUrl(withPort, new URL('http://[2001:db8::1]:9090/'))
        ).toBe(true);

        const bare = proxy({ bypass: ['[2001:db8::1]'] });
        expect(proxyAppliesToUrl(bare, new URL('https://[2001:db8::1]/'))).toBe(
            false
        );
    });

    it('bypasses everything on a wildcard', () => {
        expect(
            proxyAppliesToUrl(
                proxy({ bypass: ['*'] }),
                new URL('https://portal.example/')
            )
        ).toBe(false);
    });
});

describe('createProxyAgentFactory', () => {
    it('builds CONNECT agents for an HTTP proxy', () => {
        const factory = createProxyAgentFactory(proxy());
        expect(factory.createHttpAgent?.()).toBeInstanceOf(HttpProxyAgent);
        expect(factory.createHttpsAgent?.()).toBeInstanceOf(HttpsProxyAgent);
    });

    it('builds a SOCKS agent for both schemes of a socks proxy', () => {
        const factory = createProxyAgentFactory(
            proxy({ url: 'socks5h://127.0.0.1:1080' })
        );
        expect(factory.createHttpAgent?.()).toBeInstanceOf(SocksProxyAgent);
        expect(factory.createHttpsAgent?.()).toBeInstanceOf(SocksProxyAgent);
    });

    it('embeds url-encoded credentials in the proxy URL', () => {
        const agent = createProxyAgentFactory(
            proxy({
                url: 'http://proxy.test:8080',
                username: 'a b',
                password: 'p@ss',
            })
        ).createHttpsAgent?.() as unknown as { proxy: URL };
        // https-proxy-agent exposes the parsed upstream URL as `proxy`.
        expect(agent.proxy.username).toBe('a%20b');
        expect(agent.proxy.password).toBe('p%40ss');
    });

    it('still builds agents when a negotiation timeout is given', () => {
        const factory = createProxyAgentFactory(proxy(), 10000);
        expect(factory.createHttpsAgent?.()).toBeInstanceOf(HttpsProxyAgent);
        expect(factory.createHttpAgent?.()).toBeInstanceOf(HttpProxyAgent);
    });

    it('exposes the trusted hosts so a proxied hop reuses the direct policy', () => {
        expect(
            createProxyAgentFactory(proxy(), undefined, ['a.local'])
                .trustedInsecureTlsHosts
        ).toEqual(['a.local']);
    });
});

describe('createProxyAgentFactory target TLS trust (#2579 MF3 / #153 point 3)', () => {
    afterEach(() => jest.restoreAllMocks());

    async function connectThrough(
        target: URL
    ): Promise<Record<string, unknown>> {
        const spy = jest
            .spyOn(HttpsProxyAgent.prototype, 'connect')
            .mockResolvedValue({} as never);
        const agent = createProxyAgentFactory(proxy(), undefined, [
            'trusted.local',
        ]).createHttpsAgent?.(undefined, target) as unknown as {
            connect: (req: unknown, opts: unknown) => Promise<unknown>;
        };
        await agent.connect({}, { secureEndpoint: true });
        return spy.mock.calls[0][1] as unknown as Record<string, unknown>;
    }

    it('keeps certificate validation on for an untrusted host', async () => {
        const opts = await connectThrough(new URL('https://other.local/live'));
        expect(opts).toMatchObject({ rejectUnauthorized: true });
    });

    it('relaxes validation for a host the user trusted', async () => {
        const opts = await connectThrough(
            new URL('https://trusted.local/live')
        );
        expect(opts).toMatchObject({ rejectUnauthorized: false });
    });
});

describe('createProxyAgentFactory TLS options', () => {
    afterEach(() => jest.restoreAllMocks());

    it("keeps the caller's certificate authorities for the target", async () => {
        const spy = jest
            .spyOn(HttpsProxyAgent.prototype, 'connect')
            .mockResolvedValue({} as never);
        const agent = createProxyAgentFactory(
            proxy(),
            undefined,
            [],
            ['private-ca']
        ).createHttpsAgent?.(
            undefined,
            new URL('https://sync.example/')
        ) as unknown as {
            connect: (req: unknown, opts: unknown) => Promise<unknown>;
        };
        await agent.connect({}, { secureEndpoint: true });
        expect(spy.mock.calls[0][1]).toMatchObject({
            ca: ['private-ca'],
            rejectUnauthorized: true,
        });
    });

    it.each([
        ['https://proxy.example:8443', 'proxy.example'],
        ['https://192.0.2.1:8443', undefined],
        ['https://[2001:db8::1]:8443', undefined],
        ['http://proxy.example:8080', undefined],
    ])('sends the right SNI to %s for an HTTP target', (url, servername) => {
        const agent = createProxyAgentFactory(
            proxy({ url })
        ).createHttpAgent?.() as unknown as {
            connectOpts: { servername?: string };
        };
        expect(agent.connectOpts.servername).toBe(servername);
    });
});

describe('applyTargetTlsTrust (#2579 MF3)', () => {
    it('merges rejectUnauthorized into the per-request connect options', () => {
        const agent = {
            connect: (_req: unknown, opts: unknown): unknown => opts,
        };
        applyTargetTlsTrust(agent, false);
        expect(agent.connect({}, { secureEndpoint: true })).toEqual({
            secureEndpoint: true,
            rejectUnauthorized: false,
        });
    });

    it('composes under withConnectDeadline, forwarding the merged options', async () => {
        const seen: Record<string, unknown>[] = [];
        const agent = {
            connect: (
                _req: unknown,
                opts: Record<string, unknown>
            ): Promise<string> => {
                seen.push(opts);
                return Promise.resolve('socket');
            },
        };
        withConnectDeadline(applyTargetTlsTrust(agent, true), 1000);
        await (agent.connect as (r: unknown, o: unknown) => Promise<unknown>)(
            {},
            { secureEndpoint: true }
        );
        expect(seen[0]).toEqual({
            secureEndpoint: true,
            rejectUnauthorized: true,
        });
    });
});

describe('suppressProxyAgentDebug (#2579 P1)', () => {
    afterEach(() => createDebug.disable());

    it('disables the credential-bearing proxy namespaces but keeps the rest', () => {
        createDebug.enable('*');
        suppressProxyAgentDebug();
        expect(createDebug('https-proxy-agent').enabled).toBe(false);
        expect(createDebug('http-proxy-agent').enabled).toBe(false);
        expect(createDebug('socks-proxy-agent').enabled).toBe(false);
        expect(createDebug('agent-base').enabled).toBe(false);
        // An unrelated namespace stays enabled.
        expect(createDebug('app:portal').enabled).toBe(true);
    });

    it('enables nothing new when DEBUG is unset', () => {
        createDebug.disable();
        suppressProxyAgentDebug();
        expect(createDebug('https-proxy-agent').enabled).toBe(false);
        expect(createDebug('app:portal').enabled).toBe(false);
    });
});

describe('withConnectDeadline (#2579 P2)', () => {
    it('returns the agent untouched when no timeout is given', () => {
        const agent = { connect: () => 'sync-socket' };
        expect(withConnectDeadline(agent)).toBe(agent);
        expect(agent.connect()).toBe('sync-socket');
    });

    it('passes a synchronous connect() straight through', () => {
        const socket = {};
        const agent = { connect: () => socket };
        withConnectDeadline(agent, 50);
        expect((agent.connect as (...a: unknown[]) => unknown)({}, {})).toBe(
            socket
        );
    });

    it('resolves with the socket and does not destroy it when negotiation beats the deadline', async () => {
        const socket = { destroy: jest.fn() };
        const agent = { connect: () => Promise.resolve(socket) };
        withConnectDeadline(agent, 1000);
        await expect(
            (agent.connect as (...a: unknown[]) => Promise<unknown>)({}, {})
        ).resolves.toBe(socket);
        expect(socket.destroy).not.toHaveBeenCalled();
    });

    it('rejects and destroys the pending socket when negotiation exceeds the deadline', async () => {
        const destroy = jest.fn();
        let settle!: (socket: unknown) => void;
        const slow = new Promise<unknown>((resolve) => {
            settle = resolve;
        });
        const agent = { connect: () => slow };
        withConnectDeadline(agent, 20);
        const result = (agent.connect as (...a: unknown[]) => Promise<unknown>)(
            {},
            {}
        );
        await expect(result).rejects.toThrow(
            /did not complete CONNECT within 20 ms/
        );
        // The agent eventually produces its socket; the wrapper must destroy it
        // rather than leak the proxy connection.
        settle({ destroy });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('calls onDeadline the moment it fires, before the socket settles (#2579 MF3-small)', async () => {
        const onDeadline = jest.fn();
        // A connect() that never settles — a proxy that accepts TCP but never
        // answers CONNECT. The hook must still run and close the socket.
        const agent = { connect: () => new Promise<never>(() => undefined) };
        withConnectDeadline(agent, 20, onDeadline);
        const result = (agent.connect as (...a: unknown[]) => Promise<unknown>)(
            {},
            {}
        );
        await expect(result).rejects.toThrow(
            /did not complete CONNECT within 20 ms/
        );
        expect(onDeadline).toHaveBeenCalledTimes(1);
    });
});
