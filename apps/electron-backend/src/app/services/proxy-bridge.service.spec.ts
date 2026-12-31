import { once } from 'node:events';
import {
    createServer as createHttpServer,
    type Server as HttpServer,
} from 'node:http';
import {
    createConnection,
    createServer as createTcpServer,
    type Server as TcpServer,
    type Socket,
} from 'node:net';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';

jest.mock('./proxy-config', () => ({
    readProxyMode: jest.fn(),
    readResolvedProxy: jest.fn(),
}));

import { readProxyMode, readResolvedProxy } from './proxy-config';
import {
    BLOCKED_PROXY_URL,
    ensureProxyBridge,
    getPlayerProxyUrl,
    getProxyBridgePort,
    stopProxyBridge,
} from './proxy-bridge.service';

const mockMode = readProxyMode as jest.Mock;
const mockResolved = readResolvedProxy as jest.Mock;

function useProxy(resolved: ResolvedProxy): void {
    mockMode.mockReturnValue('manual');
    mockResolved.mockReturnValue(resolved);
}

/** A TCP server that echoes whatever a client sends, as the tunnel's target. */
function startEchoTarget(): Promise<{ port: number; close: () => void }> {
    const server = createTcpServer((socket) => socket.pipe(socket));
    return listen(server).then((port) => ({
        port,
        close: () => server.close(),
    }));
}

/**
 * A minimal HTTP proxy that only answers CONNECT. It records the
 * `Proxy-Authorization` header it was sent, then tunnels to the real target so
 * the bridge's chain can be proven end to end.
 */
function startHttpConnectProxy(): Promise<{
    port: number;
    authHeader: () => string | undefined;
    connectCount: () => number;
    close: () => void;
}> {
    let auth: string | undefined;
    let connects = 0;
    const server: HttpServer = createHttpServer();
    server.on('connect', (req, clientSocket, head) => {
        connects += 1;
        auth = req.headers['proxy-authorization'] as string | undefined;
        const [host, port] = (req.url ?? '').split(':');
        const upstream = createConnection(Number(port), host, () => {
            clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head);
            upstream.pipe(clientSocket);
            clientSocket.pipe(upstream);
        });
        const drop = () => {
            upstream.destroy();
            clientSocket.destroy();
        };
        upstream.on('error', drop);
        clientSocket.on('error', drop);
    });
    return listen(server).then((port) => ({
        port,
        authHeader: () => auth,
        connectCount: () => connects,
        close: () => server.close(),
    }));
}

/**
 * A minimal SOCKS5 server supporting the username/password method and the
 * CONNECT command, enough to prove the bridge chains SOCKS with authentication
 * (issue #153, point 3). It records the credentials it was given.
 */
function startSocks5Proxy(): Promise<{
    port: number;
    credentials: () => { user: string; pass: string } | undefined;
    close: () => void;
}> {
    let creds: { user: string; pass: string } | undefined;
    const server = createTcpServer((socket) => {
        // SOCKS5 messages can split or coalesce across `data` events, so parse
        // from an accumulated buffer and consume only complete messages.
        let stage: 'greeting' | 'auth' | 'request' | 'done' = 'greeting';
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk: Buffer) => {
            buf = Buffer.concat([buf, chunk]);
            for (;;) {
                if (stage === 'done') return;
                if (stage === 'greeting') {
                    // [ver, nmethods, methods...] — demand username/password.
                    if (buf.length < 2 || buf.length < 2 + buf[1]) return;
                    buf = buf.subarray(2 + buf[1]);
                    socket.write(Buffer.from([0x05, 0x02]));
                    stage = 'auth';
                    continue;
                }
                if (stage === 'auth') {
                    // [0x01, ulen, user, plen, pass]
                    if (buf.length < 2) return;
                    const ulen = buf[1];
                    if (buf.length < 3 + ulen) return;
                    const plen = buf[2 + ulen];
                    if (buf.length < 3 + ulen + plen) return;
                    creds = {
                        user: buf.subarray(2, 2 + ulen).toString(),
                        pass: buf
                            .subarray(3 + ulen, 3 + ulen + plen)
                            .toString(),
                    };
                    buf = buf.subarray(3 + ulen + plen);
                    socket.write(Buffer.from([0x01, 0x00])); // auth success
                    stage = 'request';
                    continue;
                }
                // request: [ver, cmd, rsv, atyp, addr, port]
                if (buf.length < 4) return;
                const atyp = buf[3];
                let host: string;
                let portOffset: number;
                if (atyp === 0x01) {
                    if (buf.length < 10) return;
                    host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
                    portOffset = 8;
                } else if (atyp === 0x03) {
                    const len = buf[4];
                    if (buf.length < 7 + len) return;
                    host = buf.subarray(5, 5 + len).toString();
                    portOffset = 5 + len;
                } else {
                    socket.destroy();
                    return;
                }
                const port = buf.readUInt16BE(portOffset);
                stage = 'done';
                const upstream = createConnection(port, host, () => {
                    // Reply: success, bound 0.0.0.0:0 (ignored by the client).
                    socket.write(
                        Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                    );
                    upstream.pipe(socket);
                    socket.pipe(upstream);
                });
                upstream.on('error', () => socket.destroy());
                return;
            }
        });
    });
    return listen(server).then((port) => ({
        port,
        credentials: () => creds,
        close: () => server.close(),
    }));
}

