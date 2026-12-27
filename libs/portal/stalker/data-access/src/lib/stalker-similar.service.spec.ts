import { TestBed } from '@angular/core/testing';
import { DataService, SettingsStore } from '@iptvnator/services';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import type {
    PlaylistMeta,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerSimilarService } from './stalker-similar.service';

const playlist = {
    _id: 'fixture-source',
    portalUrl: 'https://portal.example/portal.php',
    macAddress: '00:11:22:33:44:55',
} as PlaylistMeta;
const recommendation = (title: string, tmdbId = 32): TmdbRecommendation => ({
    tmdbId,
    title,
    year: 2024,
    posterUrl: null,
});

const current = {
    catalog: 'vod',
    id: '31',
    mediaType: 'movie',
    tmdbId: 31,
} as const;
const row = (id: string, name: string, year = '2024') => ({
    id,
    name,
    year,
    category_id: 'fixture-category',
});

describe(StalkerSimilarService.name, () => {
    const send = jest.fn();
    let service: StalkerSimilarService;
    let localCatalog = false;
    const matchTitles = jest.fn();

    beforeEach(() => {
        send.mockReset();
        matchTitles.mockReset().mockResolvedValue([]);
        localCatalog = false;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        matchTitles,
                        visibleMatches: (matches: unknown[]) => matches,
                    },
                },
                { provide: DataService, useValue: { sendIpcEvent: send } },
                {
                    provide: SettingsStore,
                    useValue: { stalkerCatalogLab: () => localCatalog },
                },
                {
                    provide: StalkerSessionService,
                    useValue: { ensureToken: async () => ({}) },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        applyOverride: (source: PlaylistMeta) => source,
                        shouldAttemptRepair: () => false,
                    },
                },
            ],
        });
        service = TestBed.inject(StalkerSimilarService);
    });

    it('uses only page one, keeps order and takes the first of several copies and rejects remakes and the current title', async () => {
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data:
                    params.search === 'Fictional Ridge'
                        ? [
                              row('31', params.search),
                              row('1', params.search, '1982'),
                              {
                                  ...row('5', 'Fictional Ridge (1982)', ''),
                                  o_name: params.search,
                              },
                              {
                                  ...row('2', params.search),
                                  screenshot_uri: '/artwork/fixture.jpg',
                              },
                          ]
                        : params.search === 'Fictional Coast'
                          ? [row('6', 'Fictional Coast Two')]
                          : [row('3', params.search), row('4', params.search)],
            },
        }));
        const results = await service.match(
            playlist,
            current,
            [
                recommendation('Fictional Ridge'),
                recommendation('Fictional Quarry', 33),
                recommendation('Fictional Coast', 34),
                recommendation('Fictional Current', 31),
            ],
            new AbortController().signal
        );

        expect(results.map((result) => result.item.id)).toEqual(['2', '3']);
        expect(results[0].item.info?.movie_image).toBe(
            'https://portal.example/artwork/fixture.jpg'
        );
        expect(
            send.mock.calls.map(([, { params }]) => [
                params.type,
                params.search,
                params.p,
            ])
        ).toEqual([
            ['vod', 'Fictional Ridge', 1],
            ['vod', 'Fictional Quarry', 1],
            ['vod', 'Fictional Coast', 1],
        ]);
    });

    it('allows a canonical title to end with a number that looks like a release year', async () => {
        send.mockResolvedValue({
            js: {
                data: [
                    {
                        ...row('2', 'Fictional Ridge 2049', ''),
                        o_name: 'Fictional Plateau 2049',
                    },
                ],
            },
        });

        const results = await service.match(
            playlist,
            current,
            [recommendation('Fictional Ridge 2049')],
            new AbortController().signal
        );

        expect(results.map(({ item }) => item.id)).toEqual(['2']);
    });

    it('keeps the VOD origin for embedded and Ministra series and caps the search at four titles', async () => {
        send.mockImplementation(async (_event, { params }) => {
            if (params.type === 'series')
                throw new Error('Fixture unavailable');
            const base = row(params.search, params.search);
            return {
                js: {
                    data: [
                        { ...base, id: 'movie' },
                        params.search === 'Fictional Range'
                            ? { ...base, series: [1] }
                            : { ...base, is_series: '1' },
                    ],
                },
            };
        });
        const results = await service.match(
            playlist,
            { ...current, mediaType: 'tv' },
            [
                recommendation('Fictional Range', 33),
                recommendation('Fictional River', 34),
                recommendation('Fictional Lake', 35),
                recommendation('Fictional Stream', 36),
                recommendation('Fictional Coast', 37),
            ],
            new AbortController().signal
        );

        expect(results.map(({ catalog, item }) => [catalog, item.id])).toEqual([
            ['vod', 'Fictional Range'],
            ['vod', 'Fictional River'],
            ['vod', 'Fictional Lake'],
            ['vod', 'Fictional Stream'],
        ]);
        expect(send).toHaveBeenCalledTimes(8);
    });

    it('does not start the rest of the search after leaving the title', async () => {
        const abort = new AbortController();
        send.mockImplementation(async () => {
            abort.abort();
            return { js: { data: [] } };
        });
        await service.match(
            playlist,
            { ...current, mediaType: 'tv' },
            [
                recommendation('Fictional Ridge'),
                recommendation('Fictional River', 33),
                recommendation('Fictional Lake', 34),
            ],
            abort.signal
        );
        expect(send.mock.calls.length).toBeLessThanOrEqual(2);
    });

    it('asks a finished local copy instead of the portal when the experiment is on', async () => {
        const dbSearchStalkerCatalog = jest.fn(
            async (_playlistId: string, query: { term: string }) => ({
                items: [row('2', query.term)],
                total: 1,
            })
        );
        (window as unknown as { electron: unknown }).electron = {
            dbSearchStalkerCatalog,
        };
        localCatalog = true;
        try {
            const results = await service.match(
                playlist,
                current,
                [recommendation('Fictional Ridge')],
                new AbortController().signal
            );

            expect(results.map((result) => result.item.id)).toEqual(['2']);
            expect(dbSearchStalkerCatalog).toHaveBeenCalledWith(
                'fixture-source',
                expect.objectContaining({
                    type: 'vod',
                    term: 'Fictional Ridge',
                    page: 1,
                })
            );
            expect(send).not.toHaveBeenCalled();
        } finally {
            delete (window as unknown as { electron?: unknown }).electron;
        }
    });

    it('takes every title from the local copy, one of several copies included', async () => {
        localCatalog = true;
        const titles = Array.from(
            { length: 6 },
            (_, index) => `Fictional Ridge ${index + 10}`
        );
        const copy = (id: string, queryTitle: string, playlistId: string) => ({
            queryTitle,
            playlistId,
            type: 'movie',
            stalker: {
                section: 'vod',
                providerId: id,
                categoryId: 'fixture-category',
                item: row(id, queryTitle),
            },
        });
        matchTitles.mockResolvedValue([
            copy('90', titles[0], 'other-source'),
            ...titles.map((title, index) =>
                copy(String(index + 1), title, 'fixture-source')
            ),
            copy('91', titles[0], 'fixture-source'),
        ]);

        const results = await service.match(
            playlist,
            current,
            titles.map((title, index) => recommendation(title, 40 + index)),
            new AbortController().signal
        );

        expect(results.map(({ item }) => item.id)).toEqual([
            '1',
            '2',
            '3',
            '4',
            '5',
            '6',
        ]);
        expect(matchTitles).toHaveBeenCalledWith(titles, {
            includeStalker: true,
        });
        expect(send).not.toHaveBeenCalled();
    });
});
