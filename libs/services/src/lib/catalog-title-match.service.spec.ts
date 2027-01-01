import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    CatalogTitleMatchService,
    TITLE_MATCH_LOCK_ATTEMPTS,
    TITLE_MATCH_REQUEST_SIZE,
    TITLE_MATCH_TITLE_LIMIT,
    groupTitleMatchesByKey,
    pickTitleMatch,
    type SourceRank,
} from './catalog-title-match.service';
import { ParentalLockService } from './parental-lock/parental-lock.service';
import { SettingsStore } from './settings-store.service';

describe('catalog title matching', () => {
    const match = (
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle: 'Dune',
        playlistId: 'pl-1',
        playlistName: 'My Portal',
        categoryId: 7,
        xtreamId: 1,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    const pick = (
        lookup: {
            titles: string[];
            year: number | null;
            type?: 'movie' | 'series';
        },
        matches: CatalogTitleMatch[]
    ) =>
        pickTitleMatch(
            { type: lookup.type ?? 'movie', ...lookup },
            groupTitleMatchesByKey(matches)
        );

    describe('groupTitleMatchesByKey', () => {
        it('keeps every row sharing a key, in worker order', () => {
            const first = match({ trailingYear: 1984, xtreamId: 84 });
            const second = match({ trailingYear: 2021, xtreamId: 21 });

            expect(groupTitleMatchesByKey([first, second])).toEqual(
                new Map([['movie:dune', [first, second]]])
            );
        });

        it('separates the same title across media types', () => {
            const movie = match({ type: 'movie' });
            const series = match({ type: 'series' });

            expect([...groupTitleMatchesByKey([movie, series]).keys()]).toEqual(
                ['movie:dune', 'series:dune']
            );
        });
    });

    describe('pickTitleMatch', () => {
        it('prefers the row whose stripped year is the lookup year', () => {
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: 1984, xtreamId: 84 }),
                match({ trailingYear: 2021, xtreamId: 21 }),
            ]);

            expect(picked?.xtreamId).toBe(21);
        });

        it('prefers the exact-year row over an untagged one', () => {
            // An untagged row merely fails to contradict the lookup; a row
            // carrying the year is positive evidence for this exact film.
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: null, xtreamId: 7 }),
                match({ trailingYear: 2021, xtreamId: 21 }),
            ]);

            expect(picked?.xtreamId).toBe(21);
        });

        it('prefers an untagged row over a merely year-compatible one', () => {
            // No row states 2021. An untagged "Dune" does not contradict
            // the lookup at all, while a "Dune 2020" only survives on the
            // one-year drift — so the untagged row outranks it.
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: 2020, xtreamId: 20 }),
                match({ trailingYear: null, xtreamId: 7 }),
            ]);

            expect(picked?.xtreamId).toBe(7);
        });

        it('prefers an untagged row when the lookup year is unknown', () => {
            const picked = pick({ titles: ['Dune'], year: null }, [
                match({ trailingYear: 1984, xtreamId: 84 }),
                match({ trailingYear: null, xtreamId: 7 }),
            ]);

            expect(picked?.xtreamId).toBe(7);
        });

        it('rejects every year-incompatible row', () => {
            expect(
                pick({ titles: ['Blade Runner'], year: 1982 }, [
                    match({ queryTitle: 'Blade Runner', trailingYear: 2049 }),
                ])
            ).toBeNull();
        });

        it('accepts a one-year drift', () => {
            expect(
                pick({ titles: ['Dune'], year: 2021 }, [
                    match({ trailingYear: 2020, xtreamId: 20 }),
                ])?.xtreamId
            ).toBe(20);
        });

        it('does not match across media types', () => {
            expect(
                pick({ titles: ['Dune'], year: 2021, type: 'series' }, [
                    match({ type: 'movie', trailingYear: 2021 }),
                ])
            ).toBeNull();
        });

        it('ranks by evidence across aliases, not by alias order', () => {
            // The localized title finds only an untagged row while the
            // original-title alias holds the row carrying the lookup's own
            // year — the better evidence must win regardless of which
            // alias found it.
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: null,
                        xtreamId: 1,
                    }),
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: 2012,
                        xtreamId: 2,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(2);
        });

        it('falls back to the alias when the first alias is incompatible', () => {
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: 2020,
                        xtreamId: 1,
                    }),
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: null,
                        xtreamId: 2,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(2);
        });

        it('breaks ties inside a tier by alias order', () => {
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: null,
                        xtreamId: 2,
                    }),
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: null,
                        xtreamId: 1,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(1);
        });

        it('returns null when nothing matched the title at all', () => {
            expect(
                pick({ titles: ['Unmatched'], year: null }, [match()])
            ).toBeNull();
        });

        describe('with a source ranking', () => {
            const ranks: Record<string, SourceRank | null> = {
                current: { group: 0, order: 0 },
                answers: { group: 1, order: 0 },
                unknown: { group: 1, order: 1 },
                silent: { group: 2, order: 0 },
                expired: null,
            };
            const pickFrom = (rows: Partial<CatalogTitleMatch>[]) =>
                pickTitleMatch(
                    { type: 'movie', titles: ['Dune'], year: 2021 },
                    groupTitleMatchesByKey(rows.map(match)),
                    ({ playlistId }) => ranks[playlistId]
                )?.playlistId ?? null;

            it('prefers the browsed source, then one that may answer, over a better year', () => {
                const silent = { playlistId: 'silent', trailingYear: 2021 };
                const answers = { playlistId: 'answers', trailingYear: 2021 };
                expect(pickFrom([silent, { playlistId: 'unknown' }])).toBe(
                    'unknown'
                );
                expect(pickFrom([answers, { playlistId: 'current' }])).toBe(
                    'current'
                );
            });

            it('lets the year decide between sources that may answer, then the source', () => {
                expect(
                    pickFrom([
                        { playlistId: 'answers' },
                        { playlistId: 'unknown', trailingYear: 2021 },
                    ])
                ).toBe('unknown');
                expect(
                    pickFrom([
                        { playlistId: 'unknown' },
                        { playlistId: 'answers' },
                    ])
                ).toBe('answers');
            });

            it('never picks an excluded source or a contradicting year', () => {
                expect(pickFrom([{ playlistId: 'expired' }])).toBeNull();
                expect(
                    pickFrom([{ playlistId: 'current', trailingYear: 1984 }])
                ).toBeNull();
            });
        });
    });
});

