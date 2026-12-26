import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type CatalogTitleLookup,
    CatalogTitleMatchService,
} from '@iptvnator/services/catalog-title-match';
import type {
    CatalogTitleMatch,
    SourceStatus,
} from '@iptvnator/shared/interfaces';
import { SourceChoiceService } from './source-choice.service';
import { SourceStatusService } from './source-status.service';
import {
    catalogRowLookup,
    createTitleInOtherSources,
} from './title-in-other-sources.state';

function copyIn(
    playlistId: string,
    overrides: Partial<CatalogTitleMatch> = {}
): CatalogTitleMatch {
    return {
        queryTitle: 'Night Ferry',
        playlistId,
        playlistName: `Source ${playlistId}`,
        categoryId: 1,
        xtreamId: 10,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    };
}

describe('createTitleInOtherSources', () => {
    const lookup = signal<CatalogTitleLookup | null>(null);
    const statuses = signal<Record<string, SourceStatus['reachability']>>({});
    const withheld = signal<string | null>(null);
    const matchTitles = jest.fn<Promise<CatalogTitleMatch[]>, [string[]]>();

    beforeEach(() => {
        lookup.set({ type: 'movie', titles: ['Night Ferry'], year: 2024 });
        statuses.set({});
        withheld.set(null);
        matchTitles.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        matchTitles,
                        visibleMatches: (matches: CatalogTitleMatch[]) =>
                            matches.filter(
                                (match) => match.playlistId !== withheld()
                            ),
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: { supportsStatusFilter: false },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () =>
                            new Map(
                                Object.entries(statuses()).map(
                                    ([id, reachability]) => [
                                        id,
                                        {
                                            playlist: { _id: id },
                                            status: { reachability },
                                        },
                                    ]
                                )
                            ),
                        rankOf: () => (match: CatalogTitleMatch) => {
                            const state = statuses()[match.playlistId];
                            if (state === 'bad') return null;
                            return { group: 1, order: state === 'ok' ? 0 : 1 };
                        },
                    },
                },
            ],
        });
    });

    async function offered(matches: CatalogTitleMatch[]) {
        matchTitles.mockResolvedValue(matches);
        const sources = TestBed.runInInjectionContext(() =>
            createTitleInOtherSources({
                lookup,
                excludePlaylistId: () => 'failed',
            })
        );
        TestBed.tick();
        await TestBed.inject(ApplicationRef).whenStable();
        await Promise.resolve();
        return sources;
    }

    const ids = (sources: Awaited<ReturnType<typeof offered>>) =>
        sources().map(({ match }) => match.playlistId);

    it('lists the other sources, those that answer first', async () => {
        statuses.set({ unchecked: 'unknown', dead: 'bad', live: 'ok' });
        const sources = await offered([
            copyIn('failed'),
            copyIn('unchecked'),
            copyIn('dead'),
            copyIn('live'),
        ]);
        expect(ids(sources)).toEqual(['live', 'unchecked']);
        expect(sources()[0].status.reachability).toBe('ok');
    });

    it('follows a source that stops answering and the parental lock', async () => {
        statuses.set({ a: 'ok', b: 'ok' });
        const sources = await offered([copyIn('a'), copyIn('b')]);
        statuses.set({ a: 'bad', b: 'ok' });
        expect(ids(sources)).toEqual(['b']);
        withheld.set('b');
        expect(ids(sources)).toEqual([]);
    });

    it('offers one copy per source, never another film or a series', async () => {
        const sources = await offered([
            copyIn('a', { trailingYear: 1999 }),
            copyIn('b', { xtreamId: 1 }),
            copyIn('b', { xtreamId: 2, trailingYear: 2024 }),
            copyIn('c', { type: 'series' }),
        ]);
        expect(sources().map(({ match }) => match.xtreamId)).toEqual([2]);
    });

    it('leaves out a sequel whose name goes on with a year', async () => {
        lookup.set({ type: 'movie', titles: ['Blade Runner'], year: null });
        const sources = await offered([
            copyIn('a', { queryTitle: 'Blade Runner', trailingYear: 2049 }),
            copyIn('b', { queryTitle: 'Blade Runner', trailingYear: 1982 }),
        ]);
        expect(ids(sources)).toEqual(['b']);
    });

    it('drops the answer for a title the user has left', async () => {
        let answerFirst: (matches: CatalogTitleMatch[]) => void = () =>
            undefined;
        matchTitles.mockReturnValueOnce(
            new Promise((resolve) => (answerFirst = resolve))
        );
        const sources = TestBed.runInInjectionContext(() =>
            createTitleInOtherSources({
                lookup,
                excludePlaylistId: () => 'failed',
            })
        );
        TestBed.tick();
        matchTitles.mockResolvedValue([]);
        lookup.set({ type: 'movie', titles: ['Glass Coast'], year: null });
        TestBed.tick();
        lookup.set({ type: 'movie', titles: ['Night Ferry'], year: 2024 });
        TestBed.tick();
        answerFirst([copyIn('a')]);
        await Promise.resolve();
        await Promise.resolve();
        expect(sources()).toEqual([]);
    });
});

describe('catalogRowLookup', () => {
    it('looks for a tagged title without its release year too', () => {
        expect(
            catalogRowLookup('movie', { title: 'Night Ferry 2024' })
        ).toEqual({
            type: 'movie',
            titles: ['Night Ferry 2024', 'night ferry'],
            year: 2024,
        });
    });

    it('prefers the year and original title a detail page recorded', () => {
        expect(
            catalogRowLookup('series', {
                title: 'Night Ferry (2024)',
                release_year: 2023,
                original_title: 'Nachtfähre',
            })
        ).toEqual({
            type: 'series',
            titles: ['Night Ferry (2024)', 'Nachtfähre'],
            year: 2023,
        });
    });

    it.each([
        ['Blade Runner 2049', undefined, null],
        ['Blade Runner 2049', 2017, 2017],
        ['Wonder Woman 1984', 2020, 2020],
    ])(
        'keeps a year that belongs to the name: %s, recorded as %s',
        (title, release_year, year) => {
            expect(catalogRowLookup('movie', { title, release_year })).toEqual({
                type: 'movie',
                titles: [title],
                year,
            });
        }
    );
});
