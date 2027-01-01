import { app, ipcMain } from 'electron';
import { Agent } from 'node:https';
import { getCACertificates } from 'node:tls';
import {
    SOURCE_SYNC_CONFIGURE,
    SOURCE_SYNC_CONNECTION,
    SOURCE_SYNC_DISCONNECT,
    SOURCE_SYNC_FORGET,
    SOURCE_SYNC_LIBRARY,
    SOURCE_SYNC_REQUEST,
    SOURCE_SYNC_SAVED_CONNECTION,
} from '@iptvnator/shared/interfaces/ipc-commands';
import {
    clearSourceServerConfig,
    readSourceServerConfig,
    readSavedSourceServerConfig,
    sourceLibraryRevision,
    saveSourceServerConfig,
    disconnectSourceServerConfig,
    sourceServerToken,
} from '../services/source-server-config';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { setHostedServerSession } from '../services/hosted-server-session';
import { HOSTED_SERVER_INSTANCE_ID, store } from '../services/store.service';
import {
    registerSourceSyncEvents,
    sourceServerRequest,
} from './source-sync.events';

jest.mock('electron', () => ({
    app: { relaunch: jest.fn(), exit: jest.fn() },
    ipcMain: { on: jest.fn(), handle: jest.fn() },
    powerMonitor: { on: jest.fn() },
    BrowserWindow: { getAllWindows: jest.fn(() => []) },
}));
jest.mock('../services/source-server-config', () => ({
    readSourceServerConfig: jest.fn(),
    storedLibraries: jest.fn(() => [connection]),
    sourceLibraryRevision: jest.fn(() => 0),
    hasSessionToken: jest.fn(() => false),
    saveSourceServerConfig: jest.fn(),
    clearSourceServerConfig: jest.fn(),
    disconnectSourceServerConfig: jest.fn(),
    readSavedSourceServerConfig: jest.fn().mockReturnValue(null),
    sourceServerToken: jest.fn(() => 'synthetic-nas-token'),
}));
jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: jest.fn(),
}));
jest.mock('../services/store.service', () => ({
    HOSTED_SERVER_INSTANCE_ID: 'HOSTED_SERVER_INSTANCE_ID',
    store: { get: jest.fn() },
}));

const connection = {
    apiUrl: 'https://nas.test/iptvnator/api',
    instanceId: 'nas',
    encryptedToken: 'protected',
};
const instance = {
    service: 'iptvnator',
    apiVersion: 1,
    storage: 'server',
    instanceId: 'nas',
    capabilities: ['sources-v1'],
};
function handler(channel: string) {
    const entry = (ipcMain.handle as jest.Mock).mock.calls.find(
        ([name]) => name === channel
    );
    if (!entry) throw new Error(`Missing IPC handler: ${channel}`);
    return entry[1] as (...args: unknown[]) => Promise<unknown>;
}

