import {
    ChannelFrameIdb,
    channelFrameDatabaseName,
    type ChannelFrameRecord,
} from './channel-frame-idb';

let profile = 'iptvnator';
jest.mock('../source-sync/source-connection', () => ({
    sourceProfileName: () => profile,
}));

describe('channelFrameDatabaseName', () => {
    it('keeps the plain name on the device and one database per server', () => {
        profile = 'iptvnator';
        expect(channelFrameDatabaseName()).toBe('iptvnator-channel-frames');
        profile = 'iptvnator-server:a1';
        expect(channelFrameDatabaseName()).toBe(
            'iptvnator-channel-frames:iptvnator-server:a1'
        );
    });
});

/** A small in-memory stand-in for the parts of IndexedDB the store uses. */
function installFakeIndexedDb(options: { failOpen?: boolean } = {}) {
    const rows = new Map<string, ChannelFrameRecord>();
    const stores = new Set<string>();
    const names: string[] = [];
    const later = (run: () => void) => setTimeout(run, 0);
    const store = {
        getAll: () => ({ result: [...rows.values()] }),
        put: (row: ChannelFrameRecord) => (rows.set(row.key, row), {}),
        delete: (key: string) => (rows.delete(key), {}),
        clear: () => (rows.clear(), {}),
    };
    const db = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore: (name: string) => stores.add(name),
        close: jest.fn(),
        onversionchange: null as null | (() => void),
        transaction: () => {
            const tx: Record<string, unknown> = {
                objectStore: () => store,
            };
            later(() => (tx['oncomplete'] as () => void)());
            return tx;
        },
    };
    (globalThis as { indexedDB?: unknown }).indexedDB = {
        open: (name: string) => {
            names.push(name);
            const request: Record<string, unknown> = { result: db };
            later(() => {
                if (options.failOpen) {
                    request['error'] = new Error('denied');
                    return (request['onerror'] as () => void)();
                }
                (request['onupgradeneeded'] as () => void)();
                (request['onsuccess'] as () => void)();
            });
            return request;
        },
    };
    return { rows, names, db };
}

const record = (key: string): ChannelFrameRecord => ({
    key,
    playlistId: 'pl-1',
    title: key,
    capturedAt: 1,
    score: 1,
    bytes: 4,
    blob: new Blob(['x']),
});

describe('ChannelFrameIdb', () => {
    afterEach(() => {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
    });

    it('stores, lists, deletes and clears frames in one database', async () => {
        profile = 'iptvnator';
        const fake = installFakeIndexedDb();
        const idb = new ChannelFrameIdb();

        await idb.put(record('a'));
        await idb.put(record('b'));
        expect((await idb.readAll()).map((row) => row.key)).toEqual(['a', 'b']);
        await idb.delete([]);
        await idb.delete(['a']);
        expect([...fake.rows.keys()]).toEqual(['b']);
        await idb.clear();
        expect(await idb.readAll()).toEqual([]);
        expect(fake.names).toEqual(['iptvnator-channel-frames']);

        fake.db.onversionchange?.();
        expect(fake.db.close).toHaveBeenCalled();
        await idb.readAll();
        expect(fake.names).toHaveLength(2);
    });

    it('fails without IndexedDB and opens again after a failed open', async () => {
        const idb = new ChannelFrameIdb();
        await expect(idb.readAll()).rejects.toThrow('not available');

        const fake = installFakeIndexedDb({ failOpen: true });
        await expect(idb.readAll()).rejects.toThrow('denied');
        await expect(idb.clear()).rejects.toThrow('denied');
        expect(fake.names).toHaveLength(2);
    });
});
