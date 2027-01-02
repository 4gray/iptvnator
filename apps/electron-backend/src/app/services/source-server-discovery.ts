import { Resolver } from 'node:dns/promises';
import { get } from 'node:http';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import {
    HOSTED_SERVER_PORT,
    assertSourceInstance,
    type DiscoveredSourceServer,
} from '@iptvnator/shared/interfaces';
import { isPrivateLanAddress } from './hosted-mode-config';

/** Port the Docker guide publishes; the desktop-hosted server has its own. */
const DOCKER_PORT = 4333;
const PORTS = [DOCKER_PORT, HOSTED_SERVER_PORT];
const PARALLEL = 96;
const PROBE_TIMEOUT_MS = 800;
const MAX_BODY_BYTES = 16 * 1024;
/** Tunnels and local container networks are not the home network. */
const VIRTUAL_INTERFACE =
    /^(utun|tun|tap|wg|ppp|tailscale|docker|br-|veth|virbr|vmnet|vboxnet)/i;

type Interfaces = Partial<Record<string, NetworkInterfaceInfo[]>>;

/**
 * Addresses to ask, this computer first. Only private IPv4 networks are
 * searched and never more than the 256 addresses around this computer, so a
 * wide mask cannot turn one click into a scan of thousands of hosts.
 */
export function discoveryOrigins(interfaces: Interfaces): string[] {
    const own = new Set<string>();
    const hosts = new Set<string>();
    for (const [name, entries] of Object.entries(interfaces)) {
        for (const { address, cidr, internal } of entries ?? []) {
            if (internal || !isPrivateLanAddress(address)) continue;
            own.add(address);
            const prefix = Math.max(24, Number(cidr?.split('/')[1]));
            if (VIRTUAL_INTERFACE.test(name) || !(prefix <= 30)) continue;
            const cut = address.lastIndexOf('.') + 1;
            const size = 2 ** (32 - prefix);
            const last = Number(address.slice(cut));
            const first = last - (last % size);
            for (let host = first + 1; host < first + size - 1; host++)
                hosts.add(address.slice(0, cut) + host);
        }
    }
    return [
        // This computer's own desktop server has its own button in Settings.
        `http://localhost:${DOCKER_PORT}`,
        ...PORTS.flatMap((port) =>
            [...hosts]
                .filter((host) => !own.has(host))
                .map((host) => `http://${host}:${port}`)
        ),
    ];
}

/** Reads the public identity only: no credentials, redirects or proxy. */
export function probeSourceServer(
    origin: string,
    timeout = PROBE_TIMEOUT_MS
): Promise<DiscoveredSourceServer | null> {
    return new Promise((resolve) => {
        const request = get(`${origin}/api/v1/instance`, { agent: false });
        const finish = (found: DiscoveredSourceServer | null) => {
            clearTimeout(timer);
            request.destroy();
            resolve(found);
        };
        // One deadline for the whole answer, not just for a silent socket.
        const timer = setTimeout(() => finish(null), timeout);
        request.on('error', () => finish(null));
        request.on('response', (response) => {
            if (response.statusCode !== 200) return finish(null);
            let body = '';
            response.setEncoding('utf8');
            response.on('error', () => finish(null));
            response.on('data', (chunk: string) => {
                body += chunk;
                if (body.length > MAX_BODY_BYTES) finish(null);
            });
            response.on('end', () => finish(readServer(origin, body)));
        });
    });
}

function readServer(
    origin: string,
    body: string
): DiscoveredSourceServer | null {
    try {
        const info: unknown = JSON.parse(body);
        assertSourceInstance(info);
        const token = info.auth !== 'none';
        return {
            apiUrl: `${origin}/api`,
            instanceId: info.instanceId,
            auth: token ? 'token' : 'none',
            pairedOnly:
                token && !!info.capabilities?.includes('browser-pairing-v1'),
        };
    } catch {
        // Another service on the port, or a server without shared sources.
        return null;
    }
}

/** Home routers usually know their devices by name; the name is optional. */
async function hostName(apiUrl: string): Promise<string | undefined> {
    const { hostname } = new URL(apiUrl);
    if (hostname === 'localhost') return hostname;
    try {
        const resolver = new Resolver({ timeout: 1000, tries: 1 });
        const [name] = await resolver.reverse(hostname);
        return name && name.length <= 120 ? name : undefined;
    } catch {
        return undefined;
    }
}

export async function searchSourceServers(
    origins: string[],
    probe = probeSourceServer,
    name = hostName
): Promise<DiscoveredSourceServer[]> {
    const answers: (DiscoveredSourceServer | null)[] = [];
    let next = 0;
    await Promise.all(
        Array.from({ length: Math.min(PARALLEL, origins.length) }, async () => {
            while (next < origins.length) {
                const index = next++;
                answers[index] = await probe(origins[index]);
            }
        })
    );
    // A server reachable on several addresses is one server: keep the first.
    const servers = new Map<string, DiscoveredSourceServer>();
    for (const server of answers)
        if (server && !servers.has(server.instanceId))
            servers.set(server.instanceId, server);
    return Promise.all(
        [...servers.values()].map(async (server) => {
            const host = await name(server.apiUrl);
            return host ? { ...server, host } : server;
        })
    );
}

let running: Promise<DiscoveredSourceServer[]> | null = null;

/** Runs only when the person asks for it; repeated clicks share one search. */
export function discoverSourceServers(): Promise<DiscoveredSourceServer[]> {
    running ??= searchSourceServers(
        discoveryOrigins(networkInterfaces())
    ).finally(() => (running = null));
    return running;
}
