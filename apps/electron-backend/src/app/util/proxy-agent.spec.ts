import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import { createProxyAgentFactory, proxyAppliesToUrl } from './proxy-agent';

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
        expect(
            proxyAppliesToUrl(bare, new URL('https://[2001:db8::1]/'))
        ).toBe(false);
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
});
