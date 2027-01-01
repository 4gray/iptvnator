import {
    changeSourceLibrary,
    LIBRARIES_KEY,
    sourceLibraries,
} from './source-libraries';
import {
    CONNECTION_KEY,
    DISABLED_KEY,
    tokenKey,
    prepareSourceConnection,
    sourceVerificationEpoch,
} from './source-connection';
import {
    sourceAuthorization,
    sourceVerificationRefusal,
    verifySourceInstance,
} from './source-authorization';
import { requestSourceServer } from './source-api';
import { disconnectBrowserSourceConnection } from './source-browser-settings';

describe('saved browser libraries', () => {
    const a = { apiUrl: 'https://a.test/api', instanceId: 'a' };
    const b = { apiUrl: 'https://b.test/api', instanceId: 'b' };
    const originalFetch = globalThis.fetch;
    const fetchServer = jest.fn();
    const response = (body: unknown, status = 200) => ({
        ok: status === 200,
        status,
        json: async () => body,
    });
    const instance = (instanceId: string) =>
        response({
            service: 'iptvnator',
            apiVersion: 1,
            storage: 'server',
            instanceId,
            capabilities: ['sources-v1'],
        });
    const inventory = response({
        entries: ['m3u-url', 'm3u-text', 'xtream', 'stalker'].map((kind) => ({
            source: { id: kind, kind, title: 'Example ' + kind },
            revision: '"1"',
        })),
    });
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        fetchServer.mockReset();
        globalThis.fetch = fetchServer;
        localStorage.setItem(CONNECTION_KEY, JSON.stringify(a));
        sessionStorage.setItem(tokenKey(a), 'synthetic-a');
    });
    afterEach(() => {
        globalThis.fetch = originalFetch;
        localStorage.clear();
        sessionStorage.clear();
    });

    it('keeps the legacy selection and both tab tokens across local, A and B', async () => {
        fetchServer
            .mockResolvedValueOnce(instance('b'))
            .mockResolvedValueOnce(inventory);
        expect(
            await changeSourceLibrary({
                action: 'save',
                apiUrl: b.apiUrl,
                name: ' B ',
                token: 'synthetic-b',
            })
        ).toBe(4);
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(a));
        expect(sourceLibraries()).toEqual([
            { ...a, hasToken: true },
            { ...b, name: 'B', hasToken: true },
        ]);
        expect(localStorage.getItem(LIBRARIES_KEY)).not.toContain('synthetic-');
        for (const server of [b, a]) {
            fetchServer
                .mockResolvedValueOnce(instance(server.instanceId))
                .mockResolvedValueOnce(inventory);
            await changeSourceLibrary({
                action: 'select',
                apiUrl: server.apiUrl,
                previous: server,
            });
            expect(fetchServer.mock.calls.at(-1)[1].headers.Authorization).toBe(
                'Bearer synthetic-' + server.instanceId
            );
            expect(localStorage.getItem(CONNECTION_KEY)).toBe(
                JSON.stringify(server)
            );
            disconnectBrowserSourceConnection();
            expect(sourceLibraries()).toHaveLength(2);
        }
        fetchServer.mockClear();
        await changeSourceLibrary({
            action: 'remove',
            apiUrl: a.apiUrl,
            previous: a,
        });
        expect(fetchServer).not.toHaveBeenCalled();
        expect(localStorage.getItem(DISABLED_KEY)).toBe('1');
        expect(sessionStorage.getItem(tokenKey(a))).toBeNull();
        expect(sessionStorage.getItem(tokenKey(b))).toBe('synthetic-b');
        expect(sourceLibraries()).toEqual([
            { ...b, name: 'B', hasToken: true },
        ]);
    });

    it('never sends a saved token to a replacement instance or an edited address', async () => {
        fetchServer.mockResolvedValueOnce(instance('replacement'));
        await expect(
            changeSourceLibrary({
                action: 'inspect',
                apiUrl: a.apiUrl,
                previous: a,
            })
        ).rejects.toThrow('SAVED_INSTANCE_CHANGED');
        expect(fetchServer).toHaveBeenCalledTimes(1);
        expect(fetchServer.mock.calls[0][1].headers).toBeUndefined();
        fetchServer
            .mockResolvedValueOnce(instance('b'))
            .mockResolvedValueOnce(inventory);
        await changeSourceLibrary({
            action: 'save',
            apiUrl: b.apiUrl,
            previous: a,
            name: ' ',
        });
        expect(
            fetchServer.mock.calls.at(-1)[1].headers.Authorization
        ).toBeUndefined();
        expect(sessionStorage.getItem(tokenKey(a))).toBeNull();
        expect(sourceLibraries()).toEqual([
            { ...b, name: '', hasToken: false },
        ]);
    });

    it('requires an explicit edit and a verified new token to replace an instance', async () => {
        const edit = { action: 'save', apiUrl: a.apiUrl, previous: a } as const;
        const replacement = { ...a, instanceId: 'replacement' };
        fetchServer
            .mockResolvedValueOnce(instance('replacement'))
            .mockResolvedValueOnce(instance('replacement'))
            .mockResolvedValueOnce(response({}, 401))
            .mockResolvedValueOnce(instance('replacement'))
            .mockResolvedValueOnce(inventory);
        await expect(changeSourceLibrary(edit)).rejects.toThrow(
            'SAVED_INSTANCE_CHANGED'
        );
        expect(fetchServer).toHaveBeenCalledTimes(1);
        await expect(
            changeSourceLibrary({ ...edit, token: 'wrong' })
        ).rejects.toThrow('LOCKED');
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(a));
        expect(sessionStorage.getItem(tokenKey(a))).toBe('synthetic-a');

        await changeSourceLibrary({ ...edit, token: 'fresh' });
        expect(fetchServer.mock.calls.at(-1)[1].headers.Authorization).toBe(
            'Bearer fresh'
        );
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(
            JSON.stringify(replacement)
        );
        expect(sessionStorage.getItem(tokenKey(a))).toBeNull();
        expect(sessionStorage.getItem(tokenKey(replacement))).toBe('fresh');
    });

    it.each([
        response({}, 401),
        response({}, 503),
        response({}),
        response({ entries: [{}] }),
        response({
            entries: [
                {
                    source: {
                        id: 'sample',
                        title: 'Example',
                        kind: 'm3u-text',
                    },
                },
            ],
        }),
    ])(
        'leaves the active library untouched after an invalid inventory %#',
        async (check) => {
            fetchServer
                .mockResolvedValueOnce(instance('b'))
                .mockResolvedValueOnce(check);
            await expect(
                changeSourceLibrary({ action: 'select', apiUrl: b.apiUrl })
            ).rejects.toThrow('SOURCE_SYNC.');
            expect(localStorage.getItem(CONNECTION_KEY)).toBe(
                JSON.stringify(a)
            );
            expect(sourceLibraries()).toHaveLength(1);
        }
    );

    it('does not overwrite another saved endpoint on edit', async () => {
        localStorage.setItem(LIBRARIES_KEY, JSON.stringify([a, b]));
        await expect(
            changeSourceLibrary({
                action: 'save',
                apiUrl: b.apiUrl,
                previous: a,
            })
        ).rejects.toThrow('SOURCE_SYNC.DUPLICATE');
        expect(fetchServer).not.toHaveBeenCalled();
        expect(sourceLibraries()).toHaveLength(2);
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(a));
    });

    it('restores the previous list and token if selection cannot be persisted', async () => {
        fetchServer
            .mockResolvedValueOnce(instance('b'))
            .mockResolvedValueOnce(inventory);
        const write = Storage.prototype.setItem;
        const spy = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(function (
                this: Storage,
                key: string,
                value: string
            ) {
                if (key === CONNECTION_KEY) throw new Error('Storage full');
                write.call(this, key, value);
            });
        try {
            await expect(
                changeSourceLibrary({
                    action: 'select',
                    apiUrl: b.apiUrl,
                    token: 'synthetic-b',
                })
            ).rejects.toThrow('Storage full');
        } finally {
            spy.mockRestore();
        }
        expect(sessionStorage.getItem(tokenKey(b))).toBeNull();
        expect(sessionStorage.getItem(tokenKey(a))).toBe('synthetic-a');
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(a));
        expect(localStorage.getItem(LIBRARIES_KEY)).toBeNull();
    });

    it('invalidates only the active transport after a failed identity check', async () => {
        await prepareSourceConnection();
        const epoch = sourceVerificationEpoch();
        localStorage.setItem(LIBRARIES_KEY, JSON.stringify([a, b]));
        fetchServer.mockResolvedValue(instance('replacement'));
        for (const previous of [b, a]) {
            await expect(
                changeSourceLibrary({
                    action: 'save',
                    apiUrl: previous.apiUrl,
                    previous,
                })
            ).rejects.toThrow('SAVED_INSTANCE_CHANGED');
            expect(sourceVerificationRefusal()).toBe(
                previous === a ? 409 : undefined
            );
            expect(sourceVerificationEpoch()).toBe(
                epoch + (previous === a ? 1 : 0)
            );
        }
    });

    it('keeps access rejection distinct from a transport outage', async () => {
        await prepareSourceConnection();
        const edit = { action: 'save', previous: a, apiUrl: a.apiUrl } as const;
        const info = await instance('a').json();
        verifySourceInstance(info);
        fetchServer.mockRejectedValueOnce(new TypeError('offline'));
        await expect(changeSourceLibrary(edit)).rejects.toThrow('offline');
        expect(sourceVerificationRefusal()).toBeUndefined();
        verifySourceInstance(info);
        fetchServer
            .mockResolvedValueOnce(instance('a'))
            .mockResolvedValueOnce(response({}, 401));
        await expect(changeSourceLibrary(edit)).rejects.toThrow('LOCKED');
        expect(sourceVerificationRefusal()).toBe(401);
    });

    it.each([400, 401, 403, 404, 429, 503])(
        'distinguishes HTTP %i discovery refusals from outages',
        async (status) => {
            await prepareSourceConnection();
            verifySourceInstance(await instance('a').json());
            fetchServer.mockResolvedValueOnce(response(null, status));
            await expect(
                changeSourceLibrary({
                    action: 'save',
                    apiUrl: a.apiUrl,
                    previous: a,
                })
            ).rejects.toThrow('SOURCE_SYNC.');
            expect(sourceVerificationRefusal()).toBe(
                status === 503
                    ? undefined
                    : [401, 403].includes(status)
                      ? status
                      : 409
            );
        }
    );

    it.each([new TypeError('interrupted'), new SyntaxError('invalid JSON')])(
        'classifies an inventory read failure: %s',
        async (error) => {
            await prepareSourceConnection();
            verifySourceInstance(await instance('a').json());
            fetchServer
                .mockResolvedValueOnce(instance('a'))
                .mockResolvedValueOnce({
                    status: 200,
                    json: async () => {
                        throw error;
                    },
                });
            await expect(
                changeSourceLibrary({
                    action: 'save',
                    apiUrl: a.apiUrl,
                    previous: a,
                })
            ).rejects.toThrow();
            expect(sourceVerificationRefusal()).toBe(
                error instanceof SyntaxError ? 409 : undefined
            );
        }
    );

    it('blocks offline favorites when a replacement inventory is interrupted', async () => {
        await prepareSourceConnection();
        verifySourceInstance(await instance('a').json());
        fetchServer
            .mockResolvedValueOnce(instance('replacement'))
            .mockResolvedValueOnce({
                status: 200,
                json: async () => {
                    throw new TypeError('interrupted');
                },
            });
        await expect(
            changeSourceLibrary({
                action: 'save',
                apiUrl: a.apiUrl,
                previous: a,
                token: 'fresh',
            })
        ).rejects.toThrow('interrupted');
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(a));
        expect(sessionStorage.getItem(tokenKey(a))).toBe('synthetic-a');
        await expect(
            requestSourceServer({ operation: 'favorites-context', id: 'demo' })
        ).resolves.toMatchObject({
            status: 409,
            body: { code: 'instance_changed' },
        });
        expect(fetchServer).toHaveBeenCalledTimes(2);
    });

    it('keeps a newer verification when the replacement inventory times out', async () => {
        await prepareSourceConnection();
        const original = await instance('a').json();
        verifySourceInstance(original);
        fetchServer
            .mockResolvedValueOnce(instance('replacement'))
            .mockImplementationOnce(async () => {
                expect(sourceVerificationRefusal()).toBe(409);
                verifySourceInstance(original);
                throw new DOMException('timed out', 'TimeoutError');
            });
        await expect(
            changeSourceLibrary({
                action: 'save',
                apiUrl: a.apiUrl,
                previous: a,
                token: 'fresh',
            })
        ).rejects.toThrow('timed out');
        expect(sourceVerificationRefusal()).toBeUndefined();
        expect(sourceAuthorization(a.apiUrl + '/v1/sources')).toEqual({
            Authorization: 'Bearer synthetic-a',
        });
    });

    it('does not revoke an existing credential on local input validation', async () => {
        await prepareSourceConnection();
        verifySourceInstance(await instance('a').json());
        const epoch = sourceVerificationEpoch();
        await expect(
            changeSourceLibrary({
                action: 'save',
                apiUrl: a.apiUrl,
                previous: a,
                token: 'x'.repeat(8193),
            })
        ).rejects.toThrow('LOCKED');
        expect(fetchServer).not.toHaveBeenCalled();
        expect(sourceVerificationRefusal()).toBeUndefined();
        expect(sourceVerificationEpoch()).toBe(epoch);
    });

    it('does not remove a library after the confirmed selection changed in another tab', async () => {
        localStorage.setItem(LIBRARIES_KEY, JSON.stringify([a, b]));
        localStorage.setItem(CONNECTION_KEY, JSON.stringify(b));
        for (const previous of [a, b]) {
            await expect(
                changeSourceLibrary(
                    {
                        action: 'remove',
                        apiUrl: previous.apiUrl,
                        previous,
                    },
                    a
                )
            ).rejects.toThrow('SELECTION_CHANGED');
        }
        expect(localStorage.getItem(CONNECTION_KEY)).toBe(JSON.stringify(b));
        expect(sourceLibraries()).toHaveLength(2);
        expect(sessionStorage.getItem(tokenKey(a))).toBe('synthetic-a');
    });

    it('refuses a late switch after another tab chose local', async () => {
        fetchServer
            .mockResolvedValueOnce(instance('b'))
            .mockImplementationOnce(async () => {
                disconnectBrowserSourceConnection();
                return inventory;
            });
        await expect(
            changeSourceLibrary({ action: 'select', apiUrl: b.apiUrl })
        ).rejects.toThrow('SELECTION_CHANGED');
        expect(localStorage.getItem(CONNECTION_KEY)).toBeNull();
    });
});
