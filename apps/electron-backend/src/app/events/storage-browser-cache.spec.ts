import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('electron', () => ({
    app: { getPath: () => '/synthetic/session' },
    session: { defaultSession: {} },
}));

import { browserCacheBytes, clearBrowserCache } from './storage-browser-cache';

function fakeSession(storagePath: string | null, httpBytes = 100) {
    return {
        storagePath,
        getCacheSize: jest.fn().mockResolvedValue(httpBytes),
        clearCache: jest.fn().mockResolvedValue(undefined),
        clearCodeCaches: jest.fn().mockResolvedValue(undefined),
        clearStorageData: jest.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof browserCacheBytes>[0] & {
        clearCodeCaches: jest.Mock;
        clearStorageData: jest.Mock;
        clearCache: jest.Mock;
    };
}

describe('storage browser cache', () => {
    let root: string;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'storage-cache-'));
        mkdirSync(join(root, 'Code Cache', 'js'), { recursive: true });
        mkdirSync(join(root, 'GPUCache'));
        mkdirSync(join(root, 'Local Storage'));
        writeFileSync(join(root, 'Code Cache', 'js', 'a'), 'x'.repeat(300));
        writeFileSync(join(root, 'GPUCache', 'data_0'), 'x'.repeat(50));
        // Not a cache: must never be counted or cleared.
        writeFileSync(join(root, 'Local Storage', 'leveldb'), 'x'.repeat(999));
    });

    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('adds the code and shader caches to the HTTP cache', async () => {
        await expect(browserCacheBytes(fakeSession(root))).resolves.toBe(
            100 + 300 + 50
        );
    });

    it('counts a missing folder or an unreadable HTTP cache as empty', async () => {
        const session = fakeSession(join(root, 'missing'));
        (session.getCacheSize as jest.Mock).mockRejectedValue(
            new Error('synthetic')
        );
        await expect(browserCacheBytes(session)).resolves.toBe(0);
    });

    it('clears the HTTP, code and shader caches only', async () => {
        const session = fakeSession(root);
        await clearBrowserCache(session);
        expect(session.clearCache).toHaveBeenCalled();
        expect(session.clearCodeCaches).toHaveBeenCalledWith({});
        expect(session.clearStorageData).toHaveBeenCalledWith({
            storages: ['shadercache'],
        });
    });
});
