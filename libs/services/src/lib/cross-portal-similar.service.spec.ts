import { Injector, runInInjectionContext } from '@angular/core';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { CatalogTitleMatchService } from './catalog-title-match.service';
import { CrossPortalSimilarService } from './cross-portal-similar.service';

describe('CrossPortalSimilarService', () => {
    const rec = (title: string, year: number | null = 1999) => ({
        tmdbId: 1,
        title,
        year,
        posterUrl: null,
    });

    const match = (
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle: 'The Matrix',
        playlistId: 'pl-1',
        playlistName: 'Portal One',
        categoryId: 7,
        xtreamId: 42,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    let matchTitles: jest.Mock;
    let isAvailable: boolean;
    let withheld: Set<number>;

    // The services Jest target has no @angular/core/testing — construct
    // the service in a plain injection context instead of TestBed
    function createService(): CrossPortalSimilarService {
        const injector = Injector.create({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        get isAvailable() {
                            return isAvailable;
                        },
                        matchTitles,
                        isWithheld: (m: CatalogTitleMatch) =>
                            withheld.has(m.xtreamId),
                        visibleMatches: (ms: CatalogTitleMatch[]) =>
                            ms.filter((m) => !withheld.has(m.xtreamId)),
                    },
                },
            ],
        });
        return runInInjectionContext(
            injector,
            () => new CrossPortalSimilarService()
        );
    }

    beforeEach(() => {
        isAvailable = true;
        withheld = new Set();
        matchTitles = jest.fn().mockResolvedValue([match()]);
    });

    it('resolves to [] in the PWA', async () => {
        isAvailable = false;
        const service = createService();
        await expect(
            service.matchRecommendations([rec('The Matrix')], 'movie')
        ).resolves.toEqual([]);
        expect(matchTitles).not.toHaveBeenCalled();
    });

    it('returns matched recommendations with navigation targets', async () => {
        const service = createService();
        const items = await service.matchRecommendations(
            [rec('The Matrix'), rec('Unmatched Title')],
            'movie'
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.playlistName).toBe('Portal One');
        expect(matchTitles).toHaveBeenCalledWith(
            ['The Matrix', 'Unmatched Title'],
            { includeStalker: true }
        );
    });

    it('excludes the current playlist but keeps other playlists', async () => {
        matchTitles.mockResolvedValue([
            match({ playlistId: 'current' }),
            match({ playlistId: 'other', playlistName: 'Portal Two' }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('The Matrix')],
            'movie',
            { excludePlaylistId: 'current' }
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.playlistId).toBe('other');
    });

    it('picks the year-compatible copy when one playlist holds several', async () => {
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'Dune', trailingYear: 1984, xtreamId: 84 }),
            match({ queryTitle: 'Dune', trailingYear: 2021, xtreamId: 21 }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('Dune', 2021)],
            'movie'
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.xtreamId).toBe(21);
    });

    it('drops type mismatches and year-incompatible matches', async () => {
        matchTitles.mockResolvedValue([
            match({ type: 'series' }),
            match({ queryTitle: 'Blade Runner', trailingYear: 2049 }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('The Matrix'), rec('Blade Runner', 1982)],
            'movie'
        );

        expect(items).toEqual([]);
    });

    it('drops items whose match the lock withholds', () => {
        const service = createService();
        const kept = {
            title: 'A',
            posterUrl: null,
            year: null,
            match: match(),
            candidates: [match({ queryTitle: 'A' })],
        };
        const locked = {
            title: 'B',
            posterUrl: null,
            year: null,
            match: match({ xtreamId: 99 }),
            candidates: [match({ queryTitle: 'B', xtreamId: 99 })],
        };
        withheld.add(99);

        expect(
            service.visible([kept, locked]).map(({ title }) => title)
        ).toEqual(['A']);
    });

    it('falls back to an unlocked candidate when the chosen match is withheld', async () => {
        matchTitles.mockResolvedValue([
            match(),
            match({
                playlistId: 'pl-2',
                playlistName: 'Portal Two',
                xtreamId: 43,
            }),
        ]);
        const service = createService();
        const [item] = await service.matchRecommendations(
            [rec('The Matrix')],
            'movie'
        );
        expect(item.match.xtreamId).toBe(42);

        withheld.add(42);
        const [visible] = service.visible([item]);
        expect(visible.match.playlistName).toBe('Portal Two');

        withheld.add(43);
        expect(service.visible([item])).toEqual([]);
    });

    it('moves an item to the copy whose source ranks better, and drops it without one', async () => {
        matchTitles.mockResolvedValue([
            match({ playlistId: 'silent', trailingYear: 1999 }),
            match({ playlistId: 'answers', xtreamId: 43 }),
        ]);
        const service = createService();
        const [item] = await service.matchRecommendations(
            [rec('The Matrix')],
            'movie'
        );
        // The year decides while nothing is known about the sources.
        expect(service.visible([item])[0].match.playlistId).toBe('silent');

        const rankOf = ({ playlistId }: CatalogTitleMatch) =>
            playlistId === 'silent' ? null : { group: 1, order: 0 };
        expect(service.visible([item], rankOf)[0].match.playlistId).toBe(
            'answers'
        );
        expect(service.visible([item], () => null)).toEqual([]);
    });

    it('fills the rail from titles past the ones left out', async () => {
        const titles = Array.from({ length: 14 }, (_, index) => `T${index}`);
        matchTitles.mockResolvedValue(
            titles.map((queryTitle, xtreamId) =>
                match({
                    queryTitle,
                    xtreamId,
                    playlistId: xtreamId < 3 ? 'silent' : 'answers',
                })
            )
        );
        const service = createService();
        const items = await service.matchRecommendations(
            titles.map((title) => rec(title)),
            'movie'
        );

        expect(service.visible(items)).toHaveLength(12);
        const rankOf = ({ playlistId }: CatalogTitleMatch) =>
            playlistId === 'silent' ? null : { group: 1, order: 0 };
        expect(
            service.visible(items, rankOf).map(({ title }) => title)
        ).toEqual(titles.slice(3));
    });
});
