import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { pipeline } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { URL } from 'node:url';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';
import { SocksClient } from 'socks';
import { readProxyMode, readResolvedProxy } from './proxy-config';
import {
    createProxyAgentFactory,
    proxyAppliesToUrl,
} from '../util/proxy-agent';

/**
 * A local HTTP proxy that the media players point at so their traffic reaches
 * the manual upstream proxy (issue #153, point 3 and point 4). The external
 * players (mpv, VLC) and the embedded libmpv take a single `http-proxy`
 * setting, so they cannot speak SOCKS, cannot authenticate SOCKS5 and would
 * expose a proxy password on their command line. This bridge removes all
 * three limits: it listens without credentials on loopback, and chains each
 * tunnel to the configured upstream — SOCKS or HTTP(S), with the password held
 * in this process and never passed to a player.
 *
 * It binds to `127.0.0.1` only, so nothing off the machine can reach it, and
 * it carries no authentication of its own for the same reason the renderer's
 * blocked-proxy rule trusts loopback: any local process already runs as the
 * user. The upstream, its credentials and the bypass list are read fresh from
 * `proxy-config` on every connection, so a proxy change applies at once and a
 * stale password is never reused.
 */

const logger = createLogger('ProxyBridge');

/**
 * Where traffic is sent when it must not leave directly: the discard port on
 * loopback, so every remote request fails.
 */
export const BLOCKED_PROXY_URL = 'http://127.0.0.1:9';

/** Loopback host for the listener; players connect here with no credentials. */
const BRIDGE_HOST = '127.0.0.1';

/** How long the chain to the upstream may take before the tunnel is abandoned. */
const UPSTREAM_CONNECT_TIMEOUT_MS = 20000;

let server: Server | null = null;
let listeningPort: number | null = null;

/**
 * Teardown callbacks for every live tunnel and forwarded request. Closing the
 * listener with `server.close()` stops new connections but leaves established
 * ones running, so each connection registers a callback here and the bridge
 * destroys them all when it stops.
 */
const activeConnections = new Set<() => void>();

/** Wrap a bare IPv6 address in brackets for use in a URL or `host:port` authority. */
function hostForUrl(host: string): string {
    return host.includes(':') ? `[${host}]` : host;
}

/** Whether the manual proxy is active and a player should use the bridge. */
function manualProxyActive(): boolean {
    return readProxyMode() === 'manual' && readResolvedProxy() !== null;
}

/**
 * The proxy a player must use, or `null` when it may connect on its own. While
 * `proxy.json` cannot be read, or if the bridge could not start, this is a dead
 * address: the user may rely on the proxy, so a player must not go direct.
 */
export function getPlayerProxyUrl(): string | null {
    if (readProxyMode() === 'blocked') return BLOCKED_PROXY_URL;
    if (!manualProxyActive()) return null;
    return listeningPort === null
        ? BLOCKED_PROXY_URL
        : `http://${BRIDGE_HOST}:${listeningPort}`;
}

/** The port the bridge listens on, for tests and diagnostics. */
export function getProxyBridgePort(): number | null {
    return listeningPort;
}

/** `true` when a bypass entry covers the target, so it is reached directly. */
function targetIsBypassed(
    proxy: ResolvedProxy,
    host: string,
    port: number
): boolean {
    // `proxyAppliesToUrl` returns false when a bypass entry matches. The scheme
    // is irrelevant to host/port matching; `https` keeps the default port 443
    // out of the way of an explicit port.
    try {
        return !proxyAppliesToUrl(
            proxy,
            new URL(`https://${hostForUrl(host)}:${port}`)
        );
    } catch {
        return false;
    }
}

/** Parse `host:port` from a CONNECT target, defaulting the port to 443. */
function parseConnectTarget(target: string): { host: string; port: number } {
    const lastColon = target.lastIndexOf(':');
    if (lastColon === -1) return { host: target, port: 443 };
    const host = target.slice(0, lastColon).replace(/^\[|\]$/g, '');
    const port = Number(target.slice(lastColon + 1));
    return { host, port: Number.isFinite(port) ? port : 443 };
}

