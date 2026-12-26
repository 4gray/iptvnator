import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamMovieGenresService } from '@iptvnator/portal/xtream/data-access/store';
import { createXtreamCatalogGenreLookup } from './xtream-catalog-genre-lookup';

type LookupStore = Parameters<typeof createXtreamCatalogGenreLookup>[0];

describe('createXtreamCatalogGenreLookup', () => {
    const movies = (count: number, categoryId: number) =>
        Array.from({ length: count }, (_, index) => ({
            xtream_id: categoryId * 10_000 + index,
            category_id: String(categoryId),
        }));

    function setup({ answered = [] as number[], needsRefresh = false } = {}) {
        const list = signal([...movies(3, 1), ...movies(1001, 2)]);
        const contentType = signal('vod');
        const selectedCategoryId = signal<number | null>(1);
        const ready = signal(true);
        const loaded = signal<{ playlistId: string } | null>(null);
        const progress = signal({ state: 'idle', done: 0, total: 0 });
        const genres = {
            isEnabled: signal(true),
            loaded,
            needsRefresh: signal(needsRefresh),
            progress,
            load: jest.fn(async (playlistId: string) =>
                loaded.set({ playlistId })
            ),
            start: jest.fn(),
            stop: jest.fn(),
            missingIds: (ids: number[]) =>
                ids.filter((id) => !answered.includes(id)),
        };
        const store = {
            currentPlaylist: signal({ id: 'p' }),
            selectedContentType: contentType,
            selectedTypeContentReady: ready,
            selectedCategoryId,
            vodStreams: list,
            getVisibleContentByType: () => () => list(),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamMovieGenresService, useValue: genres },
            ],
        });
        const lookup = TestBed.runInInjectionContext(() =>
            createXtreamCatalogGenreLookup(store as unknown as LookupStore)
        );
        TestBed.tick();
        return {
            contentType,
            genres,
            list,
            lookup,
            progress,
            selectedCategoryId,
        };
    }

    it('looks up an ordinary category when it opens, a large one on request', () => {
        const { genres, lookup, selectedCategoryId } = setup();
        TestBed.tick();
        expect(genres.start).toHaveBeenCalledTimes(1);
        expect(genres.start).toHaveBeenCalledWith([10_000, 10_001, 10_002]);

        genres.start.mockClear();
        for (const [categoryId, total] of [
            [2, 1001],
            [null, 1004],
        ]) {
            selectedCategoryId.set(categoryId);
            TestBed.tick();
            expect(genres.start).not.toHaveBeenCalled();
            expect(lookup.state()).toEqual({
                state: 'offer',
                done: 0,
                total,
                minutes: 4,
            });
        }
        lookup.start();
        expect(genres.start.mock.calls[0][0]).toHaveLength(1004);
    });

    it('looks the open category up again after the source was refreshed', () => {
        const { genres, list } = setup();
        TestBed.tick();
        genres.start.mockClear();
        list.set([...movies(4, 1)]);
        TestBed.tick();
        TestBed.tick();
        expect(genres.load).toHaveBeenCalledTimes(2);
        expect(genres.start).toHaveBeenCalledWith([
            10_000, 10_001, 10_002, 10_003,
        ]);
    });

    it('shows a lookup that runs, and asks for a refresh when ids are missing', () => {
        const { lookup, progress } = setup({
            answered: [10_000, 10_001, 10_002],
            needsRefresh: true,
        });
        expect(lookup.state()?.state).toBe('refresh');
        progress.set({ state: 'running', done: 2, total: 9 });
        expect(lookup.state()).toEqual({
            state: 'running',
            done: 2,
            total: 9,
            minutes: 0,
        });
    });

    it('stays silent outside movie lists and with the lab off', () => {
        const { contentType, genres, lookup } = setup();
        contentType.set('series');
        expect(lookup.state()).toBeNull();
        contentType.set('vod');
        genres.isEnabled.set(false);
        expect(lookup.state()).toBeNull();
    });
});