describe('native source transport and connection IPC', () => {
    const prepareRestart = jest.fn();
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(store.get).mockReturnValue(undefined);
        (readSourceServerConfig as jest.Mock).mockReturnValue(connection);
        (readSavedSourceServerConfig as jest.Mock).mockReturnValue(null);
        (requestWithValidatedRedirects as jest.Mock).mockResolvedValue({
            status: 200,
            headers: { etag: '"revision"' },
            data: instance,
        });
        registerSourceSyncEvents(prepareRestart);
    });

    afterEach(() => setHostedServerSession());

    it('routes only the recognized hosted instance or explicit desktop selection over IPC', async () => {
        const apiUrl = 'http://127.0.0.1:4334/api';
        const instanceId = 'synthetic-hosted-instance';
        const request = jest.fn(async ({ path }: { path: string }) => ({
            status: 200,
            body: path === '/v1/instance' ? { ...instance, instanceId } : [],
        }));
        jest.mocked(store.get).mockImplementation((key) =>
            key === HOSTED_SERVER_INSTANCE_ID ? instanceId : undefined
        );
        setHostedServerSession({ instanceId, code: 'synthetic-code', request });

        await sourceServerRequest(
            apiUrl,
            '',
            { operation: 'instance' },
            'other-instance'
        );
        expect(request).not.toHaveBeenCalled();
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(1);
        await handler(SOURCE_SYNC_CONFIGURE)({}, apiUrl, '', true, true);
        expect(request.mock.calls.map(([value]) => value.path)).toEqual([
            '/v1/instance',
            '/v1/sources',
        ]);
        expect(saveSourceServerConfig).toHaveBeenCalledWith(
            { apiUrl, instanceId, hosted: true },
            ''
        );

        setHostedServerSession({
            instanceId: 'replacement',
            code: 'synthetic-code',
            request,
        });
        await expect(
            sourceServerRequest(apiUrl, '', { operation: 'clear' }, instanceId)
        ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
        setHostedServerSession();
        await expect(
            sourceServerRequest(apiUrl, '', { operation: 'list' }, instanceId)
        ).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        expect(request).toHaveBeenCalledTimes(2);
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(1);
    });

    it('reconnects a saved hosted server through the worker only if its identity matches', async () => {
        const apiUrl = 'http://127.0.0.1:4334/api';
        const instanceId = 'synthetic-hosted-instance';
        jest.mocked(readSourceServerConfig).mockReturnValue(null);
        jest.mocked(readSavedSourceServerConfig).mockReturnValue({
            apiUrl,
            instanceId,
            hosted: true,
            disconnected: true,
        });
        const configure = handler(SOURCE_SYNC_CONFIGURE);
        const request = jest
            .fn()
            .mockResolvedValueOnce({
                status: 200,
                body: { ...instance, instanceId: 'replacement' },
            })
            .mockResolvedValueOnce({
                status: 200,
                body: { ...instance, instanceId },
            })
            .mockResolvedValueOnce({ status: 200, body: [] });

        setHostedServerSession({
            instanceId: 'replacement',
            code: 'synthetic-code',
            request,
        });
        await expect(
            configure({}, apiUrl, '', true, instanceId)
        ).rejects.toThrow('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
        expect(sourceServerToken).not.toHaveBeenCalled();

        setHostedServerSession({ instanceId, code: 'synthetic-code', request });
        await expect(
            configure({}, apiUrl, '', true, instanceId)
        ).resolves.toMatchObject({
            apiUrl,
            instanceId,
        });
        expect(request.mock.calls.map(([value]) => value.path)).toEqual([
            '/v1/instance',
            '/v1/instance',
            '/v1/sources',
        ]);
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it.each(['connect', 'disconnect'])(
        'tears down managed services before forcing a %s restart',
        async (operation) => {
            const calls: string[] = [];
            prepareRestart.mockImplementationOnce(() => calls.push('shutdown'));
            (app.relaunch as jest.Mock).mockImplementationOnce(() =>
                calls.push('relaunch')
            );
            (app.exit as jest.Mock).mockImplementationOnce(() =>
                calls.push('exit')
            );
            if (operation === 'connect') {
                (readSourceServerConfig as jest.Mock).mockReturnValue(null);
                await handler(SOURCE_SYNC_CONFIGURE)(
                    {},
                    connection.apiUrl,
                    '',
                    true
                );
            } else await handler(SOURCE_SYNC_DISCONNECT)();
            expect(calls).toEqual(['shutdown', 'relaunch', 'exit']);
        }
    );

    it('keeps managed services running when only renewing credentials', async () => {
        await handler(SOURCE_SYNC_CONFIGURE)({}, connection.apiUrl, '', false);
        expect(prepareRestart).not.toHaveBeenCalled();
        expect(app.relaunch).not.toHaveBeenCalled();
        expect(app.exit).not.toHaveBeenCalled();
    });

    it('does not restart an unchanged profile even if the caller requests restart', async () => {
        await handler(SOURCE_SYNC_CONFIGURE)(
            {},
            connection.apiUrl,
            'renewed-token',
            true
        );
        expect(saveSourceServerConfig).toHaveBeenCalledWith(
            { apiUrl: connection.apiUrl, instanceId: connection.instanceId },
            'renewed-token'
        );
        expect(prepareRestart).not.toHaveBeenCalled();
        expect(app.relaunch).not.toHaveBeenCalled();
        expect(app.exit).not.toHaveBeenCalled();
    });

    it.each([
        [401, 'SOURCE_SYNC.LOCKED'],
        [403, 'SOURCE_SYNC.LOCKED'],
        [503, 'SOURCE_SYNC.CONNECTION_FAILED'],
    ])('classifies a discovery HTTP %s correctly', async (status, key) => {
        (requestWithValidatedRedirects as jest.Mock).mockResolvedValueOnce({
            status,
            headers: {},
            data: {},
        });
        await expect(
            handler(SOURCE_SYNC_CONFIGURE)({}, connection.apiUrl, '', true)
        ).rejects.toThrow(key);
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
        expect(app.relaunch).not.toHaveBeenCalled();
    });

    it('uses the configured API path, scopes credentials and pins redirects for LAN connections', async () => {
        const result = await handler(SOURCE_SYNC_REQUEST)(
            {},
            { operation: 'delete', id: 'source/id', revision: '"old"' }
        );
        expect(result).toEqual({
            status: 200,
            etag: '"revision"',
            body: instance,
        });
        expect(requestWithValidatedRedirects).toHaveBeenCalledWith(
            'https://nas.test/iptvnator/api/v1/sources/source%2Fid',
            expect.objectContaining({
                method: 'DELETE',
                headers: {
                    Authorization: 'Bearer synthetic-nas-token',
                    'If-Match': '"old"',
                    'X-IPTVnator-Instance-Id': 'nas',
                },
            }),
            {
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
                allowPrivateNetworkRedirects: false,
            },
            0
        );
    });

    it('sends validated profile requests through the narrow source IPC route', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        const profileId = '11111111-1111-4111-8111-111111111111';
        await send(
            {},
            {
                operation: 'profile-create',
                profile: { name: 'Synthetic' },
            }
        );
        await send({}, { operation: 'profiles-list', revision: '7' });
        await send(
            {},
            {
                operation: 'profile-delete',
                id: profileId,
                profile: { currentPin: '1234' },
            }
        );
        const calls = (requestWithValidatedRedirects as jest.Mock).mock.calls;
        expect(calls[1]).toEqual([
            `${connection.apiUrl}/v1/profiles`,
            expect.objectContaining({
                method: 'POST',
                data: { name: 'Synthetic' },
                headers: expect.objectContaining({
                    Authorization: 'Bearer synthetic-nas-token',
                    'X-IPTVnator-Instance-Id': 'nas',
                    'Content-Type': 'application/json',
                }),
            }),
            expect.anything(),
            0,
        ]);
        expect(calls[2][0]).toBe(`${connection.apiUrl}/v1/profiles`);
        expect(calls[2][1]).toMatchObject({
            method: 'GET',
            headers: expect.objectContaining({
                'If-None-Match': '"profiles-7"',
            }),
        });
        expect(calls[3][0]).toBe(
            `${connection.apiUrl}/v1/profiles/${profileId}`
        );
        expect(calls[3][1]).toMatchObject({
            method: 'DELETE',
            data: { currentPin: '1234' },
        });
    });

    it('rejects an invalid profile payload before the source transport probes', async () => {
        await expect(
            handler(SOURCE_SYNC_REQUEST)({}, {
                operation: 'profile-create',
                profile: { name: 'Synthetic', unexpected: true },
            } as never)
        ).rejects.toThrow('Invalid source request');
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('sends scoped category selections only through the explicitly connected hosted library worker', async () => {
        const apiUrl = 'http://127.0.0.1:4334/api';
        const instanceId = 'synthetic-hosted-instance';
        const request = jest.fn(async ({ path }: { path: string }) => ({
            status: 200,
            body:
                path === '/v1/instance'
                    ? {
                          ...instance,
                          instanceId,
                          capabilities: ['sources-v1', 'category-selection-v1'],
                      }
                    : {},
            etag: '"category-revision"',
        }));
        setHostedServerSession({
            instanceId,
            code: 'synthetic-host-code',
            request,
        });
        jest.mocked(store.get).mockReturnValue(instanceId);
        const read = {
            operation: 'category-selection-read',
            id: 'hosted-source-only',
            scope: 'profile:11111111-1111-4111-8111-111111111111',
            categorySelection: { section: 'movie' },
        };
        jest.mocked(readSourceServerConfig).mockReturnValue(null);
        await expect(handler(SOURCE_SYNC_REQUEST)({}, read)).rejects.toThrow(
            'SOURCE_SYNC.OFFLINE'
        );
        expect(request).not.toHaveBeenCalled();
        jest.mocked(readSourceServerConfig).mockReturnValue({
            apiUrl,
            instanceId,
            hosted: true,
        });
        await handler(SOURCE_SYNC_REQUEST)({}, read);
        expect(request.mock.calls.at(-1)?.[0]).toEqual({
            path: '/v1/playlists/hosted-source-only/category-selection?section=movie&scope=profile%3A11111111-1111-4111-8111-111111111111',
            method: 'GET',
            headers: { 'X-IPTVnator-Instance-Id': instanceId },
            body: undefined,
        });
        const patch = {
            sourceIncarnation: 'hosted-incarnation',
            changes: [{ categoryId: '007', enabled: false }],
        };
        await handler(SOURCE_SYNC_REQUEST)(
            {},
            {
                ...read,
                operation: 'category-selection-update',
                revision: '"category-revision"',
                categorySelection: { section: 'movie', patch },
            }
        );
        expect(request.mock.calls.at(-1)?.[0]).toEqual({
            path: '/v1/playlists/hosted-source-only/category-selection?section=movie&scope=profile%3A11111111-1111-4111-8111-111111111111',
            method: 'PATCH',
            headers: {
                'X-IPTVnator-Instance-Id': instanceId,
                'If-Match': '"category-revision"',
            },
            body: patch,
        });
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
        expect(JSON.stringify(request.mock.calls)).not.toContain(
            'synthetic-host-code'
        );
    });

    it('sends profile targets over the hosted worker transport', async () => {
        const apiUrl = 'http://127.0.0.1:4334/api';
        const instanceId = 'synthetic-hosted-instance';
        const request = jest.fn(async ({ path }: { path: string }) => ({
            status: path === '/v1/instance' ? 200 : 201,
            body:
                path === '/v1/instance'
                    ? { ...instance, instanceId }
                    : { id: '11111111-1111-4111-8111-111111111111' },
        }));
        (readSourceServerConfig as jest.Mock).mockReturnValue({
            apiUrl,
            instanceId,
            hosted: true,
        });
        jest.mocked(store.get).mockReturnValue(instanceId);
        setHostedServerSession({ instanceId, code: 'synthetic-code', request });
        await handler(SOURCE_SYNC_REQUEST)(
            {},
            {
                operation: 'profile-create',
                profile: { name: 'Synthetic' },
            }
        );
        expect(request.mock.calls[1][0]).toEqual({
            path: '/v1/profiles',
            method: 'POST',
            headers: { 'X-IPTVnator-Instance-Id': instanceId },
            body: { name: 'Synthetic' },
        });
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('propagates Retry-After from Axios profile responses', async () => {
        (requestWithValidatedRedirects as jest.Mock)
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: instance,
            })
            .mockResolvedValueOnce({
                status: 429,
                headers: { 'retry-after': '30' },
                data: { code: 'pin_rate_limited' },
            });
        await expect(
            handler(SOURCE_SYNC_REQUEST)(
                {},
                {
                    operation: 'profile-unlock',
                    id: '11111111-1111-4111-8111-111111111111',
                    profile: { pin: '1234' },
                }
            )
        ).resolves.toMatchObject({ status: 429, retryAfter: 30 });
    });

    it('withholds the transfer payload after a server change and forwards it only to the selected instance', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        const request = {
            action: 'send',
            transferToken: 's'.repeat(32),
            apiKey: 'synthetic-tmdb-key',
        };
        await expect(
            send(
                {},
                {
                    operation: 'tmdb-transfer',
                    tmdbTransfer: {
                        connection: { ...connection, instanceId: 'other-nas' },
                        request,
                    },
                }
            )
        ).resolves.toEqual({ status: 409, body: { code: 'instance_changed' } });
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();

        await send(
            {},
            {
                operation: 'tmdb-transfer',
                tmdbTransfer: {
                    connection: {
                        apiUrl: connection.apiUrl,
                        instanceId: connection.instanceId,
                    },
                    request,
                },
            }
        );
        expect(requestWithValidatedRedirects).toHaveBeenLastCalledWith(
            `${connection.apiUrl}/v1/tmdb-transfer`,
            expect.objectContaining({
                method: 'POST',
                data: request,
                headers: expect.objectContaining({
                    Authorization: 'Bearer synthetic-nas-token',
                    'X-IPTVnator-Instance-Id': connection.instanceId,
                }),
            }),
            expect.anything(),
            0
        );
    });

    it('blocks an open import after detecting a replacement instance, then recovers through an anonymous probe', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        const source = {
            id: 'imported',
            title: 'Private source',
            kind: 'xtream',
            serverUrl: 'https://provider.test',
            username: 'private-user',
            password: 'private-password',
        };
        (requestWithValidatedRedirects as jest.Mock).mockResolvedValue({
            status: 200,
            headers: {},
            data: { ...instance, instanceId: 'replacement' },
        });
        await send({}, { operation: 'instance' });
        await expect(
            send({}, { operation: 'create', id: source.id, source })
        ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
        expect(sourceServerToken).not.toHaveBeenCalled();
        for (const [url, options] of (
            requestWithValidatedRedirects as jest.Mock
        ).mock.calls) {
            expect(url).toBe(`${connection.apiUrl}/v1/instance`);
            expect(options.headers).not.toHaveProperty('Authorization');
            expect(options.data).toBeUndefined();
        }
        (requestWithValidatedRedirects as jest.Mock)
            .mockResolvedValueOnce({ status: 200, headers: {}, data: instance })
            .mockResolvedValueOnce({ status: 200, headers: {}, data: source });
        await expect(
            send({}, { operation: 'create', id: source.id, source })
        ).resolves.toMatchObject({ body: source });
        expect(sourceServerToken).toHaveBeenCalledTimes(1);
        const calls = (requestWithValidatedRedirects as jest.Mock).mock.calls;
        expect(calls.at(-2)[0]).toBe(`${connection.apiUrl}/v1/instance`);
        expect(calls.at(-2)[1].headers).not.toHaveProperty('Authorization');
        expect(calls.at(-1)[1]).toMatchObject({
            data: source,
            headers: { Authorization: 'Bearer synthetic-nas-token' },
        });
    });

    it('does not let an older save overwrite a newer process-only credential', async () => {
        (readSourceServerConfig as jest.Mock).mockReturnValue(null);
        (requestWithValidatedRedirects as jest.Mock)
            .mockResolvedValueOnce({ status: 200, headers: {}, data: instance })
            .mockResolvedValueOnce({
                status: 200,
                headers: {},
                data: { entries: [] },
            });
        const saving = handler(SOURCE_SYNC_LIBRARY)(
            {},
            {
                action: 'save',
                apiUrl: connection.apiUrl,
                previous: connection,
                token: 'older',
            }
        );
        jest.mocked(sourceLibraryRevision).mockReturnValueOnce(1);
        await expect(saving).rejects.toThrow('SELECTION_CHANGED');
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
    });

    it('revokes an open import when editing the active library detects a replacement', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        await send({}, { operation: 'instance' });
        (requestWithValidatedRedirects as jest.Mock).mockResolvedValue({
            status: 200,
            headers: {},
            data: { ...instance, instanceId: 'replacement' },
        });
        await expect(
            handler(SOURCE_SYNC_LIBRARY)(
                {},
                {
                    action: 'save',
                    apiUrl: connection.apiUrl,
                    previous: connection,
                }
            )
        ).rejects.toThrow('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
        await expect(send({}, { operation: 'list' })).rejects.toThrow(
            'SOURCE_SYNC.INSTANCE_CHANGED'
        );
        expect(sourceServerToken).not.toHaveBeenCalled();
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
    });

    it('withholds the old token during a replacement inventory check', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        await send({}, { operation: 'instance' });
        const replacement = {
            status: 200,
            headers: {},
            data: { ...instance, instanceId: 'replacement' },
        };
        const http = requestWithValidatedRedirects as jest.Mock;
        let backgroundError: unknown;
        let lateProbe!: Promise<unknown>;
        let finishProbe!: (value: unknown) => void;
        http.mockResolvedValueOnce(replacement)
            .mockImplementationOnce(async () => {
                // Simulate a background request before the new inventory responds.
                await send({}, { operation: 'list' }).catch((error) => {
                    backgroundError = error;
                });
                // Another probe starts during the check but returns after it fails.
                lateProbe = send({}, { operation: 'instance' });
                return { status: 503, headers: {} };
            })
            .mockResolvedValueOnce(replacement)
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finishProbe = resolve;
                    })
            );
        await expect(
            handler(SOURCE_SYNC_LIBRARY)(
                {},
                {
                    action: 'save',
                    apiUrl: connection.apiUrl,
                    previous: connection,
                    token: 'synthetic-fresh',
                }
            )
        ).rejects.toThrow('SOURCE_SYNC.CONNECTION_FAILED');
        finishProbe({ status: 200, headers: {}, data: instance });
        await expect(lateProbe).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        expect(http.mock.calls[2][1].headers.Authorization).toBe(
            'Bearer synthetic-fresh'
        );
        expect(backgroundError).toEqual(
            new Error('SOURCE_SYNC.INSTANCE_CHANGED')
        );
        expect(http.mock.calls[3][0]).toBe(connection.apiUrl + '/v1/instance');
        expect(http.mock.calls[3][1].headers).not.toHaveProperty(
            'Authorization'
        );
        expect(sourceServerToken).not.toHaveBeenCalled();
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
    });

    it('does not let a late successful probe restore authorization after a newer identity failure', async () => {
        const send = handler(SOURCE_SYNC_REQUEST);
        let finish!: (value: unknown) => void;
        (requestWithValidatedRedirects as jest.Mock)
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finish = resolve;
                    })
            )
            .mockResolvedValue({
                status: 200,
                headers: {},
                data: { ...instance, instanceId: 'replacement' },
            });
        const oldProbe = send({}, { operation: 'instance' });
        await send({}, { operation: 'instance' });
        finish({ status: 200, headers: {}, data: instance });
        await expect(oldProbe).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        await expect(send({}, { operation: 'list' })).rejects.toThrow(
            'SOURCE_SYNC.INSTANCE_CHANGED'
        );
        expect(sourceServerToken).not.toHaveBeenCalled();
        expect(
            (requestWithValidatedRedirects as jest.Mock).mock.calls.every(
                ([url]) => url.endsWith('/v1/instance')
            )
        ).toBe(true);
    });

    it.each(['network', 'unauthorized', 'gateway', 'instance-changed'])(
        'revokes native authorization after a %s source request failure',
        async (failure) => {
            const send = handler(SOURCE_SYNC_REQUEST);
            await send({}, { operation: 'instance' });
            const network = requestWithValidatedRedirects as jest.Mock;
            if (failure === 'network')
                network.mockRejectedValueOnce(new Error('synthetic outage'));
            else
                network.mockResolvedValueOnce({
                    status:
                        failure === 'unauthorized'
                            ? 401
                            : failure === 'gateway'
                              ? 503
                              : 409,
                    headers: {},
                    data: { code: 'instance_changed' },
                });
            await send({}, { operation: 'list' }).catch(() => undefined);
            jest.clearAllMocks();
            network.mockResolvedValue({
                status: 200,
                headers: {},
                data: { ...instance, instanceId: 'replacement' },
            });
            await expect(send({}, { operation: 'list' })).rejects.toThrow(
                'SOURCE_SYNC.INSTANCE_CHANGED'
            );
            expect(sourceServerToken).not.toHaveBeenCalled();
            expect(network).toHaveBeenCalledTimes(1);
            expect(network.mock.calls[0][0]).toBe(
                `${connection.apiUrl}/v1/instance`
            );
            expect(network.mock.calls[0][1].headers).not.toHaveProperty(
                'Authorization'
            );
        }
    );

    it('returns a recovery error over synchronous IPC and accepts an explicit repair connection', async () => {
        (readSourceServerConfig as jest.Mock).mockImplementation(() => {
            throw new Error('bad JSON with credentials');
        });
        const sync = (ipcMain.on as jest.Mock).mock.calls.find(
            ([name]) => name === SOURCE_SYNC_CONNECTION
        )![1];
        const event = { returnValue: undefined };
        sync(event);
        expect(event.returnValue).toEqual({
            error: 'SOURCE_SYNC.INCOMPATIBLE',
        });
        await expect(
            handler(SOURCE_SYNC_CONFIGURE)({}, connection.apiUrl, '', false)
        ).rejects.toThrow('SOURCE_SYNC.INCOMPATIBLE');
        await handler(SOURCE_SYNC_CONFIGURE)({}, connection.apiUrl, '', true);
        expect(saveSourceServerConfig).toHaveBeenCalled();
        expect(app.relaunch).toHaveBeenCalled();
    });

    it('rejects arbitrary operations and non-source runtime fields before making a request', async () => {
        await expect(
            sourceServerRequest(connection.apiUrl, 'token', {
                operation: 'arbitrary',
            } as never)
        ).rejects.toThrow('Invalid source operation');
        await expect(
            sourceServerRequest(connection.apiUrl, 'token', {
                operation: 'create',
                source: {
                    id: 'x',
                    title: 'x',
                    kind: 'm3u-text',
                    rawM3u: '#EXTM3U',
                    favorites: [],
                },
            } as never)
        ).rejects.toThrow('Invalid source field');
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('strips transport errors that may contain headers and provider credentials', async () => {
        (requestWithValidatedRedirects as jest.Mock).mockRejectedValueOnce(
            new Error('Authorization: Bearer synthetic-nas-token')
        );
        await expect(
            sourceServerRequest(connection.apiUrl, 'token', {
                operation: 'list',
            })
        ).rejects.toThrow(/^SOURCE_SYNC.OFFLINE$/);
    });

    it('checks the public instance identity without disclosing a saved token', async () => {
        await sourceServerRequest(connection.apiUrl, 'saved-token', {
            operation: 'instance',
        });
        expect(
            (requestWithValidatedRedirects as jest.Mock).mock.calls[0][1]
                .headers
        ).not.toHaveProperty('Authorization');
    });

    it('adds system CAs to the default trust roots on the pinned HTTPS agent', async () => {
        await sourceServerRequest(connection.apiUrl, '', {
            operation: 'instance',
        });
        const config = jest.mocked(requestWithValidatedRedirects).mock
            .calls[0][1];
        const lookup = jest.fn();
        const agent = config?.agentFactory?.createHttpsAgent?.(lookup);
        expect(agent).toBeInstanceOf(Agent);
        expect(agent).toMatchObject({
            options: {
                lookup,
                ca: [
                    ...getCACertificates('default'),
                    ...getCACertificates('system'),
                ],
            },
        });
    });

    it('validates the server and access token before persisting and restarting', async () => {
        (readSourceServerConfig as jest.Mock).mockReturnValue(null);
        const result = await handler(SOURCE_SYNC_CONFIGURE)(
            {},
            'https://nas.test/iptvnator',
            'new-token',
            true
        );
        expect(result).toMatchObject({
            apiUrl: connection.apiUrl,
            instanceId: 'nas',
        });
        expect(saveSourceServerConfig).toHaveBeenCalledWith(
            { apiUrl: connection.apiUrl, instanceId: 'nas' },
            'new-token'
        );
        expect(app.relaunch).toHaveBeenCalledTimes(1);
        expect(app.exit).toHaveBeenCalledTimes(1);
    });

    it('keeps the current profile when sign-in reaches a replacement database', async () => {
        (requestWithValidatedRedirects as jest.Mock).mockResolvedValueOnce({
            status: 200,
            headers: {},
            data: { ...instance, instanceId: 'replacement' },
        });
        await expect(
            handler(SOURCE_SYNC_CONFIGURE)(
                {},
                connection.apiUrl,
                'token',
                false
            )
        ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
        expect(app.relaunch).not.toHaveBeenCalled();
    });

    it('keeps rejected credentials out of persisted configuration', async () => {
        (requestWithValidatedRedirects as jest.Mock)
            .mockResolvedValueOnce({ status: 200, headers: {}, data: instance })
            .mockResolvedValueOnce({ status: 401, headers: {}, data: {} });
        await expect(
            handler(SOURCE_SYNC_CONFIGURE)(
                {},
                connection.apiUrl,
                'wrong-token',
                true
            )
        ).rejects.toThrow('SOURCE_SYNC.LOCKED');
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
        expect(prepareRestart).not.toHaveBeenCalled();
    });

    it('exposes only public connection selection and disconnects without source deletion', async () => {
        const event = { returnValue: undefined as unknown };
        const read = (ipcMain.on as jest.Mock).mock.calls.find(
            ([name]) => name === SOURCE_SYNC_CONNECTION
        )![1];
        read(event);
        expect(event.returnValue).toEqual({
            apiUrl: connection.apiUrl,
            instanceId: 'nas',
        });
        await handler(SOURCE_SYNC_DISCONNECT)();
        expect(disconnectSourceServerConfig).toHaveBeenCalledTimes(1);
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('exposes saved metadata and withholds the token if a replacement server answers', async () => {
        (readSourceServerConfig as jest.Mock).mockReturnValue(null);
        (readSavedSourceServerConfig as jest.Mock).mockReturnValue(connection);
        const event = { returnValue: undefined as unknown };
        const read = (ipcMain.on as jest.Mock).mock.calls.find(
            ([name]) => name === SOURCE_SYNC_SAVED_CONNECTION
        )![1];
        read(event);
        expect(event.returnValue).toEqual({
            apiUrl: connection.apiUrl,
            instanceId: connection.instanceId,
            hasToken: true,
        });

        (requestWithValidatedRedirects as jest.Mock).mockResolvedValueOnce({
            status: 200,
            headers: {},
            data: { ...instance, instanceId: 'replacement' },
        });
        await expect(
            handler(SOURCE_SYNC_CONFIGURE)(
                {},
                connection.apiUrl,
                '',
                true,
                connection.instanceId
            )
        ).rejects.toThrow('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(1);
        expect(sourceServerToken).not.toHaveBeenCalled();
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
    });

    it('reconnects with the saved native token once the instance is verified', async () => {
        (readSourceServerConfig as jest.Mock).mockReturnValue(null);
        (readSavedSourceServerConfig as jest.Mock).mockReturnValue(connection);

        await handler(SOURCE_SYNC_CONFIGURE)(
            {},
            connection.apiUrl,
            '',
            true,
            connection.instanceId
        );

        expect(sourceServerToken).toHaveBeenCalledWith(connection);
        expect(saveSourceServerConfig).toHaveBeenCalledWith(
            { apiUrl: connection.apiUrl, instanceId: connection.instanceId },
            'synthetic-nas-token'
        );
        expect(prepareRestart).toHaveBeenCalledTimes(1);
    });

    it.each([
        null,
        { ...connection, apiUrl: 'https://other.test/api' },
        { ...connection, instanceId: 'replacement' },
        { ...connection, encryptedToken: 'updated-protected-token' },
    ])(
        'preserves a saved selection changed during native reconnect (%j)',
        async (latest) => {
            (readSourceServerConfig as jest.Mock).mockReturnValue(null);
            (readSavedSourceServerConfig as jest.Mock)
                .mockReturnValueOnce(connection)
                .mockReturnValueOnce(latest);

            await expect(
                handler(SOURCE_SYNC_CONFIGURE)(
                    {},
                    connection.apiUrl,
                    '',
                    true,
                    connection.instanceId
                )
            ).rejects.toThrow('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');

            expect(saveSourceServerConfig).not.toHaveBeenCalled();
            expect(prepareRestart).not.toHaveBeenCalled();
        }
    );

    it('forgets a disconnected selection and leaves an active selection alone', async () => {
        await handler(SOURCE_SYNC_FORGET)();
        expect(clearSourceServerConfig).not.toHaveBeenCalled();

        (readSourceServerConfig as jest.Mock).mockReturnValue(null);
        (readSavedSourceServerConfig as jest.Mock).mockReturnValue(connection);
        await handler(SOURCE_SYNC_FORGET)();

        expect(clearSourceServerConfig).toHaveBeenCalledTimes(1);
        expect(prepareRestart).not.toHaveBeenCalled();
    });
});
