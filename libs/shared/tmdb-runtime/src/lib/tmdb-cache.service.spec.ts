import type { Mock, MockInstance } from 'vitest';
import { TmdbCacheEntry } from '@iptvnator/shared/interfaces';
import { TmdbCacheService } from './tmdb-cache.service';

/** PWA path only — window.electron is undefined in the jsdom environment */
describe('TmdbCacheService (in-memory LRU)', () => {
    let service: TmdbCacheService;

    const entry = (lookupKey: string): TmdbCacheEntry => ({
        mediaType: 'movie',
        lookupKey,
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    });

    beforeEach(() => {
        // No Angular DI dependencies — instantiate directly (the services
        // Jest target has no @angular/core/testing available)
        service = new TmdbCacheService();
    });

    it('stores and returns entries with a fetchedAt stamp', async () => {
        await service.set(entry('id:1'));
        const cached = await service.get('movie', 'id:1', 'en-US');
        expect(cached?.lookupKey).toBe('id:1');
        expect(cached?.fetchedAt).toBeDefined();
    });

    it('evicts the least recently used entry beyond the ceiling', async () => {
        for (let i = 0; i < 300; i++) {
            await service.set(entry(`id:${i}`));
        }
        // Touch the oldest entry so it becomes the most recently used
        await service.get('movie', 'id:0', 'en-US');

        await service.set(entry('id:300'));

        // id:0 was touched and survives; id:1 was the true LRU and is gone
        await expect(service.get('movie', 'id:0', 'en-US')).resolves.not.toBeNull();
        await expect(service.get('movie', 'id:1', 'en-US')).resolves.toBeNull();
        await expect(
            service.get('movie', 'id:300', 'en-US')
        ).resolves.not.toBeNull();
    });

    it('does not grow when overwriting the same key', async () => {
        for (let i = 0; i < 5; i++) {
            await service.set(entry('id:same'));
        }
        const cached = await service.get('movie', 'id:same', 'en-US');
        expect(cached?.lookupKey).toBe('id:same');
    });

    describe('stats and clearing (PWA path)', () => {
        it('counts entries and ENCODED payload bytes', async () => {
            // String.length would report 3 for a 6-byte Cyrillic payload
            await service.set({ ...entry('id:1'), payload: '"да"' });

            const stats = await service.getStats();
            expect(stats?.entries).toBe(1);
            expect(stats?.bytes).toBe(
                new TextEncoder().encode('"да"').length
            );
        });

        it('clears the map and reports how many entries went', async () => {
            await service.set(entry('id:1'));
            await service.set(entry('id:2'));

            await expect(service.clear()).resolves.toBe(2);
            await expect(service.getStats()).resolves.toEqual({
                entries: 0,
                bytes: 0,
            });
        });

        it('drops a write that was in flight when the cache was cleared', async () => {
            // Otherwise the late write silently restores exactly the data
            // the user just asked to remove
            const pending = service.set(entry('id:late'));
            await service.clear();
            await pending;

            await expect(
                service.get('movie', 'id:late', 'en-US')
            ).resolves.toBeNull();
        });
    });
});

describe('TmdbCacheService (Electron bridge)', () => {
    const entry = (lookupKey: string): TmdbCacheEntry => ({
        mediaType: 'movie',
        lookupKey,
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    });

    interface ElectronStub {
        dbGetTmdbMetadata: Mock;
        dbSetTmdbMetadata: Mock;
        dbGetTmdbCacheStats?: Mock;
        dbClearTmdbMetadata?: Mock;
    }

    let electron: ElectronStub;

    /** Resolves the next dbSetTmdbMetadata call on demand */
    let releaseWrite: () => void;

    beforeEach(() => {
        releaseWrite = () => undefined;
        electron = {
            dbGetTmdbMetadata: vi.fn().mockResolvedValue(null),
            dbSetTmdbMetadata: vi.fn(
                () =>
                    new Promise<void>((resolve) => {
                        releaseWrite = resolve;
                    })
            ),
            dbGetTmdbCacheStats: vi
                .fn()
                .mockResolvedValue({ entries: 3, bytes: 90 }),
            dbClearTmdbMetadata: vi.fn().mockResolvedValue({ deleted: 3 }),
        };
        (window as unknown as { electron: unknown }).electron = electron;
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('waits for an in-flight write instead of re-clearing after it', async () => {
        const service = new TmdbCacheService();
        const pending = service.set(entry('id:late'));

        const cleared = service.clear();
        // The clear must not reach SQLite before the write it has to remove
        await Promise.resolve();
        expect(electron.dbClearTmdbMetadata).not.toHaveBeenCalled();

        releaseWrite();
        await pending;
        await expect(cleared).resolves.toBe(3);
        expect(electron.dbClearTmdbMetadata).toHaveBeenCalledTimes(1);
    });

    it('keeps rows written after the clear', async () => {
        const service = new TmdbCacheService();
        await service.clear();

        const pending = service.set(entry('id:fresh'));
        releaseWrite();
        await pending;

        // A second clear here would delete data the user never asked to lose
        expect(electron.dbClearTmdbMetadata).toHaveBeenCalledTimes(1);
    });

    it('lands a write that starts during the clear after the delete', async () => {
        const service = new TmdbCacheService();
        const order: string[] = [];
        electron.dbClearTmdbMetadata = vi.fn(async () => {
            order.push('clear');
            return { deleted: 3 };
        });

        const first = service.set(entry('id:before'));
        const cleared = service.clear();

        // Starts while the clear is waiting on the first write — without
        // serialization its row would reach SQLite before the delete
        const second = service.set(entry('id:during'));
        electron.dbSetTmdbMetadata.mockImplementation(async () => {
            order.push('write');
        });

        releaseWrite();
        await Promise.all([first, cleared, second]);

        expect(order).toEqual(['clear', 'write']);
    });

    it('reports an unsupported shell instead of the empty renderer map', async () => {
        // Newer renderer, older preload: rows are in SQLite but out of reach
        delete electron.dbGetTmdbCacheStats;
        delete electron.dbClearTmdbMetadata;
        const service = new TmdbCacheService();

        await expect(service.getStats()).resolves.toBeNull();
        await expect(service.clear()).resolves.toBeNull();
    });
});

describe('TmdbCacheService (Electron bridge failures)', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let warn: MockInstance;

    beforeEach(() => {
        const reject = () =>
            vi.fn().mockRejectedValue(new Error('synthetic failure'));
        testWindow.electron = {
            dbGetTmdbMetadata: reject(),
            dbSetTmdbMetadata: reject(),
            dbGetTmdbCacheStats: reject(),
            dbClearTmdbMetadata: reject(),
        };
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        testWindow.electron = originalElectron;
        warn.mockRestore();
    });

    it('logs every failed call under the TMDB scope and degrades', async () => {
        const service = new TmdbCacheService();

        await expect(service.get('movie', 'id:1', 'en-US')).resolves.toBeNull();
        await expect(
            service.set({
                mediaType: 'movie',
                lookupKey: 'id:1',
                language: 'en-US',
                tmdbId: 1,
                payload: '{}',
            })
        ).resolves.toBeUndefined();
        await expect(service.getStats()).resolves.toBeNull();
        await expect(service.clear()).resolves.toBeNull();

        expect(warn).toHaveBeenCalledTimes(4);
        for (const call of warn.mock.calls) {
            expect(call[0]).toBe('[TMDB]');
        }
    });
});