/** Open a raw TCP tunnel to `host:port` through a SOCKS upstream. */
async function tunnelViaSocks(
    proxy: ResolvedProxy,
    host: string,
    port: number
): Promise<Socket> {
    const url = new URL(proxy.url);
    const info = await SocksClient.createConnection({
        proxy: {
            host: url.hostname.replace(/^\[|\]$/g, ''),
            port: Number(url.port) || 1080,
            type: 5,
            ...(proxy.username ? { userId: proxy.username } : {}),
            ...(proxy.password ? { password: proxy.password } : {}),
        },
        command: 'connect',
        destination: { host, port },
        timeout: UPSTREAM_CONNECT_TIMEOUT_MS,
    });
    return info.socket as Socket;
}

/** Open a raw TCP tunnel to `host:port` through an HTTP(S) upstream via CONNECT. */
function tunnelViaHttp(
    proxy: ResolvedProxy,
    host: string,
    port: number
): Promise<Socket> {
    const url = new URL(proxy.url);
    const proxyHost = url.hostname.replace(/^\[|\]$/g, '');
    const proxyPort =
        Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    const target = `${hostForUrl(host)}:${port}`;
    const headers = [`CONNECT ${target} HTTP/1.1`, `Host: ${target}`];
    if (proxy.username) {
        const credentials = Buffer.from(
            `${proxy.username}:${proxy.password ?? ''}`
        ).toString('base64');
        headers.push(`Proxy-Authorization: Basic ${credentials}`);
    }
    const connectRequest = `${headers.join('\r\n')}\r\n\r\n`;

    const isTls = url.protocol === 'https:';
    return new Promise<Socket>((resolve, reject) => {
        const upstream: Socket = isTls
            ? tlsConnect({
                  host: proxyHost,
                  port: proxyPort,
                  // SNI carries names only, never an IP address.
                  ...(isIP(proxyHost) ? {} : { servername: proxyHost }),
              })
            : netConnect({ host: proxyHost, port: proxyPort });

        const timer = setTimeout(() => {
            upstream.destroy();
            reject(new Error('Upstream proxy CONNECT timed out'));
        }, UPSTREAM_CONNECT_TIMEOUT_MS);
        timer.unref?.();

        const fail = (error: Error) => {
            clearTimeout(timer);
            upstream.destroy();
            reject(error);
        };

        upstream.once('error', fail);
        // net.Socket signals readiness with `connect`; a TLS socket with
        // `secureConnect`. Only then may the CONNECT request be written.
        upstream.once(isTls ? 'secureConnect' : 'connect', () =>
            upstream.write(connectRequest)
        );

        let banner = '';
        const onData = (chunk: Buffer) => {
            banner += chunk.toString('latin1');
            const headerEnd = banner.indexOf('\r\n\r\n');
            if (headerEnd === -1) return;
            upstream.removeListener('data', onData);
            upstream.removeListener('error', fail);
            clearTimeout(timer);
            const statusLine = banner.slice(0, banner.indexOf('\r\n'));
            const status = Number(statusLine.split(' ')[1]);
            if (status !== 200) {
                upstream.destroy();
                reject(
                    new Error(`Upstream proxy refused CONNECT: ${statusLine}`)
                );
                return;
            }
            // CONNECT replies carry no body, so no buffered payload is lost.
            resolve(upstream as unknown as Socket);
        };
        upstream.on('data', onData);
    });
}

/** Open a raw TCP tunnel to `host:port` through the upstream, or directly if bypassed. */
async function openTunnel(
    proxy: ResolvedProxy,
    host: string,
    port: number
): Promise<Socket> {
    if (targetIsBypassed(proxy, host, port)) {
        return netConnect({ host, port });
    }
    return new URL(proxy.url).protocol.startsWith('socks')
        ? tunnelViaSocks(proxy, host, port)
        : tunnelViaHttp(proxy, host, port);
}

/**
 * Start the bridge if a manual proxy is active and it is not already running.
 * Never rejects: without a bridge the players are blocked, the app still starts.
 */