describe('CatalogTitleMatchService parental lock', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it.each([false, true])(
        'asks the worker only while the lock does not withhold everything (%s)',
        async (withholds) => {
            const dbMatchTitles = jest.fn().mockResolvedValue([]);
            (window as { electron?: unknown }).electron = { dbMatchTitles };
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: ParentalLockService,
                        useValue: {
                            withholdsEverything: signal(withholds),
                            version: signal(0),
                        },
                    },
                ],
            });

            await TestBed.inject(CatalogTitleMatchService).matchTitles([
                'Dune',
            ]);

            expect(dbMatchTitles).toHaveBeenCalledTimes(withholds ? 0 : 1);
        }
    );

    it('filters cached matches by the lock state at read time', () => {
        const locked = signal(new Set<string>());
        const isXtreamCategoryLocked = jest.fn(
            (playlistId: string, type: string, categoryId: number) =>
                locked().has(`${playlistId}:${type}:${categoryId}`)
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ParentalLockService,
                    useValue: { isXtreamCategoryLocked },
                },
            ],
        });
        const service = TestBed.inject(CatalogTitleMatchService);
        const film = {
            queryTitle: 'Dune',
            playlistId: 'pl-1',
            playlistName: 'Portal',
            categoryId: 7,
            xtreamId: 1,
            type: 'movie' as const,
            trailingYear: null,
        };
        const show = { ...film, type: 'series' as const, xtreamId: 2 };
        const visible = computed(() => service.visibleMatches([film, show]));
        expect(visible()).toEqual([film, show]);

        // The film's category is locked: its category type is 'movies'.
        locked.set(new Set(['pl-1:movies:7']));
        expect(visible()).toEqual([show]);
    });

    it('asks the Stalker lock about a row of a Stalker local copy', () => {
        const isStalkerCategoryLocked = jest.fn(
            (_playlistId: string, _section: string, categoryId: unknown) =>
                categoryId === '9'
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ParentalLockService,
                    useValue: { isStalkerCategoryLocked },
                },
            ],
        });
        const service = TestBed.inject(CatalogTitleMatchService);
        const row = (categoryId: string | null) => ({
            queryTitle: 'Dune',
            playlistId: 'st-1',
            playlistName: 'Portal',
            categoryId: 0,
            xtreamId: 0,
            type: 'series' as const,
            trailingYear: null,
            stalker: {
                section: 'vod' as const,
                providerId: '1',
                categoryId,
                item: {},
            },
        });

        expect(service.visibleMatches([row('9'), row('4')])).toEqual([
            row('4'),
        ]);
        expect(isStalkerCategoryLocked).toHaveBeenCalledWith(
            'st-1',
            'vod',
            '9'
        );
    });
});

