import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { registerContentMetadataBackfill } from './content-metadata-backfill';

describe('detail metadata favorite status ordering', () => {
    it.each([
        undefined,
        { id: 7, release_year: null },
        { id: 7, release_year: 2024 },
    ])(
        'requires a successful write before checking the heart of an alias-only row (%j)',
        async (row) => {
            const store = {
                currentPlaylist: signal({ id: 'p1' }),
                backfillContentMetadata: jest
                    .fn()
                    .mockRejectedValue(new Error('Metadata write unavailable')),
                checkFavoriteStatus: jest.fn(),
            };
            TestBed.runInInjectionContext(() =>
                registerContentMetadataBackfill({
                    store,
                    playlistId: () => 'p1',
                    xtreamId: () => 42,
                    contentType: 'movie',
                    info: () => ({ tmdb_id: 200, releasedate: '2025-01-01' }),
                    resolvePatch: () => async (identity) => ({ identity, row }),
                })
            );
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(store.checkFavoriteStatus).toHaveBeenCalledTimes(
                row && row.release_year == null ? 0 : 1
            );
        }
    );
    it('reuses a completed write until the native identity resolver changes', async () => {
        const info = signal({ tmdb_id: 200 });
        const currentPlaylist = signal({ id: 'p1' });
        const store = {
            currentPlaylist,
            backfillContentMetadata: jest.fn(),
            checkFavoriteStatus: jest.fn(),
        };
        const resolvePatch = signal(async () => ({
            identity: { tmdbId: 200, releaseYear: 2024 },
        }));
        TestBed.runInInjectionContext(() =>
            registerContentMetadataBackfill({
                store,
                playlistId: () => 'p1',
                xtreamId: () => 42,
                contentType: 'movie',
                info,
                resolvePatch,
            })
        );
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        info.set({ tmdb_id: 200 });
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(store.backfillContentMetadata).toHaveBeenCalledTimes(1);

        resolvePatch.set(async () => ({
            identity: { tmdbId: 200, releaseYear: 2020 },
        }));
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(store.backfillContentMetadata).toHaveBeenCalledTimes(2);
        expect(store.checkFavoriteStatus).toHaveBeenLastCalledWith(
            42,
            'p1',
            'movie',
            { tmdbId: 200, releaseYear: 2020 }
        );
    });

    it.each(['playlist', 'item', 'identity conflict'] as const)(
        'skips enrichment when native identity resolution cannot publish (%s)',
        async (change) => {
            let playlistId = 'p1';
            let xtreamId = 42;
            const patch = { tmdbId: 200, releaseYear: 2024 };
            const currentPlaylist = signal({ id: playlistId });
            const backfillContentMetadata = jest.fn();
            const checkFavoriteStatus = jest.fn();
            TestBed.runInInjectionContext(() =>
                registerContentMetadataBackfill({
                    store: {
                        currentPlaylist,
                        backfillContentMetadata,
                        checkFavoriteStatus,
                    },
                    playlistId: () => playlistId,
                    xtreamId: () => xtreamId,
                    contentType: 'movie',
                    info: () => ({ tmdb_id: 200, releasedate: '2025-01-01' }),
                    resolvePatch: () => async () => {
                        if (change === 'playlist') playlistId = 'p2';
                        if (change === 'item') xtreamId = 43;
                        return change === 'identity conflict'
                            ? null
                            : { identity: patch };
                    },
                })
            );
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(backfillContentMetadata).not.toHaveBeenCalled();
            expect(checkFavoriteStatus).not.toHaveBeenCalled();
        }
    );

    it('checks persisted identity after backfill, not the earlier sparse row', async () => {
        let finish!: () => void;
        let persisted = false;
        const status = jest.fn(async () => {
            expect(persisted).toBe(true);
        });
        TestBed.runInInjectionContext(() =>
            registerContentMetadataBackfill({
                store: {
                    currentPlaylist: signal({ id: 'p1' }),
                    backfillContentMetadata: () =>
                        new Promise<void>((resolve) => {
                            finish = () => {
                                persisted = true;
                                resolve();
                            };
                        }),
                    checkFavoriteStatus: status,
                },
                playlistId: () => 'p1',
                xtreamId: () => 42,
                contentType: 'movie',
                info: () => ({ tmdb_id: 200 }),
            })
        );
        TestBed.tick();
        expect(status).not.toHaveBeenCalled();
        finish();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(status).toHaveBeenCalledWith(42, 'p1', 'movie', { tmdbId: 200 });
    });

    it('refreshes identity after leaving and returning to the same detail', async () => {
        const info = signal<{ tmdb_id: number } | null>({ tmdb_id: 200 });
        const status = jest.fn().mockResolvedValue(undefined);
        TestBed.runInInjectionContext(() =>
            registerContentMetadataBackfill({
                store: {
                    currentPlaylist: signal({ id: 'p1' }),
                    backfillContentMetadata: async () => undefined,
                    checkFavoriteStatus: status,
                },
                playlistId: () => 'p1',
                xtreamId: () => 42,
                contentType: 'movie',
                info,
            })
        );
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        info.set(null);
        TestBed.tick();
        info.set({ tmdb_id: 200 });
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(status).toHaveBeenCalledTimes(2);
    });

    it('does not recheck an old detail after its delayed write completes', async () => {
        const id = signal(42);
        let finishOld!: () => void;
        const status = jest.fn().mockResolvedValue(undefined);
        TestBed.runInInjectionContext(() =>
            registerContentMetadataBackfill({
                store: {
                    currentPlaylist: signal({ id: 'p1' }),
                    backfillContentMetadata: ({ xtreamId }) =>
                        xtreamId === 42
                            ? new Promise<void>((resolve) => {
                                  finishOld = resolve;
                              })
                            : Promise.resolve(),
                    checkFavoriteStatus: status,
                },
                playlistId: () => 'p1',
                xtreamId: id,
                contentType: 'movie',
                info: () => ({ tmdb_id: 200 }),
            })
        );
        TestBed.tick();
        id.set(43);
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        status.mockClear();
        finishOld();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(status).not.toHaveBeenCalled();
    });
});
