import { webcrypto } from 'node:crypto';
import { FavoritesSyncClient } from './favorites-sync-client';
import { requestSourceServer } from '../source-sync/source-api';
import { prepareSourceConnection } from '../source-sync/source-connection';
import {
    sourceAuthorization,
    sourceVerificationRefusal,
    verifySourceInstance,
} from '../source-sync/source-authorization';
import { saveBrowserSourceConnection } from '../source-sync/source-browser-settings';
import type {
    FavoriteLocalRecord,
    FavoriteLocalStore,
} from '@iptvnator/shared/interfaces/favorites-sync';

const source = {
    sourceId: 'source',
    sourceIncarnation: 'first',
    provider: 'xtream' as const,
};
const ref = { provider: 'xtream' as const, kind: 'movie' as const, id: '42' };
const instance = {
    service: 'iptvnator',
    apiVersion: 1,
    storage: 'server',
    instanceId: 'nas',
    capabilities: ['sources-v1'],
};
const originalFetch = globalThis.fetch;
const originalElectron = window.electron;
function fixture(contexts = [source]) {
    let record: FavoriteLocalRecord | null = null;
    const store: FavoriteLocalStore = {
        read: async () => record,
        entries: async () => [],
        pending: async () => record?.pending ?? [],
        mutate: async (_address, change) => (record = change(record)),
    };
    return {
        store,
        client: new FavoritesSyncClient(store, {
            instanceId: 'nas',
            deviceId: 'synthetic-device',
            consent: () => 'generation',
            contexts,
            request: requestSourceServer,
            contextRefusal: sourceVerificationRefusal,
            remember: () => undefined,
            changed: () => undefined,
        }),
    };
}
beforeEach(async () => {
    Reflect.deleteProperty(window, 'electron');
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: webcrypto,
    });
    saveBrowserSourceConnection(
        { apiUrl: 'https://synthetic.invalid/api', instanceId: 'nas' },
        'synthetic-token'
    );
    await prepareSourceConnection();
    verifySourceInstance(instance);
});
afterEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await prepareSourceConnection();
    window.electron = originalElectron;
    globalThis.fetch = originalFetch;
});
describe('favorites through the real browser source transport', () => {
    it.each([401, 403, 409])(
        'rejects new edits after an unverified namespace receives a retained refusal (%s)',
        async (status) => {
            const f = fixture([]);
            globalThis.fetch = jest
                .fn()
                .mockRejectedValue(new TypeError('Synthetic outage'));
            await f.client.set('source', ref, true);
            verifySourceInstance(instance);
            globalThis.fetch = jest.fn().mockResolvedValue({
                status,
                headers: new Headers(),
                json: async () => ({ code: 'instance_changed' }),
            });
            await expect(f.client.context('source')).rejects.toThrow();
            await expect(f.client.set('source', ref, false)).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(1);
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        }
    );
    it.each([200, 404])(
        'does not classify malformed context JSON as an outage (%s)',
        async (status) => {
            const f = fixture([]);
            globalThis.fetch = jest.fn().mockResolvedValue({
                status,
                headers: new Headers(),
                json: async () => {
                    throw new SyntaxError('Synthetic invalid JSON');
                },
            });
            await expect(f.client.set('source', ref, true)).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(0);
            expect(f.client.contexts.size).toBe(0);
        }
    );
    it.each([
        new TypeError('Synthetic interrupted body'),
        new DOMException('Synthetic body timeout', 'AbortError'),
    ])(
        'queues an uncached edit when reading an HTTP 200 body loses transport (%s)',
        async (error) => {
            const f = fixture([]);
            globalThis.fetch = jest.fn().mockResolvedValue({
                status: 200,
                headers: new Headers(),
                json: async () => {
                    throw error;
                },
            });
            await f.client.set('source', ref, true);
            expect(await f.store.pending()).toHaveLength(1);
            expect(f.client.contexts.get('source')?.unverified).toBe(true);
        }
    );
    it('retains a known context 404 even when its body transport fails', async () => {
        const f = fixture([]);
        globalThis.fetch = jest.fn().mockResolvedValue({
            status: 404,
            headers: new Headers(),
            json: async () => {
                throw new TypeError('Synthetic interrupted body');
            },
        });
        await expect(f.client.set('source', ref, true)).rejects.toThrow();
        expect(await f.store.pending()).toHaveLength(0);
    });
    it('saves an uncached favorite after an outage invalidates server verification without making another request', async () => {
        const f = fixture([]);
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('Synthetic network outage'));
        await expect(
            requestSourceServer({ operation: 'instance' })
        ).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        await f.client.set('source', ref, true);
        expect(await f.store.pending()).toHaveLength(1);
        expect(f.client.contexts.get('source')?.unverified).toBe(true);
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });
    it.each([
        { status: 200, invalidBody: true },
        { status: 204, invalidBody: true },
        { status: 400 },
        { status: 409 },
    ])(
        'does not cache incompatible discovery as an outage (%j)',
        async ({ status, invalidBody }) => {
            const f = fixture();
            globalThis.fetch = jest
                .fn()
                .mockRejectedValue(new TypeError('Synthetic later outage'))
                .mockResolvedValueOnce({
                    status,
                    headers: new Headers(),
                    json: async () => {
                        if (invalidBody)
                            throw new SyntaxError(
                                'Synthetic malformed discovery'
                            );
                        return {};
                    },
                });
            await requestSourceServer({ operation: 'instance' }).catch(
                () => undefined
            );
            await expect(f.client.set('source', ref, true)).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(0);
        }
    );
    it.each(['browser', 'native'])(
        'does not revoke a new profile after a late %s access rejection',
        async (transport) => {
            let finish!: (response: Response) => void;
            globalThis.fetch = jest.fn(
                () =>
                    new Promise((resolve) => {
                        finish = resolve;
                    })
            ) as typeof fetch;
            if (transport === 'native')
                window.electron = {
                    sourceSyncRequest: globalThis.fetch,
                } as unknown as typeof window.electron;
            const pending = requestSourceServer({
                operation: 'favorites-context',
                id: 'source',
            });
            saveBrowserSourceConnection(
                {
                    apiUrl: 'https://synthetic-other.invalid/api',
                    instanceId: 'other',
                },
                'synthetic-other-token'
            );
            await prepareSourceConnection();
            verifySourceInstance({ ...instance, instanceId: 'other' });
            finish({
                status: 401,
                headers: new Headers(),
                json: async () => ({ code: 'locked' }),
            } as Response);
            await pending;
            expect(
                sourceAuthorization(
                    'https://synthetic-other.invalid/api/stalker'
                )
            ).toHaveProperty('Authorization', 'Bearer synthetic-other-token');
        }
    );
    it('blocks edits after failed instance verification until the selected instance is verified', async () => {
        const f = fixture();
        globalThis.fetch = jest.fn();
        expect(() =>
            verifySourceInstance({
                ...instance,
                instanceId: 'synthetic-other-instance',
            })
        ).toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
        await expect(f.client.set('source', ref, true)).rejects.toThrow();
        expect(await f.store.pending()).toHaveLength(0);
        expect(globalThis.fetch).not.toHaveBeenCalled();
        verifySourceInstance(instance);
        globalThis.fetch = jest.fn().mockResolvedValue({
            status: 200,
            headers: new Headers(),
            json: async () => source,
        });
        expect(await f.client.context('source')).toEqual(source);
    });
    it.each([
        { status: 401 },
        { status: 403 },
        { status: 409 },
        { status: 401, invalidBody: true },
    ])(
        'does not turn known access or identity refusal into offline intent (%j)',
        async ({ status, invalidBody }) => {
            const f = fixture();
            const fetch = jest.fn().mockResolvedValue({
                status,
                headers: new Headers(),
                json: async () => {
                    if (invalidBody)
                        throw new SyntaxError('Synthetic invalid response');
                    return { code: 'instance_changed' };
                },
            });
            globalThis.fetch = fetch;
            for (let i = 0; i < 2; i++)
                await expect(
                    f.client.set('source', ref, true)
                ).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(0);
            expect(fetch).toHaveBeenCalledTimes(1);
            verifySourceInstance(instance);
            fetch.mockResolvedValue({
                status: 200,
                headers: new Headers(),
                json: async () => source,
            });
            expect(await f.client.context('source')).toEqual(source);
        }
    );
    it('still queues repeated edits during an ordinary network outage', async () => {
        const f = fixture();
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('Synthetic network outage'));
        await f.client.set('source', ref, true);
        await f.client.set('source', ref, false);
        expect(await f.store.pending()).toHaveLength(2);
    });
});

