import { AddressInfo } from 'node:net';
import * as http from 'node:http';
import * as net from 'node:net';
import { requestWithValidatedRedirects } from './validated-axios';
import { setProxyModeProvider } from './validated-proxy';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';

function port(server: http.Server | net.Server): number {
    return (server.address() as AddressInfo).port;
}

function listen<T extends http.Server | net.Server>(server: T): Promise<T> {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve(server))
    );
}

function close(server: http.Server | net.Server): Promise<void> {
    return new Promise((resolve) => server.close(() => resolve()));
}

/** A minimal SOCKS5 server that answers no-auth and tunnels CONNECT. */
function createSocks5Server(onConnect: () => void): net.Server {
    return net.createServer((socket) => {
        socket.once('data', () => {
            socket.write(Buffer.from([0x05, 0x00])); // no authentication
            socket.once('data', (request) => {
                const atyp = request[3];
                let host: string;
                let offset: number;
                if (atyp === 0x01) {
                    host = `${request[4]}.${request[5]}.${request[6]}.${request[7]}`;
                    offset = 8;
                } else {
                    const length = request[4];
                    host = request.slice(5, 5 + length).toString();
                    offset = 5 + length;
                }
                const targetPort = request.readUInt16BE(offset);
                onConnect();
                const upstream = net.connect(targetPort, host, () => {
                    socket.write(
                        Buffer.from([0x05, 0, 0, 0x01, 0, 0, 0, 0, 0, 0])
                    );
                    socket.pipe(upstream);
                    upstream.pipe(socket);
                });
                upstream.on('error', () => socket.destroy());
            });
        });
    });
}

function proxy(url: string, bypass: string[] = []): ResolvedProxy {
    return { url, bypass };
}

