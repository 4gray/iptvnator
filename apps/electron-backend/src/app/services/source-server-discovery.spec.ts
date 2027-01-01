import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import {
    discoverSourceServers,
    discoveryOrigins,
    probeSourceServer,
    searchSourceServers,
} from './source-server-discovery';

const mockReverse = jest.fn();
jest.mock('node:dns/promises', () => ({
    Resolver: class {
        reverse = mockReverse;
    },
}));
const mockInterfaces = jest.fn();
jest.mock('node:os', () => ({
    ...jest.requireActual('node:os'),
    networkInterfaces: () => mockInterfaces(),
}));

const entry = (cidr: string, internal = false) =>
    ({
        address: cidr.split('/')[0],
        cidr,
        family: 'IPv4',
        internal,
    }) as NetworkInterfaceInfo;

const instance = {
    service: 'iptvnator',
    apiVersion: 1,
    storage: 'server',
    instanceId: 'nas',
    auth: 'token',
    capabilities: ['sources-v1'],
};

describe('source server discovery', () => {
    describe('discoveryOrigins', () => {
        it('covers the home subnet on both published ports without this computer', () => {
            const origins = discoveryOrigins({
                en0: [entry('192.168.1.10/24')],
            });
            expect(origins).toHaveLength(1 + 2 * 253);
            expect(origins[0]).toBe('http://localhost:4333');
            expect(origins).toContain('http://192.168.1.20:4333');
            expect(origins).toContain('http://192.168.1.20:4334');
            expect(origins.join()).not.toContain('192.168.1.10:');
            expect(origins.join()).not.toContain('192.168.1.0:');
            expect(origins.join()).not.toContain('192.168.1.255:');
        });

        it('stays within a smaller subnet', () => {
            expect(
                discoveryOrigins({ en0: [entry('10.0.0.66/29')] })
            ).toHaveLength(1 + 2 * 5);
        });

        it('never searches more than 256 addresses around this computer', () => {
            const origins = discoveryOrigins({ en0: [entry('10.1.2.3/8')] });
            expect(origins).toHaveLength(1 + 2 * 253);
            expect(
                origins
                    .slice(1)
                    .every((url) => url.startsWith('http://10.1.2.'))
            ).toBe(true);
        });

        it.each([
            ['lo', '127.0.0.1/8', true],
            ['en0', '203.0.113.5/24', false],
            ['utun3', '10.8.0.2/24', false],
            ['docker0', '172.17.0.1/16', false],
            ['ppp9', '192.168.9.9/32', false],
        ])('does not search %s %s', (name, cidr, internal) => {
            expect(
                discoveryOrigins({ [name]: [entry(cidr, internal)] })
            ).toEqual(['http://localhost:4333']);
        });
    });

    describe('probeSourceServer', () => {
        let server: Server;
        let requests: { url?: string; authorization?: string }[];
        let reply: (path: string) => { status?: number; body?: string } | null;
        let origin: string;

        beforeEach(async () => {
            requests = [];
            reply = () => ({ body: JSON.stringify(instance) });
            server = createServer((request, response) => {
                requests.push({
                    url: request.url,
                    authorization: request.headers.authorization,
                });
                const answer = reply(request.url ?? '');
                if (!answer) return;
                response.statusCode = answer.status ?? 200;
                if (answer.status === 302)
                    response.setHeader('Location', '/elsewhere');
                response.end(answer.body);
            });
            await new Promise<void>((resolve) =>
                server.listen(0, '127.0.0.1', resolve)
            );
            origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        });

        afterEach(async () => {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        });

        it('reads the public identity without credentials', async () => {
            await expect(probeSourceServer(origin)).resolves.toEqual({
                apiUrl: `${origin}/api`,
                instanceId: 'nas',
                auth: 'token',
                pairedOnly: false,
            });
            expect(requests).toEqual([
                { url: '/api/v1/instance', authorization: undefined },
            ]);
        });

        it('marks a desktop-hosted server that only accepts paired devices', async () => {
            reply = () => ({
                body: JSON.stringify({
                    ...instance,
                    capabilities: ['sources-v1', 'browser-pairing-v1'],
                }),
            });
            await expect(probeSourceServer(origin)).resolves.toMatchObject({
                pairedOnly: true,
            });
        });

        it.each([
            ['another service', { body: '<html></html>' }],
            [
                'a server without shared sources',
                { body: JSON.stringify({ ...instance, storage: 'none' }) },
            ],
            ['an error', { status: 404, body: JSON.stringify(instance) }],
            ['a redirect', { status: 302 }],
            ['an oversized answer', { body: ' '.repeat(20_000) + '{}' }],
        ])('ignores %s', async (_name, answer) => {
            reply = () => answer;
            await expect(probeSourceServer(origin)).resolves.toBeNull();
            expect(requests).toHaveLength(1);
        });

        it('gives up on a host that accepts the connection and stays silent', async () => {
            reply = () => null;
            await expect(probeSourceServer(origin, 50)).resolves.toBeNull();
        });
    });

    it('lists a server reachable on two addresses once and names it', async () => {
        const answers = ['http://localhost:4333', 'http://192.168.1.20:4333'];
        const result = await searchSourceServers(
            [...answers, 'http://192.168.1.21:4333'],
            async (origin) =>
                answers.includes(origin)
                    ? {
                          apiUrl: `${origin}/api`,
                          instanceId: 'nas',
                          auth: 'none',
                          pairedOnly: false,
                      }
                    : null,
            async () => 'nas.home.test'
        );
        expect(result).toEqual([
            {
                apiUrl: 'http://localhost:4333/api',
                instanceId: 'nas',
                auth: 'none',
                pairedOnly: false,
                host: 'nas.home.test',
            },
        ]);
    });

    it.each([
        ['the name the network gives', ['nas.home.test'], 'nas.home.test'],
        ['no name when there is none', [], undefined],
        ['no name when it is too long', ['n'.repeat(121)], undefined],
    ])('shows %s', async (_case, names, host) => {
        mockReverse.mockResolvedValueOnce(names);
        const [server] = await searchSourceServers(
            ['http://192.168.1.20:4333'],
            async (origin) => ({
                apiUrl: `${origin}/api`,
                instanceId: 'nas',
                auth: 'none',
                pairedOnly: false,
            })
        );
        expect(mockReverse).toHaveBeenLastCalledWith('192.168.1.20');
        expect(server.host).toBe(host);
    });

    it('keeps a server whose name lookup fails', async () => {
        mockReverse.mockRejectedValueOnce(new Error('ENOTFOUND'));
        await expect(
            searchSourceServers(['http://192.168.1.20:4333'], async () => ({
                apiUrl: 'http://192.168.1.20:4333/api',
                instanceId: 'nas',
                auth: 'none',
                pairedOnly: false,
            }))
        ).resolves.toHaveLength(1);
    });

    it('shares one running search between clicks and starts anew afterwards', async () => {
        mockInterfaces.mockReturnValue({});
        const first = discoverSourceServers();
        expect(discoverSourceServers()).toBe(first);
        await first;
        expect(mockInterfaces).toHaveBeenCalledTimes(1);
        await discoverSourceServers();
        expect(mockInterfaces).toHaveBeenCalledTimes(2);
    });
});
