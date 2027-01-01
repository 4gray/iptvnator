import { PassThrough } from 'node:stream';
import axios from 'axios';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { LookupFunction } from 'node:net';
import { UnsafeUrlError } from '../events/url-safety';
import {
    requestWithValidatedRedirects,
    type ValidatedRequestAgentFactory,
} from './validated-axios';

jest.mock('axios', () => ({
    __esModule: true,
    default: jest.fn(),
}));

const axiosMock = axios as unknown as jest.Mock;

/** Every variable axios' proxy resolution reads, in both spellings. */
const PROXY_ENV_NAMES = [
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'no_proxy',
].flatMap((name) => [name, name.toUpperCase()]);

describe('requestWithValidatedRedirects', () => {
    const publicResolver = async () => ['93.184.216.34'];
    let ambientProxyEnv: Record<string, string | undefined>;

    // The observer decision reads the process environment; a runner that
    // exports a proxy must not change what these cases prove.
    beforeEach(() => {
        ambientProxyEnv = Object.fromEntries(
            PROXY_ENV_NAMES.map((name) => [name, process.env[name]])
        );
        for (const name of PROXY_ENV_NAMES) delete process.env[name];
    });

    afterEach(() => {
        for (const name of PROXY_ENV_NAMES) {
            const value = ambientProxyEnv[name];
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    function createCapturingAgentFactory() {
        const lookups: LookupFunction[] = [];
        const factory: ValidatedRequestAgentFactory = {
            createHttpsAgent: jest.fn((lookup) => {
                if (!lookup) {
                    throw new Error('Expected a pinned lookup');
                }
                lookups.push(lookup);
                return new HttpsAgent({ lookup });
            }),
        };

        return { factory, lookups };
    }

    beforeEach(() => {
        axiosMock.mockReset();
    });

    it('applies a conditional tag only at its validated redirect hop', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://feed.example/tv' },
            })
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: '/moved' },
            })
            .mockResolvedValueOnce({ status: 200, headers: {} });
        await requestWithValidatedRedirects(
            'https://playlist.example/go',
            {
                ifNoneMatch: (url) =>
                    url === 'https://feed.example/tv' ? '"guide"' : undefined,
            },
            { resolveHostname: publicResolver }
        );
        expect(
            axiosMock.mock.calls.map(
                ([config]) => config.headers?.['If-None-Match']
            )
        ).toEqual([undefined, '"guide"', undefined]);
    });

    it('closes intermediate response streams before requesting the next hop', async () => {
        const intermediate = new PassThrough();
        const final = new PassThrough();
        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: { location: '/final' },
            data: intermediate,
        });
        axiosMock.mockImplementationOnce(async () => {
            expect(intermediate.destroyed).toBe(true);
            return { status: 200, headers: {}, data: final };
        });
        const response = await requestWithValidatedRedirects(
            'https://example.com/start',
            { responseType: 'stream' },
            { resolveHostname: publicResolver }
        );
        expect(response.data).toBe(final);
        expect(response.finalUrl).toBe('https://example.com/final');
        expect(final.destroyed).toBe(false);
        final.destroy();
    });

    it('closes a redirect stream even when its location is missing', async () => {
        const body = new PassThrough();
        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: {},
            data: body,
        });
        await expect(
            requestWithValidatedRedirects(
                'https://example.com/start',
                { responseType: 'stream' },
                { resolveHostname: publicResolver }
            )
        ).rejects.toThrow('location');
        expect(body.destroyed).toBe(true);
    });

    it('rejects a redirect target that violates the URL policy', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: {
                location: 'http://169.254.169.254/latest/meta-data',
            },
        });

        await expect(
            requestWithValidatedRedirects(
                'https://example.com/player_api.php',
                { method: 'GET' },
                { resolveHostname: publicResolver }
            )
        ).rejects.toBeInstanceOf(UnsafeUrlError);
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('pins the socket lookup to the address validated by the URL policy', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 200,
            headers: {},
            data: '#EXTM3U',
        });
        const { factory, lookups } = createCapturingAgentFactory();

        await requestWithValidatedRedirects(
            'https://epg.example/guide.xml',
            { agentFactory: factory, method: 'GET' },
            {
                resolveHostname: async () => ['93.184.216.34'],
            }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        const resolvePinned = (options: LookupOptions) =>
            new Promise((resolve) => {
                let lookupReturned = false;
                lookups[0]('epg.example', options, (error, address, family) =>
                    resolve({
                        code: error?.code,
                        address,
                        family,
                        lookupReturned,
                    })
                );
                lookupReturned = true;
            });

        expect(factory.createHttpsAgent).toHaveBeenCalledWith(
            lookups[0],
            new URL('https://epg.example/guide.xml')
        );
        expect(requestConfig.httpsAgent).toBeInstanceOf(HttpsAgent);
        expect(requestConfig).not.toHaveProperty('agentFactory');
        expect(await resolvePinned({ all: false, family: 0 })).toMatchObject({
            code: undefined,
            address: '93.184.216.34',
            family: 4,
            lookupReturned: true,
        });
        expect(await resolvePinned({ all: true, family: 4 })).toMatchObject({
            code: undefined,
            address: [{ address: '93.184.216.34', family: 4 }],
            lookupReturned: true,
        });
        expect(await resolvePinned({ all: true, family: 6 })).toMatchObject({
            code: 'ENOTFOUND',
            address: [],
            lookupReturned: true,
        });
        expect(requestConfig.proxy).toBe(false);
        expect(requestConfig.url).toBe('https://epg.example/guide.xml');
    });

    it('hands the request its own observed agent when onConnect is requested', async () => {
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });
        const onConnect = jest.fn();

        await requestWithValidatedRedirects(
            'http://panel.example/player_api.php',
            { method: 'GET', onConnect },
            // The portal handlers' policy: private targets allowed, no pinning,
            // which used to leave the request on the shared global agent.
            { allowPrivateNetworks: true }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        expect(requestConfig).not.toHaveProperty('onConnect');
        expect(requestConfig.httpAgent).toBeInstanceOf(HttpAgent);
        // The observer is installed on the instance, never on the prototype
        // every other agent shares.
        expect(
            Object.prototype.hasOwnProperty.call(
                requestConfig.httpAgent,
                'addRequest'
            )
        ).toBe(true);
        expect(
            Object.prototype.hasOwnProperty.call(new HttpAgent(), 'addRequest')
        ).toBe(false);
        expect(onConnect).not.toHaveBeenCalled();
    });

    it('does not observe a socket that would belong to an environment proxy', async () => {
        process.env['HTTP_PROXY'] = 'http://proxy.example:3128';
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });

        await requestWithValidatedRedirects(
            'http://panel.example/player_api.php',
            { method: 'GET', onConnect: jest.fn() },
            { allowPrivateNetworks: true }
        );

        // Through a proxy the handshake proves nothing about the portal,
        // so the request keeps axios' proxy support and gets no observer.
        const requestConfig = axiosMock.mock.calls[0][0];
        expect(requestConfig.httpAgent).toBeUndefined();
        expect(requestConfig.proxy).not.toBe(false);
    });

    it('reads the proxy variables the way axios does: an empty lowercase one does not mask the uppercase one', async () => {
        process.env['http_proxy'] = '';
        process.env['HTTP_PROXY'] = 'http://proxy.example:3128';
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });

        await requestWithValidatedRedirects(
            'http://panel.example/player_api.php',
            { method: 'GET', onConnect: jest.fn() },
            { allowPrivateNetworks: true }
        );

        expect(axiosMock.mock.calls[0][0].httpAgent).toBeUndefined();
    });

    it('keeps observing a portal that no_proxy exempts from the environment proxy', async () => {
        process.env['http_proxy'] = 'http://proxy.example:3128';
        process.env['no_proxy'] = 'localhost,panel.example';
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });

        await requestWithValidatedRedirects(
            'http://panel.example/player_api.php',
            { method: 'GET', onConnect: jest.fn() },
            { allowPrivateNetworks: true }
        );

        // axios connects directly here, so the handshake is the portal's own.
        const requestConfig = axiosMock.mock.calls[0][0];
        expect(requestConfig.httpAgent).toBeInstanceOf(HttpAgent);
        expect(
            Object.prototype.hasOwnProperty.call(
                requestConfig.httpAgent,
                'addRequest'
            )
        ).toBe(true);
    });

    it('still observes a pinned request under an environment proxy, since pinning disables the proxy', async () => {
        process.env['https_proxy'] = 'http://proxy.example:3128';
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });

        await requestWithValidatedRedirects(
            'https://panel.example/player_api.php',
            { method: 'GET', onConnect: jest.fn() },
            { resolveHostname: publicResolver }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        expect(requestConfig.proxy).toBe(false);
        expect(
            Object.prototype.hasOwnProperty.call(
                requestConfig.httpsAgent,
                'addRequest'
            )
        ).toBe(true);
    });

    it('observes the agent an explicit factory supplies instead of replacing it', async () => {
        axiosMock.mockResolvedValueOnce({ status: 200, headers: {}, data: {} });
        const { factory } = createCapturingAgentFactory();

        await requestWithValidatedRedirects(
            'https://panel.example/player_api.php',
            { agentFactory: factory, method: 'GET', onConnect: jest.fn() },
            { resolveHostname: publicResolver }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        const created = jest.mocked(factory.createHttpsAgent).mock.results[0]
            .value;
        expect(requestConfig.httpsAgent).toBe(created);
        expect(
            Object.prototype.hasOwnProperty.call(created, 'addRequest')
        ).toBe(true);
    });

    it('supplies the validated lookup to an explicit HTTP agent factory', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 200,
            headers: {},
            data: '#EXTM3U',
        });
        let pinnedLookup: LookupFunction | undefined;
        const factory: ValidatedRequestAgentFactory = {
            createHttpAgent: jest.fn((lookup) => {
                pinnedLookup = lookup;
                return new HttpAgent({ lookup });
            }),
        };

        await requestWithValidatedRedirects(
            'http://playlist.example/list.m3u',
            { agentFactory: factory, method: 'GET' },
            { resolveHostname: publicResolver }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        expect(factory.createHttpAgent).toHaveBeenCalledWith(pinnedLookup);
        expect(requestConfig.httpAgent).toBeInstanceOf(HttpAgent);
        expect(requestConfig).not.toHaveProperty('agentFactory');
    });

    it('uses a custom HTTPS agent factory when private networks are allowed', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 200,
            headers: {},
            data: '#EXTM3U',
        });
        const factory: ValidatedRequestAgentFactory = {
            createHttpsAgent: jest.fn((lookup) => new HttpsAgent({ lookup })),
        };

        await requestWithValidatedRedirects(
            'https://192.168.1.10/list.m3u',
            { agentFactory: factory, method: 'GET' },
            { allowPrivateNetworks: true }
        );

        const requestConfig = axiosMock.mock.calls[0][0];
        expect(factory.createHttpsAgent).toHaveBeenCalledWith(
            undefined,
            new URL('https://192.168.1.10/list.m3u')
        );
        expect(requestConfig.httpsAgent).toBeInstanceOf(HttpsAgent);
        expect(requestConfig).not.toHaveProperty('agentFactory');
    });

    it('allows same-origin private redirects when private redirect access is disabled', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: '/media.ts' },
            })
            .mockResolvedValueOnce({
                status: 206,
                headers: {},
                data: 'ok',
            });

        const response = await requestWithValidatedRedirects(
            'http://192.168.1.10/start',
            { method: 'GET' },
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
            }
        );

        expect(response.status).toBe(206);
        expect(axiosMock).toHaveBeenCalledTimes(2);
        expect(axiosMock.mock.calls[1][0].url).toBe(
            'http://192.168.1.10/media.ts'
        );
    });

    it('rejects cross-origin private redirects when private redirect access is disabled', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: { location: 'http://127.0.0.1/admin' },
        });

        await expect(
            requestWithValidatedRedirects(
                'http://192.168.1.10/start',
                { method: 'GET' },
                {
                    allowPrivateNetworkRedirects: false,
                    allowPrivateNetworks: true,
                }
            )
        ).rejects.toMatchObject({
            message: 'URL points to a private or local network address',
        });
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('reuses the initially validated addresses for same-origin redirects when private redirect access is disabled', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: '/media.ts' },
            })
            .mockResolvedValueOnce({
                status: 206,
                headers: {},
                data: 'ok',
            });
        const { factory, lookups } = createCapturingAgentFactory();
        const resolveHostname = jest.fn(async () => ['93.184.216.34']);

        const response = await requestWithValidatedRedirects(
            'https://portal.example/start',
            { agentFactory: factory, method: 'GET' },
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
                resolveHostname,
            }
        );

        const resolvePinnedAddress = async (callIndex: number) => {
            return new Promise<string | LookupAddress[]>((resolve, reject) => {
                lookups[callIndex](
                    'portal.example',
                    { all: false, family: 0 } as LookupOptions,
                    (error, address) => {
                        if (error) {
                            reject(error);
                            return;
                        }
                        resolve(address);
                    }
                );
            });
        };

        expect(response.status).toBe(206);
        expect(resolveHostname).toHaveBeenCalledTimes(1);
        expect(factory.createHttpsAgent).toHaveBeenCalledTimes(2);
        await expect(resolvePinnedAddress(0)).resolves.toBe('93.184.216.34');
        await expect(resolvePinnedAddress(1)).resolves.toBe('93.184.216.34');
    });

    it('revalidates and repins every redirect hop', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://cdn.example/guide.xml' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: '<tv />',
            });
        const { factory, lookups } = createCapturingAgentFactory();
        const resolveHostname = jest.fn(async (hostname: string) =>
            hostname === 'epg.example' ? ['93.184.216.34'] : ['142.250.191.110']
        );

        await requestWithValidatedRedirects(
            'https://epg.example/guide.xml',
            { agentFactory: factory, method: 'GET' },
            { resolveHostname }
        );

        const resolvePinnedAddress = async (callIndex: number) => {
            return new Promise<string | LookupAddress[]>((resolve, reject) => {
                lookups[callIndex](
                    'ignored.example',
                    { all: false, family: 0 } as LookupOptions,
                    (error, address) => {
                        if (error) {
                            reject(error);
                            return;
                        }
                        resolve(address);
                    }
                );
            });
        };

        expect(resolveHostname).toHaveBeenNthCalledWith(1, 'epg.example');
        expect(resolveHostname).toHaveBeenNthCalledWith(2, 'cdn.example');
        expect(factory.createHttpsAgent).toHaveBeenCalledTimes(2);
        await expect(resolvePinnedAddress(0)).resolves.toBe('93.184.216.34');
        await expect(resolvePinnedAddress(1)).resolves.toBe('142.250.191.110');
    });

    it('removes sensitive headers when a redirect changes host', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://cdn.example.net/playlist.m3u' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: '#EXTM3U',
            });

        await requestWithValidatedRedirects(
            'https://example.com/playlist.m3u',
            {
                headers: {
                    Authorization: 'Bearer secret',
                    Cookie: 'session=secret',
                    Accept: 'text/plain',
                },
                method: 'GET',
            },
            { resolveHostname: publicResolver }
        );

        const redirectedConfig = axiosMock.mock.calls[1][0];
        expect(redirectedConfig.headers).toMatchObject({
            Accept: 'text/plain',
        });
        expect(redirectedConfig.headers).not.toHaveProperty('Authorization');
        expect(redirectedConfig.headers).not.toHaveProperty('Cookie');
    });

    it('keeps sensitive headers when a redirect upgrades the scheme on the same host', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://portal.example/portal.php' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: { js: { token: 'abc' } },
            });

        await requestWithValidatedRedirects(
            'http://portal.example/portal.php',
            {
                auth: { password: 'secret', username: 'provider' },
                headers: {
                    Authorization: 'Bearer secret',
                    Cookie: 'mac=00:1A:79:AA:BB:CC',
                    Accept: '*/*',
                },
                method: 'GET',
                params: { token: 'secret' },
            },
            { resolveHostname: publicResolver }
        );

        const redirectedConfig = axiosMock.mock.calls[1][0];
        expect(redirectedConfig.headers).toMatchObject({
            Accept: '*/*',
            Authorization: 'Bearer secret',
            Cookie: 'mac=00:1A:79:AA:BB:CC',
        });
        expect(redirectedConfig.auth).toEqual({
            password: 'secret',
            username: 'provider',
        });
        expect(redirectedConfig.params).toEqual({ token: 'secret' });
    });

    it('keeps sensitive headers when a redirect changes the port on the same host', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: {
                    location: 'http://portal.example:8080/server/load.php',
                },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: { js: {} },
            });

        await requestWithValidatedRedirects(
            'http://portal.example/server/load.php',
            {
                headers: {
                    Authorization: 'Bearer secret',
                    Cookie: 'mac=00:1A:79:AA:BB:CC',
                },
                method: 'GET',
            },
            { resolveHostname: publicResolver }
        );

        const redirectedConfig = axiosMock.mock.calls[1][0];
        expect(redirectedConfig.headers).toMatchObject({
            Authorization: 'Bearer secret',
            Cookie: 'mac=00:1A:79:AA:BB:CC',
        });
    });

    it('replays the request body on a same-host scheme-upgrade redirect', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 307,
                headers: { location: 'https://portal.example/submit' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: 'ok',
            });

        await requestWithValidatedRedirects(
            'http://portal.example/submit',
            { data: { payload: true }, method: 'POST' },
            { resolveHostname: publicResolver }
        );

        expect(axiosMock).toHaveBeenCalledTimes(2);
        expect(axiosMock.mock.calls[1][0].data).toEqual({ payload: true });
    });

    it('strips sensitive headers when a same-host redirect downgrades https to http', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'http://portal.example/portal.php' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: { js: {} },
            });

        await requestWithValidatedRedirects(
            'https://portal.example/portal.php',
            {
                auth: { password: 'secret', username: 'provider' },
                headers: {
                    Authorization: 'Bearer secret',
                    Cookie: 'mac=00:1A:79:AA:BB:CC',
                    Accept: '*/*',
                },
                method: 'GET',
                params: { token: 'secret' },
            },
            { resolveHostname: publicResolver }
        );

        // A session obtained over TLS must never be replayed in cleartext.
        const redirectedConfig = axiosMock.mock.calls[1][0];
        expect(redirectedConfig.headers).toMatchObject({ Accept: '*/*' });
        expect(redirectedConfig.headers).not.toHaveProperty('Authorization');
        expect(redirectedConfig.headers).not.toHaveProperty('Cookie');
        expect(redirectedConfig.auth).toBeUndefined();
        expect(redirectedConfig.params).toBeUndefined();
    });

    it('rejects a same-host https-to-http redirect that would replay a request body', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 307,
            headers: { location: 'http://portal.example/submit' },
        });

        await expect(
            requestWithValidatedRedirects(
                'https://portal.example/submit',
                { data: { secret: true }, method: 'POST' },
                { resolveHostname: publicResolver }
            )
        ).rejects.toThrow(/request bodies/i);
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('does not forward axios params to a cross-host redirect', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://cdn.example.net/playlist.m3u' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: '#EXTM3U',
            });

        await requestWithValidatedRedirects(
            'https://example.com/playlist.m3u',
            {
                method: 'GET',
                params: { token: 'secret' },
            },
            { resolveHostname: publicResolver }
        );

        expect(axiosMock.mock.calls[1][0].params).toBeUndefined();
    });

    it('does not forward axios basic auth to a cross-host redirect', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 302,
                headers: { location: 'https://cdn.example.net/playlist.m3u' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: '#EXTM3U',
            });

        await requestWithValidatedRedirects(
            'https://example.com/playlist.m3u',
            {
                auth: { password: 'secret', username: 'provider' },
                method: 'GET',
            },
            { resolveHostname: publicResolver }
        );

        expect(axiosMock.mock.calls[1][0].auth).toBeUndefined();
    });

    it('rejects a cross-host redirect that would replay a request body', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 307,
            headers: { location: 'https://other.example/submit' },
        });

        await expect(
            requestWithValidatedRedirects(
                'https://example.com/submit',
                { data: { secret: true }, method: 'POST' },
                { resolveHostname: publicResolver }
            )
        ).rejects.toThrow(/request bodies/i);
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('rejects redirects without a location header', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: {},
        });

        await expect(
            requestWithValidatedRedirects(
                'https://example.com/start',
                { method: 'GET' },
                { resolveHostname: publicResolver }
            )
        ).rejects.toMatchObject({
            message: expect.stringMatching(/location/i),
            status: 502,
        });
    });

    it('stops after the configured redirect limit', async () => {
        axiosMock.mockResolvedValue({
            status: 302,
            headers: { location: '/again' },
        });

        await expect(
            requestWithValidatedRedirects(
                'https://example.com/start',
                { method: 'GET' },
                { resolveHostname: publicResolver },
                1
            )
        ).rejects.toMatchObject({
            message: expect.stringMatching(/too many redirects/i),
            status: 502,
        });
        expect(axiosMock).toHaveBeenCalledTimes(2);
    });

    it('converts a 303 redirect to GET and removes the request body', async () => {
        axiosMock
            .mockResolvedValueOnce({
                status: 303,
                headers: { location: '/result' },
            })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: 'ok',
            });

        await requestWithValidatedRedirects(
            'https://example.com/submit',
            { data: { value: 1 }, method: 'POST' },
            { resolveHostname: publicResolver }
        );

        expect(axiosMock.mock.calls[1][0]).toMatchObject({
            data: undefined,
            method: 'GET',
            url: 'https://example.com/result',
        });
    });

    it.each([301, 302])(
        'converts a POST redirected with %i to GET and removes the request body',
        async (status) => {
            axiosMock
                .mockResolvedValueOnce({
                    status,
                    headers: { location: '/result' },
                })
                .mockResolvedValueOnce({
                    status: 200,
                    headers: {},
                    data: 'ok',
                });

            await requestWithValidatedRedirects(
                'https://example.com/submit',
                { data: { value: 1 }, method: 'POST' },
                { resolveHostname: publicResolver }
            );

            expect(axiosMock.mock.calls[1][0]).toMatchObject({
                data: undefined,
                method: 'GET',
                url: 'https://example.com/result',
            });
        }
    );
});