describe('CatalogTitleMatchService requests', () => {
    const match = (queryTitle: string) => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'Portal',
        categoryId: 7,
        xtreamId: 1,
        type: 'movie' as const,
        trailingYear: null,
    });
    const titles = (count: number) =>
        Array.from({ length: count }, (_, index) => `Title ${index}`);

    function setUp(
        dbMatchTitles: jest.Mock,
        withholdsEverything = signal(false),
        version = signal(0)
    ) {
        (window as { electron?: unknown }).electron = { dbMatchTitles };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ParentalLockService,
                    useValue: { withholdsEverything, version },
                },
            ],
        });
        return TestBed.inject(CatalogTitleMatchService);
    }

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('asks in small requests, one after another, and keeps the result order', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const dbMatchTitles = jest.fn(async (batch: string[]) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await Promise.resolve();
            inFlight--;
            return batch.map(match);
        });
        const service = setUp(dbMatchTitles);

        const count = TITLE_MATCH_REQUEST_SIZE * 2 + 3;
        const result = await service.matchTitles(titles(count));

        expect(dbMatchTitles.mock.calls.map(([batch]) => batch.length)).toEqual(
            [TITLE_MATCH_REQUEST_SIZE, TITLE_MATCH_REQUEST_SIZE, 3]
        );
        expect(maxInFlight).toBe(1);
        expect(result.map(({ queryTitle }) => queryTitle)).toEqual(
            titles(count)
        );
    });

    it.each([
        ['on', true, true],
        ['off', false, false],
        ['on but the caller did not ask', true, false],
    ])(
        'adds Stalker local copies only for a caller that asks, lab %s',
        async (_name, lab, expected) => {
            const dbMatchTitles = jest.fn().mockResolvedValue([]);
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: SettingsStore,
                        useValue: { stalkerCatalogLab: signal(lab) },
                    },
                ],
            });
            const service = setUp(dbMatchTitles);

            await service.matchTitles(
                ['Dune'],
                _name.includes('did not ask') ? {} : { includeStalker: true }
            );

            expect(dbMatchTitles).toHaveBeenCalledWith(
                ['Dune'],
                ...(expected ? [{ stalker: true }] : [])
            );
        }
    );

    it('shares a batch that is still running, and asks again afterwards', async () => {
        const dbMatchTitles = jest.fn(async (batch: string[]) =>
            batch.map(match)
        );
        const service = setUp(dbMatchTitles);

        const [first, second] = await Promise.all([
            service.matchTitles(['A']),
            service.matchTitles(['A', 'A']),
        ]);
        expect(second).toEqual(first);
        expect(dbMatchTitles).toHaveBeenCalledTimes(1);

        await service.matchTitles(['A']);
        expect(dbMatchTitles).toHaveBeenCalledTimes(2);
    });

    it('drops duplicates and blanks and keeps the overall title cap', async () => {
        const dbMatchTitles = jest.fn(async (batch: string[]) =>
            batch.map(match)
        );
        const service = setUp(dbMatchTitles);

        await service.matchTitles([
            'Dune',
            ' ',
            'Dune',
            ...titles(TITLE_MATCH_TITLE_LIMIT + 5),
        ]);

        const sent = dbMatchTitles.mock.calls.flatMap(([batch]) => batch);
        expect(sent).toHaveLength(TITLE_MATCH_TITLE_LIMIT);
        expect(sent[0]).toBe('Dune');
        expect(new Set(sent).size).toBe(sent.length);
    });

    it('answers nothing when one request fails, and stops asking', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const dbMatchTitles = jest
            .fn()
            .mockImplementationOnce(async (batch: string[]) => batch.map(match))
            .mockRejectedValueOnce(new Error('worker gone'));
        const service = setUp(dbMatchTitles);

        await expect(
            service.matchTitles(titles(TITLE_MATCH_REQUEST_SIZE * 3))
        ).resolves.toEqual([]);

        expect(dbMatchTitles).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });

    it.each([
        ['the first', 1],
        ['the last', 3],
    ])(
        'answers nothing when the parental lock starts withholding everything during %s request',
        async (_label, closingRequest) => {
            const withholds = signal(false);
            let requests = 0;
            const dbMatchTitles = jest.fn(async (batch: string[]) => {
                requests++;
                if (requests === closingRequest) {
                    withholds.set(true);
                }
                return batch.map(match);
            });
            const service = setUp(dbMatchTitles, withholds);

            await expect(
                service.matchTitles(titles(TITLE_MATCH_REQUEST_SIZE * 3))
            ).resolves.toEqual([]);

            // No request after the lock closed.
            expect(dbMatchTitles).toHaveBeenCalledTimes(closingRequest);
        }
    );

    it('starts over when the lock state changes between requests', async () => {
        const version = signal(0);
        let requests = 0;
        const dbMatchTitles = jest.fn(async (batch: string[]) => {
            requests++;
            if (requests === 2) {
                // Relocked while the second request ran: the first
                // answer was filtered under the old state.
                version.set(1);
            }
            return batch.map(match);
        });
        const service = setUp(dbMatchTitles, signal(false), version);
        const count = TITLE_MATCH_REQUEST_SIZE * 3;

        const result = await service.matchTitles(titles(count));

        // Two requests under the old state, then all three again.
        expect(dbMatchTitles).toHaveBeenCalledTimes(5);
        expect(result.map(({ queryTitle }) => queryTitle)).toEqual(
            titles(count)
        );
    });

    it('answers nothing when the lock state keeps changing', async () => {
        const version = signal(0);
        const dbMatchTitles = jest.fn(async (batch: string[]) => {
            version.update((value) => value + 1);
            return batch.map(match);
        });
        const service = setUp(dbMatchTitles, signal(false), version);

        await expect(
            service.matchTitles(titles(TITLE_MATCH_REQUEST_SIZE * 3))
        ).resolves.toEqual([]);

        expect(dbMatchTitles).toHaveBeenCalledTimes(TITLE_MATCH_LOCK_ATTEMPTS);
    });
});
