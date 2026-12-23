import {
    countLocalSources,
    importLocalSources,
    readLocalSourcesForImport,
} from './local-source-import';
import { requestSourceServer } from './source-api';

jest.mock('./source-api', () => ({ requestSourceServer: jest.fn() }));

describe('local sources in the library switcher', () => {
    const originalElectron = window.electron;
    const originalDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const local = {
        _id: 'local',
        title: 'Sample',
        url: 'https://media.test/list.m3u',
        count: 25,
        autoRefresh: false,
        importDate: '',
        lastUsage: '',
    };

    afterEach(() => {
        window.electron = originalElectron;
        if (originalDb)
            Object.defineProperty(globalThis, 'indexedDB', originalDb);
        else Reflect.deleteProperty(globalThis, 'indexedDB');
        jest.resetAllMocks();
    });

    it('reads the native count without loading or importing playlists', async () => {
        const read = jest.fn().mockResolvedValue([local]);
        window.electron = {
            sourceSyncLocalSources: read,
            sourceSyncLocalCount: async () => 1,
        } as unknown as typeof window.electron;
        await expect(countLocalSources()).resolves.toBe(1);
        expect(read).not.toHaveBeenCalled();
        await expect(readLocalSourcesForImport()).resolves.toEqual([local]);
        expect(requestSourceServer).not.toHaveBeenCalled();
    });

    it('keeps the count unknown for a desktop bridge without counting support', async () => {
        const read = jest.fn();
        window.electron = {
            sourceSyncLocalSources: read,
        } as unknown as typeof window.electron;
        await expect(countLocalSources()).rejects.toThrow('REQUEST_FAILED');
        expect(read).not.toHaveBeenCalled();
    });

    it('uses a read-only IndexedDB count and closes the database on success or failure', async () => {
        const read = { result: 3, onsuccess: jest.fn(), onerror: jest.fn() };
        const store = { count: jest.fn(() => read), getAll: jest.fn() };
        const db = {
            objectStoreNames: { contains: () => true },
            transaction: jest.fn(() => ({ objectStore: () => store })),
            close: jest.fn(),
        };
        const open = { result: db, onsuccess: jest.fn() };
        Object.defineProperty(globalThis, 'indexedDB', {
            configurable: true,
            value: { open: () => open },
        });
        const count = countLocalSources();
        open.onsuccess();
        read.onsuccess();
        await expect(count).resolves.toBe(3);
        expect(db.transaction).toHaveBeenCalledWith('playlists', 'readonly');
        expect(store.getAll).not.toHaveBeenCalled();
        expect(db.close).toHaveBeenCalledTimes(1);
        const failed = countLocalSources();
        open.onsuccess();
        read.onerror();
        await expect(failed).rejects.toThrow('IMPORT_FAILED');
        expect(db.close).toHaveBeenCalledTimes(2);
    });

    it('imports only on request, assigns new IDs and reports a rejected create', async () => {
        const send = jest.mocked(requestSourceServer);
        send.mockResolvedValueOnce({ status: 201 }).mockResolvedValueOnce({
            status: 403,
        });
        await expect(importLocalSources([local])).resolves.toBeUndefined();
        const request = send.mock.calls[0][0];
        expect(request.operation).toBe('create');
        expect(request.id).not.toBe(local._id);
        expect(request.source).toMatchObject({
            id: request.id,
            kind: 'm3u-url',
            url: local.url,
        });
        await expect(importLocalSources([local])).rejects.toThrow(
            'IMPORT_FAILED'
        );
    });
});