describe('requestWithValidatedRedirects through a manual proxy', () => {
    const PRIVATE = { allowPrivateNetworks: true };
    const servers: Array<http.Server | net.Server> = [];

    afterEach(async () => {
        await Promise.all(servers.map(close));
        servers.length = 0;
    });

    it('tunnels an HTTP target through a SOCKS5 proxy', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        let socksHits = 0;
        const socks = await listen(createSocks5Server(() => (socksHits += 1)));
        servers.push(target, socks);

        const response = await requestWithValidatedRedirects<string>(
            `http://127.0.0.1:${port(target)}/`,
            {
                method: 'GET',
                manualProxy: proxy(`socks5h://127.0.0.1:${port(socks)}`),
            },
            PRIVATE
        );

        expect(response.data).toBe('ok');
        expect(socksHits).toBe(1);
    });

    it('forwards an HTTP target through an HTTP proxy', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        let proxyHits = 0;
        const httpProxy = await listen(
            http.createServer((req, res) => {
                proxyHits += 1;
                const url = new URL(req.url as string);
                const upstream = http.request(
                    {
                        host: url.hostname,
                        port: url.port,
                        path: url.pathname,
                        method: req.method,
                    },
                    (upstreamResponse) => {
                        res.writeHead(upstreamResponse.statusCode ?? 502);
                        upstreamResponse.pipe(res);
                    }
                );
                upstream.on('error', () => res.destroy());
                req.pipe(upstream);
            })
        );
        servers.push(target, httpProxy);

        const response = await requestWithValidatedRedirects<string>(
            `http://127.0.0.1:${port(target)}/`,
            {
                method: 'GET',
                manualProxy: proxy(`http://127.0.0.1:${port(httpProxy)}`),
            },
            PRIVATE
        );

        expect(response.data).toBe('ok');
        expect(proxyHits).toBe(1);
    });

    it('tunnels an HTTPS target through an HTTP CONNECT proxy', async () => {
        // The "HTTPS" target is a plain TCP listener that resets the socket as
        // soon as it receives the TLS ClientHello, so the handshake always
        // fails. That the request reached a TLS handshake at all proves it was
        // tunneled through the CONNECT proxy: the proxy saw exactly one CONNECT
        // for the target's host:port. Using a non-TLS listener keeps a private
        // key out of the test fixtures entirely.
        const target = await listen(
            net.createServer((socket) => {
                socket.on('data', () => socket.destroy());
                socket.on('error', () => socket.destroy());
            })
        );
        let connectTarget = '';
        const connectProxy = http.createServer((_req, res) => {
            res.writeHead(405);
            res.end();
        });
        connectProxy.on('connect', (req, clientSocket, head) => {
            connectTarget = req.url as string;
            const [host, targetPort] = (req.url as string).split(':');
            const upstream = net.connect(Number(targetPort), host, () => {
                clientSocket.write(
                    'HTTP/1.1 200 Connection Established\r\n\r\n'
                );
                if (head.length) upstream.write(head);
                upstream.pipe(clientSocket);
                clientSocket.pipe(upstream);
            });
            upstream.on('error', () => clientSocket.destroy());
        });
        await listen(connectProxy);
        servers.push(target, connectProxy);

        await expect(
            requestWithValidatedRedirects<string>(
                `https://127.0.0.1:${port(target)}/`,
                {
                    method: 'GET',
                    manualProxy: proxy(
                        `http://127.0.0.1:${port(connectProxy)}`
                    ),
                },
                PRIVATE
            )
        ).rejects.toThrow();

        expect(connectTarget).toBe(`127.0.0.1:${port(target)}`);
    });

    it('connects directly for a bypassed host', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        let proxyHits = 0;
        const httpProxy = await listen(
            http.createServer((_req, res) => {
                proxyHits += 1;
                res.end('from-proxy');
            })
        );
        servers.push(target, httpProxy);

        const response = await requestWithValidatedRedirects<string>(
            `http://127.0.0.1:${port(target)}/`,
            {
                method: 'GET',
                manualProxy: proxy(`http://127.0.0.1:${port(httpProxy)}`, [
                    '127.0.0.1',
                ]),
            },
            PRIVATE
        );

        expect(response.data).toBe('ok');
        expect(proxyHits).toBe(0);
    });

    it('connects a bypassed host directly even when an environment proxy is set', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        servers.push(target);

        // A manual proxy is configured but this host is bypassed. Dead
        // addresses for both the manual proxy and HTTP_PROXY prove the request
        // went direct: a leak to either would be refused (issue #153, point 6).
        const dead = await listen(http.createServer());
        const deadUrl = `http://127.0.0.1:${port(dead)}`;
        await close(dead);

        const envKeys = [
            'HTTP_PROXY',
            'http_proxy',
            'NO_PROXY',
            'no_proxy',
        ] as const;
        const saved = new Map(envKeys.map((key) => [key, process.env[key]]));
        process.env.HTTP_PROXY = deadUrl;
        process.env.http_proxy = deadUrl;
        delete process.env.NO_PROXY;
        delete process.env.no_proxy;

        try {
            const response = await requestWithValidatedRedirects<string>(
                `http://127.0.0.1:${port(target)}/`,
                {
                    method: 'GET',
                    manualProxy: proxy(deadUrl, ['127.0.0.1']),
                },
                PRIVATE
            );
            expect(response.data).toBe('ok');
        } finally {
            for (const [key, value] of saved) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    });

    it('ignores an environment proxy in off mode on the unpinned path', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        servers.push(target);

        // A proxy address nothing listens on: if axios used the environment
        // proxy the request would be refused, so a success proves off mode
        // ignored it. A pinned request already sets `proxy: false`; PRIVATE
        // (allowPrivateNetworks, no pinning) exercises the unpinned path that
        // off mode now has to force direct (issue #153, point 6).
        const dead = await listen(http.createServer());
        const deadUrl = `http://127.0.0.1:${port(dead)}`;
        await close(dead);

        const envKeys = [
            'HTTP_PROXY',
            'http_proxy',
            'NO_PROXY',
            'no_proxy',
        ] as const;
        const saved = new Map(envKeys.map((key) => [key, process.env[key]]));
        process.env.HTTP_PROXY = deadUrl;
        process.env.http_proxy = deadUrl;
        delete process.env.NO_PROXY;
        delete process.env.no_proxy;
        setProxyModeProvider(() => 'off');

        try {
            const response = await requestWithValidatedRedirects<string>(
                `http://127.0.0.1:${port(target)}/`,
                { method: 'GET' },
                PRIVATE
            );
            expect(response.data).toBe('ok');
        } finally {
            setProxyModeProvider(undefined);
            for (const [key, value] of saved) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    });

    it('does not take the native global env-proxy agent on a forced-direct unpinned hop', async () => {
        const target = await listen(
            http.createServer((_req, res) => res.end('ok'))
        );
        servers.push(target);

        // Node's `--use-env-proxy` swaps `http.globalAgent` for an agent that
        // tunnels every connection through the environment proxy. Simulate that
        // by poisoning the global agent so any hop that falls through to it
        // dials a dead port instead of the target. `proxy: false` disables only
        // axios' own env handling, not this native global agent, so a
        // forced-direct unpinned hop must carry its own explicit agent to stay
        // direct (issue #153, point 6 — P2-A). PRIVATE exercises the unpinned
        // path (no pinned lookup, no http factory agent) and off mode forces
        // direct, so without the fix the hop takes the poisoned global agent.
        const dead = await listen(http.createServer());
        const deadPort = port(dead);
        await close(dead);

        // `http.globalAgent` is a getter-only property, so poison the agent it
        // returns in place (swap its `createConnection`) rather than replacing
        // the property, and restore it afterwards.
        const globalAgent = http.globalAgent as unknown as {
            createConnection: unknown;
        };
        const originalCreateConnection = globalAgent.createConnection;
        globalAgent.createConnection = () => net.connect(deadPort, '127.0.0.1');
        setProxyModeProvider(() => 'off');

        try {
            const response = await requestWithValidatedRedirects<string>(
                `http://127.0.0.1:${port(target)}/`,
                { method: 'GET' },
                PRIVATE
            );
            expect(response.data).toBe('ok');
        } finally {
            setProxyModeProvider(undefined);
            globalAgent.createConnection = originalCreateConnection;
        }
    });

    it('fails instead of connecting directly while the saved proxy is unreadable', async () => {
        let hits = 0;
        const target = await listen(
            http.createServer((_req, res) => {
                hits += 1;
                res.end('ok');
            })
        );
        servers.push(target);
        const url = `http://127.0.0.1:${port(target)}/`;
        setProxyModeProvider(() => 'blocked');

        try {
            await expect(
                requestWithValidatedRedirects(url, { method: 'GET' }, PRIVATE)
            ).rejects.toThrow('Saved proxy settings could not be read');
            expect(hits).toBe(0);

            // The settings test names its own selection, so it still works.
            const response = await requestWithValidatedRedirects<string>(
                url,
                { method: 'GET', overrideProxy: 'off' },
                PRIVATE
            );
            expect(response.data).toBe('ok');
        } finally {
            setProxyModeProvider(undefined);
        }
    });
});
