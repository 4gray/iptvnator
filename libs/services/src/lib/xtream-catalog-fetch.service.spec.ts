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
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: (
                            _channel: string,
                            request: { params: { action: string } }
                        ) => {
                            const { action } = request.params;
                            if (failing.has(action))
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
