import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import type { TmdbMovieGenres } from '@iptvnator/shared/interfaces';
import {
    TmdbApiError,
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { XtreamMovieGenresService } from './xtream-movie-genres.service';

describe('XtreamMovieGenresService', () => {
    const lab = signal(true);
    const getMovieGenreIds = jest.fn<Promise<number[]>, [number, string]>();
    const saved: TmdbMovieGenres[][] = [];
    const read = jest.fn();
    let service: XtreamMovieGenresService;
    let previousBridge: unknown;

    const asked = () => getMovieGenreIds.mock.calls.map(([id]) => id);
    const ids = (count: number, from = 1) =>
        Array.from({ length: count }, (_, index) => from + index);

    beforeEach(() => {
        jest.useFakeTimers();
        lab.set(true);
        saved.length = 0;
        getMovieGenreIds.mockReset().mockResolvedValue([18]);
        read.mockReset().mockResolvedValue({
            movies: ids(500).map((id) => [1000 + id, id]),
            genres: [[1, [28, 878]]],
            needsRefresh: false,
        });
        previousBridge = window.electron;
        Object.assign(window, {
            electron: {
                dbGetXtreamMovieGenres: read,
                dbSaveTmdbMovieGenres: async (entries: TmdbMovieGenres[]) => {
                    saved.push(entries);
                    return { success: true };
                },
            },
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { movieGenresLab: lab },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: { isEnabled: () => true, apiKey: () => 'key' },
                },
                { provide: TmdbApiService, useValue: { getMovieGenreIds } },
            ],
        });
        service = TestBed.inject(XtreamMovieGenresService);
    });

    afterEach(() => {
        service.stop();
        jest.useRealTimers();
        Object.assign(window, { electron: previousBridge });
    });

    it('reads saved genres and names the movies that have none yet', async () => {
        await service.load('p');

        expect(service.loaded()?.playlistId).toBe('p');
        expect(service.genreTextOf()?.(1001)).toBe('action, science fiction');
        expect(service.genreTextOf()?.(1002)).toBeNull();
        expect(service.missingIds([1001, 1002, 1002, 1003, 9])).toEqual([2, 3]);

        lab.set(false);
        expect(service.genreTextOf()).toBeNull();
    });

    it('asks five times a second at most, and saves in groups', async () => {
        await service.load('p');
        service.start(ids(60, 2));
        await jest.advanceTimersByTimeAsync(1000);
        expect(asked().length).toBeLessThanOrEqual(6);

        await jest.advanceTimersByTimeAsync(12_000);
        expect(asked()).toEqual(ids(60, 2));
        expect(saved.map((entries) => entries.length)).toEqual([25, 25, 10]);
        expect(service.progress().state).toBe('idle');
        expect(service.missingIds([1002, 1061])).toEqual([]);
        expect(service.genreTextOf()?.(1002)).toBe('drama');
    });

    it('takes the movies of a newly opened category first', async () => {
        await service.load('p');
        service.start(ids(20, 2));
        await jest.advanceTimersByTimeAsync(300);
        const before = asked().length;
        service.start([300, 301, 2]);
        expect(service.progress().total).toBe(22);

        await jest.advanceTimersByTimeAsync(400);
        expect(asked().slice(before, before + 2)).toEqual([300, 301]);
        await jest.advanceTimersByTimeAsync(10_000);
        expect(asked().length).toBe(22);
        expect(new Set(asked()).size).toBe(22);
    });

    it('waits when TMDB says there were too many requests, then goes on', async () => {
        await service.load('p');
        getMovieGenreIds.mockRejectedValueOnce(new TmdbApiError(429));
        service.start([2, 3]);
        await jest.advanceTimersByTimeAsync(29_000);
        // The other worker may have had its request under way.
        expect(asked().length).toBeLessThanOrEqual(2);
        await jest.advanceTimersByTimeAsync(2_000);
        expect(new Set(asked())).toEqual(new Set([2, 3]));
        expect(service.missingIds([1002, 1003])).toEqual([]);
    });

    it('gives up when TMDB keeps refusing', async () => {
        await service.load('p');
        getMovieGenreIds.mockRejectedValue(new TmdbApiError(429));
        service.start(ids(50, 2));
        await jest.advanceTimersByTimeAsync(600_000);
        expect(service.progress()).toEqual({
            state: 'failed',
            done: 0,
            total: 50,
        });
        expect(asked().length).toBeLessThanOrEqual(5);
    });

    it('stops at a refused key at once, and after five failures in a row', async () => {
        await service.load('p');
        getMovieGenreIds.mockRejectedValue(new TmdbApiError(401));
        service.start(ids(50, 2));
        await jest.advanceTimersByTimeAsync(5_000);
        expect(asked().length).toBeLessThanOrEqual(2);
        expect(service.progress().state).toBe('failed');

        getMovieGenreIds.mockReset().mockRejectedValue(new Error('offline'));
        service.start(ids(50, 2));
        await jest.advanceTimersByTimeAsync(5_000);
        expect(asked().length).toBeLessThanOrEqual(6);
        expect(service.progress().state).toBe('failed');
    });

    it('does not ask again for a movie TMDB does not know', async () => {
        await service.load('p');
        getMovieGenreIds.mockRejectedValue(new TmdbApiError(404));
        service.start([2]);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(saved).toEqual([[[2, []]]]);
        expect(service.missingIds([1002])).toEqual([]);
        expect(service.genreTextOf()?.(1002)).toBeNull();
    });

    it.each([
        ['stopped', () => service.stop()],
        ['the lab is switched off', () => lab.set(false)],
        ['another source is opened', () => void service.load('q')],
    ])('keeps what it has when %s', async (_name, end) => {
        await service.load('p');
        service.start(ids(100, 2));
        await jest.advanceTimersByTimeAsync(2_100);
        const before = asked().length;
        end();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(asked().length).toBe(before);
        expect(saved).toHaveLength(1);
        expect(saved[0].length).toBeGreaterThan(5);
        expect(service.progress().state).toBe('idle');
    });
});
