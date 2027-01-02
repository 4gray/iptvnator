import { TestBed } from '@angular/core/testing';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { DataService } from './data.service';
import { XtreamCatalogFetchService } from './xtream-catalog-fetch.service';

const playlist = {
    _id: 'playlist-1',
    serverUrl: 'http://panel.example:8080',
    username: 'demo',
    password: 'secret',
} as PlaylistMeta;

describe('XtreamCatalogFetchService.all', () => {
    let service: XtreamCatalogFetchService;
    let pending: { action: string; resolve(rows: unknown[]): void }[];
    let failing: Set<string>;
    let failingOnce: Set<string>;
    let quiet: string[];

    const settle = async () => {
        for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    };
    const open = () => pending.map((request) => request.action);
    const answer = (action: string, rows: unknown[] = [{ id: action }]) => {
        const index = pending.findIndex((entry) => entry.action === action);
        pending.splice(index, 1)[0].resolve(rows);
        return settle();
    };

    beforeEach(() => {
        localStorage.clear();
        pending = [];
        failing = new Set();
        failingOnce = new Set();
        quiet = [];
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: (
                            _channel: string,
                            request: {
                                params: { action: string };
                                suppressErrorLog?: boolean;
                            }
                        ) => {
                            const { action } = request.params;
                            if (request.suppressErrorLog) quiet.push(action);
                            if (
                                failing.has(action) ||
                                failingOnce.delete(action)
                            )
                                return Promise.resolve({ type: 'ERROR' });
                            return new Promise((resolve) =>
                                pending.push({
                                    action,
                                    resolve: (payload) => resolve({ payload }),
                                })
                            );
                        },
                    },
                },
            ],
        });
        service = TestBed.inject(XtreamCatalogFetchService);
    });

    afterEach(() => localStorage.clear());

    it('asks for the categories and content of a section together, sections in turn', async () => {
        const result = service.all(playlist, ['live', 'movie'], jest.fn());
        await settle();

        expect(open()).toEqual(['get_live_categories', 'get_live_streams']);
        await answer('get_live_streams');
        expect(open()).toEqual(['get_live_categories']);
        await answer('get_live_categories');
        expect(open()).toEqual(['get_vod_categories', 'get_vod_streams']);
        await answer('get_vod_categories');
        await answer('get_vod_streams');

        expect((await result).map((catalog) => catalog.type)).toEqual([
            'live',
            'movie',
        ]);
    });

    it('asks one request at a time behind the kill switch', async () => {
        localStorage.setItem('iptvnator.xtreamParallelCatalogFetch', 'off');
        const result = service.all(playlist, ['live'], jest.fn());
        await settle();

        expect(open()).toEqual(['get_live_categories']);
        await answer('get_live_categories');
        expect(open()).toEqual(['get_live_streams']);
        await answer('get_live_streams');
        await expect(result).resolves.toHaveLength(1);
    });

    it('fails with the content error once the categories arrived', async () => {
        failing.add('get_live_streams');
        const result = service.all(playlist, ['live'], jest.fn());
        const outcome = expect(result).rejects.toThrow(
            'The source did not return a valid catalog.'
        );
        await settle();

        await answer('get_live_categories');
        await outcome;
    });

    it('waits for the content request before failing on the categories', async () => {
        failing.add('get_live_categories');
        let settled = false;
        const result = service
            .all(playlist, ['live'], jest.fn())
            .catch((error: Error) => {
                settled = true;
                return error.message;
            });
        await settle();

        expect(settled).toBe(false);
        expect(open()).toEqual(['get_live_streams']);
        await answer('get_live_streams');
        expect(await result).toBe('The source did not return a valid catalog.');
    });

    const PAIRS = {
        movie: ['get_vod_categories', 'get_vod_streams'],
        live: ['get_live_categories', 'get_live_streams'],
        series: ['get_series_categories', 'get_series'],
    };
    const answerPair = async (type: keyof typeof PAIRS) => {
        expect(open()).toEqual(PAIRS[type]);
        for (const action of PAIRS[type]) await answer(action);
    };
    const ALL = ['movie', 'live', 'series'] as const;

    it('asks for movies and series together and for live after them', async () => {
        const result = service.all(playlist, [...ALL], jest.fn());
        await settle();

        expect(open()).toEqual([...PAIRS.movie, ...PAIRS.series]);
        for (const action of [...PAIRS.series, ...PAIRS.movie])
            await answer(action);
        await answerPair('live');

        expect((await result).map((catalog) => catalog.type)).toEqual(ALL);
    });

    it('takes the sections in turn behind the section kill switch', async () => {
        localStorage.setItem('iptvnator.xtreamParallelSectionFetch', 'off');
        const result = service.all(playlist, [...ALL], jest.fn());
        await settle();

        for (const type of ALL) await answerPair(type);
        await expect(result).resolves.toHaveLength(3);
    });

    it('asks a panel in turn from then on once it failed two sections together', async () => {
        failingOnce.add('get_series');
        const result = service.all(playlist, [...ALL], jest.fn());
        await settle();

        // The failed pair still waits for the other one before the retry.
        expect(open()).toEqual([...PAIRS.movie, 'get_series_categories']);
        // Only the attempt that is retried keeps its failure from the user.
        expect(quiet).toEqual([...PAIRS.movie, ...PAIRS.series]);
        await answer('get_series_categories');
        for (const action of PAIRS.movie) await answer(action);
        for (const type of ALL) await answerPair(type);
        expect((await result).map((catalog) => catalog.type)).toEqual(ALL);
        expect(quiet).toHaveLength(4);

        const next = service.all(playlist, [...ALL], jest.fn());
        await settle();
        for (const type of ALL) await answerPair(type);
        await expect(next).resolves.toHaveLength(3);
    });

    it('keeps asking together when the panel fails in turn as well', async () => {
        failing.add('get_series');
        const result = service
            .all(playlist, [...ALL], jest.fn())
            .catch((error: Error) => error.message);
        await settle();
        await answer('get_series_categories');
        for (const action of PAIRS.movie) await answer(action);
        await answerPair('movie');
        await answerPair('live');
        await answer('get_series_categories');
        expect(await result).toBe('The source did not return a valid catalog.');

        failing.clear();
        const next = service.all(playlist, [...ALL], jest.fn());
        await settle();
        expect(open()).toEqual([...PAIRS.movie, ...PAIRS.series]);
        for (const action of [...PAIRS.movie, ...PAIRS.series])
            await answer(action);
        await answerPair('live');
        await expect(next).resolves.toHaveLength(3);
    });

    it('retries in turn when a saved section comes back empty together', async () => {
        const result = service.all(playlist, ['movie', 'series'], jest.fn(), {
            isSaved: async () => true,
        });
        const outcome = expect(result).rejects.toMatchObject({
            name: 'XtreamCatalogEmptiedError',
        });
        await settle();
        await answer('get_vod_categories');
        await answer('get_vod_streams', []);
        for (const action of PAIRS.series) await answer(action);
        // In turn the movie list is empty again: the refresh fails as before.
        await answer('get_vod_categories');
        await answer('get_vod_streams', []);

        await outcome;
        expect(
            localStorage.getItem('iptvnator.xtreamSectionsInTurn')
        ).toBeNull();
    });

    it('stops before the replacement when the saved catalog is unchanged', async () => {
        const isUnchanged = jest.fn().mockResolvedValue(true);
        const result = service.all(playlist, ['live'], jest.fn(), {
            isSaved: async () => true,
            isUnchanged,
        });
        const outcome = expect(result).rejects.toMatchObject({
            name: 'XtreamCatalogUnchangedError',
        });
        await settle();
        await answer('get_live_streams');
        await answer('get_live_categories');

        await outcome;
        expect(isUnchanged).toHaveBeenCalledWith([
            expect.objectContaining({ type: 'live' }),
        ]);
    });
});