describe('favorites through the native source transport', () => {
    it.each([400, 409])(
        'retains a native discovery rejection (%s)',
        async (status) => {
            const f = fixture();
            window.electron = {
                sourceSyncRequest: jest
                    .fn()
                    .mockRejectedValue(new Error('SOURCE_SYNC.OFFLINE'))
                    .mockResolvedValueOnce({ status, body: {} }),
            } as unknown as typeof window.electron;
            await requestSourceServer({ operation: 'instance' });
            await expect(f.client.set('source', ref, true)).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(0);
        }
    );
    it.each([
        new Error('Error invoking remote method: SOURCE_SYNC.LOCKED'),
        new Error('Error invoking remote method: SOURCE_SYNC.INSTANCE_CHANGED'),
        new Error('Error invoking remote method: SOURCE_SYNC.INCOMPATIBLE'),
        { status: 401 },
        { status: 403 },
        { status: 409, body: { code: 'instance_changed' } },
    ])(
        'retains a native refusal across subsequent outages (%j)',
        async (failure) => {
            const f = fixture();
            const request = jest
                .fn()
                .mockRejectedValue(new Error('SOURCE_SYNC.OFFLINE'));
            if (failure instanceof Error)
                request.mockRejectedValueOnce(failure);
            else request.mockResolvedValueOnce(failure);
            window.electron = {
                sourceSyncRequest: request,
            } as unknown as typeof window.electron;
            for (let i = 0; i < 2; i++)
                await expect(
                    f.client.set('source', ref, true)
                ).rejects.toThrow();
            expect(await f.store.pending()).toHaveLength(0);
            expect(request).toHaveBeenCalledTimes(1);
            verifySourceInstance(instance);
            request.mockResolvedValue({ status: 200, body: source });
            expect(await f.client.context('source')).toEqual(source);
        }
    );
    it('queues edits when native IPC reports an ordinary outage', async () => {
        const f = fixture();
        window.electron = {
            sourceSyncRequest: jest
                .fn()
                .mockRejectedValue(new Error('SOURCE_SYNC.OFFLINE')),
        } as unknown as typeof window.electron;
        await f.client.set('source', ref, true);
        expect(await f.store.pending()).toHaveLength(1);
    });
});
