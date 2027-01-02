import { TestBed } from '@angular/core/testing';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { DataService } from '@iptvnator/services';
import {
    CONNECTIVITY_GUARD_RESET,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET,
    PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP,
    type PwaXtreamGlobalSearchContext,
    PwaXtreamGlobalSearchService,
} from './pwa-xtream-global-search.service';

type Row = { xtream_id: number; title: string; type: string };

function source(id: string): PlaylistMeta {
    return {
        _id: id,
        title: `Source ${id}`,
        serverUrl: 'http://provider.example.test',
        username: 'user',
        password: 'secret',
    } as PlaylistMeta;
}

function context(
    sources: PlaylistMeta[],
    change: Partial<PwaXtreamGlobalSearchContext> = {}
): PwaXtreamGlobalSearchContext {
    return {
        term: 'moon',
        types: ['movie'],
        excludeHidden: false,
        sources,
        lockVersion: 0,
        ...change,
    };
}

describe('PwaXtreamGlobalSearchService', () => {
    let cache: Map<string, Row[]>;
    let remote: Map<string, Row[] | Error>;
    let withheld: Set<string>;
    let dataSource: {
        hasContent: jest.Mock;
        getPlaylist: jest.Mock;
        getContent: jest.Mock;
        searchContent: jest.Mock;
        clearSessionCache: jest.Mock;
    };
    let service: PwaXtreamGlobalSearchService;

    const rows = (count: number, title = 'Moon'): Row[] =>
        Array.from({ length: count }, (_, index) => ({
            xtream_id: index + 1,
            title: `${title} ${index + 1}`,
            type: 'movie',
        }));
    const group = (id: string) =>
        service.groups().find(({ playlistId }) => playlistId === id);

    const sendIpcEvent = jest.fn(async () => undefined);

    beforeEach(() => {
        sendIpcEvent.mockClear();
        cache = new Map();
        remote = new Map();
        withheld = new Set();
        dataSource = {
            hasContent: jest.fn(async (id: string, type: string) =>
                cache.has(`${id}-${type}`)
            ),
            getPlaylist: jest.fn(async (id: string) => ({
                id,
                serverUrl: 'http://provider.example.test',
                username: 'user',
                password: 'secret',
            })),
            getContent: jest.fn(
                async (
                    id: string,
                    _c: unknown,
                    type: string,
                    _p: unknown,
                    onTotal?: (total: number) => void
                ) => {
                    const answer = remote.get(`${id}-${type}`) ?? [];
                    if (answer instanceof Error) {
                        throw answer;
                    }
                    cache.set(`${id}-${type}`, answer);
                    onTotal?.(answer.length);
                    // A lock or a category selection withholds rows.
                    return withheld.has(id) ? [] : answer;
                }
            ),
            searchContent: jest.fn(
                async (id: string, term: string, types: string[]) =>
                    types.flatMap((type) =>
                        (cache.get(`${id}-${type}`) ?? []).filter(({ title }) =>
                            title.toLowerCase().includes(term)
                        )
                    )
            ),
            clearSessionCache: jest.fn((id: string) => {
                for (const key of [...cache.keys()]) {
                    if (key.startsWith(`${id}-`)) {
                        cache.delete(key);
                    }
                }
            }),
        };
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamGlobalSearchService,
                { provide: PwaXtreamDataSource, useValue: dataSource },
                { provide: DataService, useValue: { sendIpcEvent } },
            ],
        });
        service = TestBed.inject(PwaXtreamGlobalSearchService);
    });

    it('searches an opened source at once and leaves the rest waiting', async () => {
        cache.set('a-movie', rows(2));
        remote.set('b-movie', rows(3));

        await service.search(context([source('a'), source('b')]));

        expect(group('a')).toMatchObject({ state: 'done', waiting: false });
        expect(group('a')?.items).toHaveLength(2);
        expect(group('b')).toMatchObject({ state: 'idle', waiting: true });
        expect(dataSource.getContent).not.toHaveBeenCalled();
        expect(service.waiting().map(({ playlistId }) => playlistId)).toEqual([
            'b',
        ]);
    });

    it('downloads the waiting sources only when asked', async () => {
        remote.set('b-movie', rows(3));
        await service.search(context([source('b')]));

        await service.loadWaiting();

        expect(dataSource.getContent).toHaveBeenCalledTimes(1);
        expect(dataSource.getContent.mock.calls[0][1]).toEqual({
            serverUrl: 'http://provider.example.test',
            username: 'user',
            password: 'secret',
            userAgent: undefined,
        });
        expect(group('b')).toMatchObject({ state: 'done', waiting: false });
        expect(group('b')?.items).toHaveLength(3);
        expect(service.waiting()).toEqual([]);
    });

    it('searches the loaded part of a source and fetches only the missing part', async () => {
        cache.set('a-movie', rows(1));
        remote.set('a-series', [
            { xtream_id: 9, title: 'Moon Base', type: 'series' },
        ]);
        const both = context([source('a')], { types: ['movie', 'series'] });

        await service.search(both);
        expect(group('a')).toMatchObject({ state: 'done', waiting: true });
        expect(group('a')?.items).toHaveLength(1);

        await service.loadWaiting();
        expect(dataSource.getContent).toHaveBeenCalledTimes(1);
        expect(dataSource.getContent.mock.calls[0][2]).toBe('series');
        expect(group('a')?.items).toHaveLength(2);
        expect(group('a')?.waiting).toBe(false);
    });

    it('caps each kind of a source and reports that it has more', async () => {
        cache.set('a-live', rows(PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP + 5));
        cache.set('a-movie', rows(3));

        await service.search(
            context([source('a')], { types: ['live', 'movie'] })
        );

        expect(group('a')?.items).toHaveLength(
            PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP + 3
        );
        expect(group('a')?.more).toBe(true);
    });

    it('marks a source that cannot be read and retries it alone', async () => {
        remote.set('a-movie', new Error('offline'));
        remote.set('b-movie', rows(1));
        await service.search(context([source('a'), source('b')]));
        await service.loadWaiting();
        expect(group('a')?.state).toBe('failed');
        expect(group('b')?.state).toBe('done');
        // A failed source has its own Retry; the button is for untried ones.
        expect(service.waiting()).toEqual([]);

        remote.set('a-movie', rows(2));
        expect(sendIpcEvent).not.toHaveBeenCalled();
        await service.retry('a');

        // Retry lifts the backend's pause for a host that failed to connect.
        expect(sendIpcEvent).toHaveBeenCalledWith(CONNECTIVITY_GUARD_RESET, {
            url: 'http://provider.example.test',
        });
        expect(group('a')).toMatchObject({ state: 'done', waiting: false });
        expect(group('a')?.items).toHaveLength(2);
    });

    it('drops the answer of a search that a newer one replaced', async () => {
        cache.set('a-movie', rows(2));
        let release: (rows: Row[]) => void = () => undefined;
        dataSource.searchContent.mockImplementationOnce(
            () => new Promise<Row[]>((resolve) => (release = resolve))
        );

        const first = service.search(context([source('a')]));
        await new Promise((resolve) => setTimeout(resolve));
        expect(dataSource.searchContent).toHaveBeenCalledTimes(1);
        await service.search(context([source('a')], { term: 'moon 2' }));
        release(rows(2));
        await first;

        expect(group('a')?.items.map(({ title }) => title)).toEqual(['Moon 2']);
    });

    it('releases a catalog it loaded once the row budget is spent', async () => {
        remote.set('a-movie', rows(PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET));
        remote.set('b-movie', rows(10));
        await service.search(context([source('a'), source('b')]));

        await service.loadWaiting();

        expect(dataSource.clearSessionCache).toHaveBeenCalledTimes(1);
        expect(group('a')?.state).toBe('done');
        expect(group('b')?.state).toBe('done');
    });

    it('counts the rows a source keeps in memory, not the rows it shows', async () => {
        remote.set('a-movie', rows(PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET + 1));
        withheld.add('a');
        await service.search(context([source('a')]));

        await service.loadWaiting();

        expect(dataSource.clearSessionCache).toHaveBeenCalledWith('a');
    });

    it('never releases a source the person opened themselves', async () => {
        cache.set('a-movie', rows(PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET + 1));

        await service.search(context([source('a')]));

        expect(dataSource.clearSessionCache).not.toHaveBeenCalled();
    });

    it('keeps a source the person opened when the search adds to it', async () => {
        cache.set('a-live', rows(1));
        remote.set('a-movie', rows(PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET + 1));
        await service.search(
            context([source('a')], { types: ['live', 'movie'] })
        );

        await service.loadWaiting();

        expect(dataSource.clearSessionCache).not.toHaveBeenCalled();
        expect(cache.has('a-live')).toBe(true);
    });

    it('stops and empties the list when cleared', async () => {
        cache.set('a-movie', rows(2));
        await service.search(context([source('a')]));

        service.clear();

        expect(service.groups()).toEqual([]);
    });
});