export async function ensureProxyBridge(): Promise<void> {
    if (!manualProxyActive()) {
        stopProxyBridge();
        return;
    }
    if (server) return;

    const bridge = createServer((clientRequest, clientResponse) => {
        // A plain-HTTP (absolute-form) request: forward it through the upstream.
        // The request layer's own agent factory handles SOCKS, HTTP(S) and the
        // credentials, so plain HTTP reuses it rather than re-implementing it.
        const proxy = readResolvedProxy();
        if (!proxy || !clientRequest.url) {
            clientResponse.writeHead(502).end();
            return;
        }
        let targetUrl: URL;
        try {
            targetUrl = new URL(clientRequest.url);
        } catch {
            clientResponse.writeHead(400).end();
            return;
        }
        // `httpRequest` throws synchronously on a non-HTTP scheme (an absolute
        // `https:` URL yields `ERR_INVALID_PROTOCOL`), which the later `error`
        // listener cannot catch. Players reach https streams through CONNECT, so
        // refuse anything but plain HTTP here instead of letting it throw.
        if (targetUrl.protocol !== 'http:') {
            clientResponse.writeHead(400).end();
            return;
        }
        const direct = targetIsBypassed(
            proxy,
            targetUrl.hostname.replace(/^\[|\]$/g, ''),
            Number(targetUrl.port) || 80
        );
        const agent = direct
            ? undefined
            : createProxyAgentFactory(proxy).createHttpAgent?.();
        const upstream = httpRequest(
            clientRequest.url,
            {
                method: clientRequest.method,
                headers: clientRequest.headers,
                ...(agent ? { agent } : {}),
            },
            (upstreamResponse) => {
                clientResponse.writeHead(
                    upstreamResponse.statusCode ?? 502,
                    upstreamResponse.headers
                );
                // Unlike `pipe`, this also drops the player when the provider
                // breaks off, so the player reconnects instead of hanging.
                pipeline(upstreamResponse, clientResponse, () => undefined);
            }
        );
        // Destroy the outbound request when the player disconnects or the bridge
        // stops, so an abandoned stream does not keep the upstream connection and
        // the provider's connection slot occupied.
        const drop = () => {
            activeConnections.delete(drop);
            if (!upstream.destroyed) upstream.destroy();
        };
        activeConnections.add(drop);
        upstream.on('error', () => {
            if (!clientResponse.headersSent) clientResponse.writeHead(502);
            clientResponse.end();
        });
        upstream.on('close', drop);
        clientResponse.on('close', drop);
        clientRequest.pipe(upstream);
    });

    // A CONNECT (the players' route for https streams): open a raw tunnel to the
    // target through the upstream and splice the two sockets together.
    bridge.on('connect', (req, clientSocket, head) => {
        const proxy = readResolvedProxy();
        if (!proxy || !req.url) {
            clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
            return;
        }
        const { host, port } = parseConnectTarget(req.url);
        // Listen before the upstream answers: a player that resets while the
        // tunnel is still opening would otherwise raise an unhandled `error`,
        // and a stopped bridge would still open a tunnel to the old proxy.
        let upstream: Socket | undefined;
        let dropped = false;
        const drop = () => {
            dropped = true;
            activeConnections.delete(drop);
            upstream?.destroy();
            clientSocket.destroy();
        };
        activeConnections.add(drop);
        clientSocket.on('error', drop);
        clientSocket.on('close', drop);
        openTunnel(proxy, host, port).then(
            (opened) => {
                upstream = opened;
                opened.on('error', drop);
                opened.on('close', drop);
                if (dropped) {
                    opened.destroy();
                    return;
                }
                clientSocket.write(
                    'HTTP/1.1 200 Connection Established\r\n\r\n'
                );
                if (head.length) opened.write(head);
                opened.pipe(clientSocket);
                clientSocket.pipe(opened);
            },
            () => {
                if (!dropped) {
                    clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
                }
            }
        );
    });

    // Claim the slot before listening, so a second call does not open another.
    server = bridge;
    await new Promise<void>((resolve) => {
        bridge.once('error', (error) => {
            logger.error('Could not start the player proxy bridge', error);
            if (server === bridge) server = null;
            resolve();
        });
        // Stopped while it was still opening: nothing will use it.
        bridge.once('close', resolve);
        bridge.listen(0, BRIDGE_HOST, () => {
            const address = bridge.address();
            if (server === bridge && address && typeof address === 'object') {
                listeningPort = address.port;
            }
            resolve();
        });
    });
}

/** Stop the bridge and forget its port. In-flight tunnels are destroyed. */
export function stopProxyBridge(): void {
    if (!server) return;
    server.close();
    // `server.close()` only refuses new connections; destroy the established
    // tunnels and forwarded requests so none keeps using the old proxy.
    for (const drop of [...activeConnections]) drop();
    activeConnections.clear();
    server = null;
    listeningPort = null;
}