function listen(server: HttpServer | TcpServer): Promise<number> {
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            resolve(address && typeof address === 'object' ? address.port : 0);
        });
    });
}

/**
 * Send a CONNECT to the bridge for `target`, consume the status banner and
 * return the raw tunnel socket plus the banner's status line.
 */
async function connectThroughBridge(
    target: string
): Promise<{ socket: Socket; status: string }> {
    const port = getProxyBridgePort();
    if (port === null) throw new Error('bridge not listening');
    const socket = createConnection(port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    let banner = '';
    for (;;) {
        const [chunk] = (await once(socket, 'data')) as [Buffer];
        banner += chunk.toString('latin1');
        if (banner.includes('\r\n\r\n')) break;
    }
    return { socket, status: banner.slice(0, banner.indexOf('\r\n')) };
}

/** Round-trip a payload through an established tunnel socket. */
async function echo(socket: Socket, payload: string): Promise<string> {
    socket.write(payload);
    const [chunk] = (await once(socket, 'data')) as [Buffer];
    return chunk.toString();
}

describe('proxy bridge', () => {
    afterEach(() => {
        stopProxyBridge();
        jest.clearAllMocks();
    });

    it('does not run and offers no URL when the mode is not manual', async () => {
        mockMode.mockReturnValue('off');
        mockResolved.mockReturnValue(null);
        await ensureProxyBridge();
        expect(getProxyBridgePort()).toBeNull();
        expect(getPlayerProxyUrl()).toBeNull();
    });

    it('tunnels a CONNECT through an HTTP upstream and forwards credentials', async () => {
        const target = await startEchoTarget();
        const upstream = await startHttpConnectProxy();
        useProxy({
            url: `http://127.0.0.1:${upstream.port}`,
            username: 'alice',
            password: 's3cret',
            bypass: [],
        });
        await ensureProxyBridge();
        expect(getPlayerProxyUrl()).toBe(
            `http://127.0.0.1:${getProxyBridgePort()}`
        );

        const { socket, status } = await connectThroughBridge(
            `127.0.0.1:${target.port}`
        );
        expect(status).toContain('200');
        expect(await echo(socket, 'ping')).toBe('ping');
        expect(upstream.connectCount()).toBe(1);
        expect(upstream.authHeader()).toBe(
            `Basic ${Buffer.from('alice:s3cret').toString('base64')}`
        );

        socket.destroy();
        target.close();
        upstream.close();
    });

    it('tunnels a CONNECT through a SOCKS5 upstream with username/password', async () => {
        const target = await startEchoTarget();
        const upstream = await startSocks5Proxy();
        useProxy({
            url: `socks5h://127.0.0.1:${upstream.port}`,
            username: 'bob',
            password: 'hunter2',
            bypass: [],
        });
        await ensureProxyBridge();

        const { socket, status } = await connectThroughBridge(
            `127.0.0.1:${target.port}`
        );
        expect(status).toContain('200');
        expect(await echo(socket, 'hello')).toBe('hello');
        expect(upstream.credentials()).toEqual({
            user: 'bob',
            pass: 'hunter2',
        });

        socket.destroy();
        target.close();
        upstream.close();
    });

    it('connects directly, skipping the upstream, for a bypassed host', async () => {
        const target = await startEchoTarget();
        const upstream = await startHttpConnectProxy();
        useProxy({
            url: `http://127.0.0.1:${upstream.port}`,
            bypass: ['127.0.0.1'],
        });
        await ensureProxyBridge();

        const { socket, status } = await connectThroughBridge(
            `127.0.0.1:${target.port}`
        );
        expect(status).toContain('200');
        expect(await echo(socket, 'direct')).toBe('direct');
        expect(upstream.connectCount()).toBe(0);

        socket.destroy();
        target.close();
        upstream.close();
    });

    it('refuses a non-HTTP absolute request instead of throwing in the main process', async () => {
        const upstream = await startHttpConnectProxy();
        useProxy({ url: `http://127.0.0.1:${upstream.port}`, bypass: [] });
        await ensureProxyBridge();
        const port = getProxyBridgePort();
        if (port === null) throw new Error('bridge not listening');

        // An absolute `https:` target would make `http.request` throw
        // synchronously; the bridge must answer 400 and stay up.
        const socket = createConnection(port, '127.0.0.1');
        await once(socket, 'connect');
        socket.write(
            'GET https://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n'
        );
        let banner = '';
        for (;;) {
            const [chunk] = (await once(socket, 'data')) as [Buffer];
            banner += chunk.toString('latin1');
            if (banner.includes('\r\n')) break;
        }
        expect(banner).toContain('400');
        expect(getProxyBridgePort()).toBe(port);

        socket.destroy();
        upstream.close();
    });

    it('gives players a dead proxy while proxy.json cannot be read', async () => {
        mockMode.mockReturnValue('blocked');
        mockResolved.mockReturnValue(null);
        await ensureProxyBridge();
        expect(getProxyBridgePort()).toBeNull();
        expect(getPlayerProxyUrl()).toBe(BLOCKED_PROXY_URL);
    });

    it('gives players a dead proxy when the bridge is not listening', () => {
        useProxy({ url: 'http://127.0.0.1:3128', bypass: [] });
        expect(getPlayerProxyUrl()).toBe(BLOCKED_PROXY_URL);
    });

    it('opens one listener for calls that overlap', async () => {
        useProxy({ url: 'http://127.0.0.1:3128', bypass: [] });
        const first = ensureProxyBridge();
        await ensureProxyBridge();
        await first;
        const port = getProxyBridgePort();
        await ensureProxyBridge();
        expect(getProxyBridgePort()).toBe(port);
    });

    /** An upstream that accepts CONNECT but answers only when told to. */
    async function startSlowProxy() {
        const sockets: Socket[] = [];
        const server = createHttpServer();
        const connected = once(server, 'connect');
        server.on('connect', (_req, socket: Socket) => {
            socket.on('error', () => undefined);
            sockets.push(socket);
        });
        const port = await listen(server);
        useProxy({ url: `http://127.0.0.1:${port}`, bypass: [] });
        await ensureProxyBridge();
        const client = createConnection(
            getProxyBridgePort() as number,
            '127.0.0.1'
        );
        client.on('error', () => undefined);
        client.write('CONNECT stream.example:443 HTTP/1.1\r\n\r\n');
        await connected;
        return { client, sockets, close: () => server.close() };
    }

    it('survives a player that resets while the tunnel is opening', async () => {
        const { client, sockets, close } = await startSlowProxy();
        client.resetAndDestroy();
        await new Promise((resolve) => setTimeout(resolve, 50));

        const closed = once(sockets[0], 'end');
        sockets[0].resume();
        sockets[0].write('HTTP/1.1 200 OK\r\n\r\n');
        await closed;
        close();
    });

    it('does not finish opening a tunnel after the proxy is turned off', async () => {
        const { client, sockets, close } = await startSlowProxy();
        const clientClosed = once(client, 'close');
        stopProxyBridge();
        await clientClosed;

        const closed = once(sockets[0], 'end');
        sockets[0].resume();
        sockets[0].write('HTTP/1.1 200 OK\r\n\r\n');
        await closed;
        close();
    });

    it('drops the player when the provider breaks off mid-stream', async () => {
        const server = createHttpServer((_req, res) => {
            res.writeHead(200, { 'content-type': 'video/mp2t' });
            res.write('data', () => res.destroy());
        });
        const port = await listen(server);
        useProxy({ url: 'http://127.0.0.1:9', bypass: ['127.0.0.1'] });
        await ensureProxyBridge();
        const client = createConnection(
            getProxyBridgePort() as number,
            '127.0.0.1'
        );
        client.on('error', () => undefined);
        client.resume();
        client.write(
            `GET http://127.0.0.1:${port}/live.ts HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`
        );
        await once(client, 'close');
        server.close();
    });
});
