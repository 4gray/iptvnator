import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type {
    SportsBroadcastState,
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideResponse,
    SportsViewMemory,
    SportsGuideShow,
} from '@iptvnator/shared/interfaces';
import {
    SportsViewComponent,
    type SportsProgrammeRequest,
    type SportsViewState,
    type SportsWatchRequest,
} from './sports-view.component';
import {
    filterSportsMatches,
    isSportsMine,
    sportsChannelKey,
    sportsChannels,
    sportsCounts,
    sportsDayKey,
    sportsFocus,
    sportsKey,
    sportsLeagues,
    sportsPinKey,
    sportsPlayable,
    sportsReasonKey,
    sportsSections,
    sportsSentence,
    sportsSportKey,
    sportsStateWord,
    sportsTiming,
    toggleSportsKey,
    type SportsFollows,
} from './sports-view.model';

// Synthetic guide data only. Times are minutes on an arbitrary day.
const MINUTE = 60_000;

function option(
    overrides: Partial<SportsGuideChannelOption> = {}
): SportsGuideChannelOption {
    return {
        playlistId: 'p1',
        name: 'Sample Sport 1',
        via: 'id',
        itemId: '101',
        ...overrides,
    };
}

function show(
    startMin: number,
    stopMin: number,
    overrides: Partial<SportsGuideShow> = {}
): SportsGuideShow {
    return {
        channel: 'Sample Sport 1',
        source: 1,
        startMs: startMin * MINUTE,
        stopMs: stopMin * MINUTE,
        title: 'Football. North City - South Town',
        options: [option()],
        ...overrides,
    };
}

function match(
    id: string,
    shows: SportsGuideShow[],
    overrides: Partial<SportsGuideMatch> = {}
): SportsGuideMatch {
    const state: SportsBroadcastState = overrides.state ?? 'live';
    return {
        id,
        title: 'North City - South Town',
        sport: 'soccer',
        watch: 'live',
        state,
        startMs: shows[0]?.startMs ?? 0,
        showings: shows.map((item) => ({
            startMs: item.startMs,
            stopMs: item.stopMs,
            state: item.evidence?.state ?? state,
            shows: [item],
        })),
        channels: 1,
        sources: 1,
        ...overrides,
    };
}

function guide(
    matches: SportsGuideMatch[],
    overrides: Partial<SportsGuideResponse> = {}
): SportsGuideResponse {
    return {
        rows: 100,
        guideSources: 1,
        guideChannels: 3,
        selection: 'confirmed',
        confirmedCount: matches.length,
        allCount: matches.length,
        playlists: [
            { id: 'p1', type: 'm3u', channels: 10, exact: 3, suggested: 0 },
        ],
        stalkerPlaylists: 0,
        matches,
        totals: { live: matches.length, replay: 0, unknown: 0, unmatched: 0 },
        truncated: false,
        ...overrides,
    };
}

describe('sports view model', () => {
    it('places a match by its shows on exactly bound channels', () => {
        const hint = option({ via: 'name' });
        const game = match('a', [
            show(0, 100),
            show(200, 300, { options: [hint] }),
        ]);
        expect(sportsTiming(game, '', 50 * MINUTE)).toBe('now');
        // The later show is only a name hint: it does not count as upcoming.
        expect(sportsTiming(game, '', 150 * MINUTE)).toBe('past');
        expect(sportsTiming(game, 'p2', 50 * MINUTE)).toBe('none');
        expect(
            sportsTiming(
                match('b', [show(0, 100), show(200, 300)]),
                '',
                150 * MINUTE
            )
        ).toBe('later');
        // The end of a programme is exclusive.
        expect(sportsTiming(game, '', 100 * MINUTE)).toBe('past');
    });

    it('starts the live show before a replay that is on at the same time', () => {
        const replay = show(0, 100, {
            channel: 'Sample Sport 2',
            evidence: { state: 'replay', reason: 'title' },
            options: [option({ itemId: '202', name: 'Sample Sport 2' })],
        });
        const live = show(10, 110, {
            evidence: { state: 'live', reason: 'title' },
        });
        const game = match('a', [replay, live]);
        expect(sportsPlayable(game, '', 50 * MINUTE)?.option.itemId).toBe(
            '101'
        );
        expect(sportsPlayable(game, '', 105 * MINUTE)?.show).toBe(live);
        expect(sportsPlayable(game, '', 500 * MINUTE)).toBeNull();
    });

    it('never offers a name hint or a channel without an id to start', () => {
        const hinted = match('a', [
            show(0, 100, { options: [option({ via: 'name' })] }),
        ]);
        expect(sportsPlayable(hinted, '', 50 * MINUTE)).toBeNull();
        const unaddressed = match('b', [
            show(0, 100, { options: [option({ itemId: undefined })] }),
        ]);
        expect(sportsPlayable(unaddressed, '', 50 * MINUTE)).toBeNull();
        const manual = match('c', [
            show(0, 100, { options: [option({ via: 'manual' })] }),
        ]);
        expect(sportsPlayable(manual, 'p1', 50 * MINUTE)?.option.via).toBe(
            'manual'
        );
        expect(sportsPlayable(manual, 'p2', 50 * MINUTE)).toBeNull();
    });

    it('filters by team or channel words and by live showings', () => {
        const games = [
            match('a', [show(0, 100)]),
            match('b', [show(0, 100, { channel: 'Arena Two' })], {
                title: 'Ёлка United - Harbour',
                state: 'replay',
                variants: ['Yolka Utd - Harbour FC'],
            }),
            match(
                'c',
                [
                    show(0, 100, {
                        options: [option({ name: 'My Sports HD' })],
                    }),
                ],
                { title: 'East - West', state: 'likelyLive' }
            ),
        ];
        const ids = (filters: Parameters<typeof filterSportsMatches>[1]) =>
            filterSportsMatches(games, filters, '', 50 * MINUTE).map(
                (item) => item.id
            );
        const all = { query: '' } as const;
        expect(ids(all)).toEqual(['a', 'b', 'c']);
        expect(ids({ ...all, query: '  елка  harbour ' })).toEqual(['b']);
        expect(ids({ ...all, query: 'yolka' })).toEqual(['b']);
        expect(ids({ ...all, query: 'arena' })).toEqual(['b']);
        // The user's own channel name finds the match too.
        expect(ids({ ...all, query: 'my sports' })).toEqual(['c']);
        expect(ids({ ...all, air: 'live' })).toEqual(['a', 'c']);
        expect(ids({ ...all, air: 'replay' })).toEqual(['b']);
        expect(ids({ ...all, query: 'nobody' })).toEqual([]);
    });

    it('speaks about the showing that is on, else the next, else the last', () => {
        const live = show(0, 100, {
            evidence: { state: 'live', reason: 'title' },
        });
        const replay = show(200, 300, {
            evidence: { state: 'replay', reason: 'title' },
            options: [option({ name: 'Sample Sport 2', itemId: '202' })],
        });
        const game = match('a', [live, replay]);
        expect(sportsFocus(game, '', 50 * MINUTE).state).toBe('live');
        // The live show is over: tonight's replay is what is left to watch.
        expect(sportsFocus(game, '', 150 * MINUTE).state).toBe('replay');
        expect(sportsFocus(game, '', 500 * MINUTE).state).toBe('replay');
        // Live follows the focus, not the match as a whole.
        expect(
            filterSportsMatches(
                [game],
                { query: '', air: 'live' },
                '',
                150 * MINUTE
            )
        ).toEqual([]);
        const [later] = sportsSections([game], '', 150 * MINUTE);
        expect(later.timing).toBe('later');
        expect(later.rows[0].startMs).toBe(200 * MINUTE);
        expect(later.rows[0].channels).toEqual(['Sample Sport 2']);
        // A match on none of the user's channels names the guide's channels.
        const away = match('b', [
            show(0, 100, { channel: 'Guide Only', options: [] }),
        ]);
        expect(sportsChannels(sportsFocus(away, '', 0), '')).toEqual([
            'Guide Only',
        ]);
    });

    it('counts sports and orders sections by the clock', () => {
        const games = [
            match('late', [show(300, 400)]),
            match('early', [show(200, 260)], { sport: 'tennis' }),
            match('on', [show(0, 100)]),
            match('done', [show(-200, -100)]),
            match('away', [show(0, 100, { options: [] })]),
        ];
        expect(sportsCounts(games)).toEqual([
            { sport: 'soccer', count: 4 },
            { sport: 'tennis', count: 1 },
        ]);
        const sections = sportsSections(games, '', 50 * MINUTE);
        expect(sections.map((section) => section.timing)).toEqual([
            'now',
            'later',
            'past',
            'none',
        ]);
        expect(sections[1].rows.map((row) => row.match.id)).toEqual([
            'early',
            'late',
        ]);
        expect(sections[0].rows[0].playable?.option.itemId).toBe('101');
        // Only a match that is on now carries something to start.
        expect(sections[1].rows[0].playable).toBeNull();
    });

    const derby = () =>
        match('derby', [show(200, 300)], {
            title: 'Port Vega — Rif United',
            sides: [
                { key: 'Q1', name: 'Port Vega' },
                { key: 'Q2', name: 'Rif United' },
            ],
            league: { key: 'L1', name: 'Harbour League' },
            known: true,
        });
    const none: SportsFollows = { teams: [], leagues: [], pins: [] };

    it("knows the viewer's own matches by team, league or pin", () => {
        const game = derby();
        expect(isSportsMine(game, none)).toBe(false);
        expect(isSportsMine(game, { ...none, teams: ['Q2'] })).toBe(true);
        expect(isSportsMine(game, { ...none, leagues: ['L1'] })).toBe(true);
        expect(isSportsMine(game, { ...none, teams: ['Q9'] })).toBe(false);
        // A pin names the sides and the day, so it survives a guide refresh.
        expect(sportsPinKey(game)).toBe('Q1/Q2@1970-01-01');
        expect(
            sportsPinKey({
                ...game,
                id: 'other',
                sides: [...(game.sides ?? [])].reverse(),
            })
        ).toBe(sportsPinKey(game));
        expect(
            isSportsMine(game, { ...none, pins: [sportsPinKey(game)] })
        ).toBe(true);
        expect(sportsPinKey(match('plain', [show(0, 100)]))).toBe('plain');
        expect(toggleSportsKey(['a'], 'b')).toEqual(['a', 'b']);
        expect(toggleSportsKey(['a', 'b'], 'a')).toEqual(['b']);
    });

    it('lists own matches first, once, and counts leagues', () => {
        const games = [match('on', [show(0, 100)]), derby()];
        const follows = { ...none, teams: ['Q1'] };
        const sections = sportsSections(games, '', 50 * MINUTE, follows);
        expect(sections.map((s) => [s.timing, s.rows.length])).toEqual([
            ['mine', 1],
            ['now', 1],
        ]);
        expect(sections[0].rows[0].mine).toBe(true);
        // Over is over: a followed match that ended is not pushed to the top.
        expect(
            sportsSections(games, '', 400 * MINUTE, follows).map(
                (s) => s.timing
            )
        ).toEqual(['past']);
        expect(sportsLeagues(games)).toEqual([
            { key: 'L1', name: 'Harbour League', count: 1 },
        ]);
        expect(
            filterSportsMatches(
                games,
                { query: '', mineOnly: true },
                '',
                0,
                follows
            ).map((m) => m.id)
        ).toEqual(['derby']);
        expect(
            filterSportsMatches(games, {
                query: 'harbour league',
            })
        ).toHaveLength(1);
    });

    it('maps engine ids to translation keys', () => {
        expect(
            (
                [
                    'live',
                    'likelyLive',
                    'replay',
                    'likelyReplay',
                    'unknown',
                ] as const
            ).map(sportsStateWord)
        ).toEqual(['live', 'live', 'replay', 'replay', 'unknown']);
        expect(sportsSentence('Probably live', 'Why')).toBe(
            'Probably live. Why'
        );
        expect(sportsSentence('Live or replay?', 'Why')).toBe(
            'Live or replay? Why'
        );
        expect(sportsKey('likelyLive')).toBe('LIKELY_LIVE');
        expect(sportsSportKey('tableTennis')).toBe('TABLE_TENNIS');
        expect(sportsSportKey('curling')).toBe('OTHER');
        expect([-1, 0, 1].map(sportsDayKey)).toEqual([
            'YESTERDAY',
            'TODAY',
            'TOMORROW',
        ]);
        expect(sportsReasonKey({ state: 'live', reason: 'title' })).toBe(
            'MARKED_LIVE'
        );
        expect(sportsReasonKey({ state: 'replay', reason: 'category' })).toBe(
            'MARKED_REPLAY'
        );
        expect(
            sportsReasonKey({ state: 'likelyReplay', reason: 'repeatRun' })
        ).toBe('SHOWN_BEFORE');
        expect(
            sportsReasonKey({ state: 'unknown', reason: 'not-a-reason' })
        ).toBe('INSUFFICIENT');
    });
});

describe('SportsViewComponent', () => {
    function setup(
        data: SportsGuideResponse | null,
        state: SportsViewState = 'ready',
        nowMin = 50,
        memory: SportsViewMemory | null = null
    ) {
        TestBed.configureTestingModule({
            imports: [SportsViewComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SportsViewComponent);
        fixture.componentRef.setInput('state', state);
        fixture.componentRef.setInput('guide', data);
        fixture.componentRef.setInput('memory', memory);
        fixture.componentRef.setInput('nowMs', nowMin * MINUTE);
        fixture.componentRef.setInput('playlists', [
            { id: 'p1', name: 'Home list' },
        ]);
        fixture.detectChanges();
        const root: HTMLElement = fixture.nativeElement;
        const find = (id: string) =>
            root.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
        const all = (id: string) => [
            ...root.querySelectorAll<HTMLElement>(`[data-test-id="${id}"]`),
        ];
        return { fixture, root, find, all };
    }

    const games = () => [
        match('on', [show(0, 100)]),
        match('later', [show(200, 300)], {
            title: 'Harbour - Ridge',
            sport: 'tennis',
            watch: 'unknown',
            state: 'unknown',
        }),
    ];
    /** Menu items live in an overlay, outside the component's element. */
    const inMenu = (id: string) =>
        document.querySelector<HTMLElement>(`[data-test-id="${id}"]`);

    it('switches the list between all, live and replays', () => {
        const replay = match(
            'rerun',
            [
                show(200, 300, {
                    evidence: { state: 'replay', reason: 'title' },
                }),
            ],
            { title: 'East - West', state: 'replay' }
        );
        const { fixture, find, all, root } = setup(guide([...games(), replay]));
        const view = fixture.componentInstance;
        // The experiment's badge is gone from the title.
        expect(root.querySelector('.sports__lab')).toBeNull();
        expect(view.airCounts()).toEqual({ all: 3, live: 1, replay: 1 });
        expect(find('sports-air-all')?.getAttribute('aria-pressed')).toBe(
            'true'
        );
        expect(find('sports-air-unclear')).toBeNull();

        find('sports-air-replay')?.click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);
        expect(root.textContent).toContain('East - West');
        // The counts do not follow the switch itself.
        expect(view.airCounts()).toEqual({ all: 3, live: 1, replay: 1 });
        // A game the guide cannot tell apart is on neither side.
        expect(view.unclear()).toBe(1);
        find('sports-air-unclear')?.click();
        fixture.detectChanges();
        expect(view.air()).toBe('');
        expect(all('sports-match')).toHaveLength(3);

        // A side that became empty keeps the switch next to "no results".
        view.air.set('replay');
        fixture.componentRef.setInput('guide', guide(games()));
        fixture.detectChanges();
        expect(
            find('sports-no-results')?.querySelector('img')?.getAttribute('src')
        ).toBe('assets/images/mascot/no-results.webp');
        find('sports-air-all')?.click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(2);

        // A part of the day is counted by the worker.
        fixture.componentRef.setInput(
            'guide',
            guide(games(), {
                facets: {
                    scopedCount: 500,
                    sports: [],
                    leagues: [],
                    air: { all: 500, live: 0, replay: 80 },
                },
            })
        );
        fixture.detectChanges();
        expect(find('sports-air-replay')?.textContent).toContain('80');
        // Nothing live: that side cannot be chosen.
        expect(
            (find('sports-air-live') as HTMLButtonElement | null)?.disabled
        ).toBe(true);
    });

    it('picks up the filters and the match of the last visit', () => {
        const memory = {
            sport: '',
            league: '',
            air: '' as const,
            mineOnly: false,
            opened: [],
            details: false,
            selectedId: null,
            scrollTop: 0,
        };
        TestBed.configureTestingModule({
            imports: [SportsViewComponent, TranslateModule.forRoot()],
        });
        const visit = () => {
            const fixture = TestBed.createComponent(SportsViewComponent);
            fixture.componentRef.setInput('state', 'ready');
            fixture.componentRef.setInput('guide', guide(games()));
            fixture.componentRef.setInput('nowMs', 50 * MINUTE);
            fixture.componentRef.setInput('memory', memory);
            fixture.detectChanges();
            return fixture;
        };
        const first = visit();
        const view = first.componentInstance;
        view.sport.set('tennis');
        view.select(games()[1]);
        first.detectChanges();
        first.nativeElement
            .querySelector('[data-test-id="sports-list"]')
            .dispatchEvent(new Event('scroll'));
        expect(memory).toMatchObject({ sport: 'tennis', selectedId: 'later' });
        first.destroy();

        const second = visit();
        expect(second.componentInstance.sport()).toBe('tennis');
        expect(second.componentInstance.selectedId()).toBe('later');
        expect(
            second.nativeElement.querySelectorAll(
                '[data-test-id="sports-match"]'
            )
        ).toHaveLength(1);
    });

    it('puts the list back only once it is there', async () => {
        const calls: { on: unknown; to: unknown }[] = [];
        const list = Element.prototype as { scrollTo: unknown };
        const original = list.scrollTo;
        list.scrollTo = function (this: unknown, to: unknown) {
            calls.push({ on: this, to });
        };
        try {
            const page = setup(null, 'loading', 50, {
                sport: '',
                league: '',
                air: '',
                mineOnly: false,
                opened: [],
                details: false,
                selectedId: null,
                scrollTop: 40,
            });
            await page.fixture.whenStable();
            expect(calls).toHaveLength(0);
            page.fixture.componentRef.setInput('guide', guide(games()));
            page.fixture.componentRef.setInput('state', 'ready');
            page.fixture.detectChanges();
            await page.fixture.whenStable();
            expect(calls).toHaveLength(1);
            expect(calls[0].to).toEqual({ top: 40 });
            expect(calls[0].on).toBe(page.find('sports-list'));
        } finally {
            list.scrollTo = original;
        }
    });

    it('shows a state for each way of having nothing', () => {
        expect(setup(null, 'loading').find('sports-loading')).not.toBeNull();
        TestBed.resetTestingModule();
        expect(setup(null, 'off').find('sports-epg-off')).not.toBeNull();
        TestBed.resetTestingModule();
        const unavailable = setup(null, 'unavailable');
        expect(unavailable.root.textContent).toContain('SPORTS.UNAVAILABLE');
        // Nothing to pick a day for without a programme database.
        expect(unavailable.find('sports-day-0')).toBeNull();
        TestBed.resetTestingModule();
        expect(setup(null, 'error').root.textContent).toContain('SPORTS.ERROR');
        TestBed.resetTestingModule();
        const noGuide = setup(guide([], { rows: 0 })).find('sports-no-guide');
        expect(noGuide?.querySelector('img')?.getAttribute('src')).toBe(
            'assets/images/mascot/sports.webp'
        );
        TestBed.resetTestingModule();
        expect(setup(guide([])).find('sports-no-matches')).not.toBeNull();
    });

    it('lists matches by section and opens the first one', () => {
        const { all, find, root } = setup(guide(games()));
        expect(all('sports-match')).toHaveLength(2);
        expect(root.textContent).toContain('SPORTS.SECTION.NOW');
        expect(root.textContent).toContain('SPORTS.SECTION.LATER');
        expect(find('sports-detail-title')?.textContent).toContain(
            'North City - South Town'
        );
        // Only the match that is on now can be started from the list.
        expect(all('sports-watch-row')).toHaveLength(1);
    });

    it('asks to start the exact channel of a show that is on now', () => {
        const { fixture, find } = setup(guide(games()));
        const requests: SportsWatchRequest[] = [];
        fixture.componentInstance.watch.subscribe((request) =>
            requests.push(request)
        );
        find('sports-watch-row')?.click();
        find('sports-watch-show')?.click();
        expect(requests).toHaveLength(2);
        expect(requests[0]).toEqual({
            option: option(),
            title: 'North City - South Town',
        });
        expect(requests[1]).toEqual(requests[0]);
    });

    it('names the channel in the row and shows the guide line under it', () => {
        const game = match('a', [
            show(0, 100, {
                title: 'Football. LIVE. North City v South Town',
                options: [
                    option(),
                    option({ name: 'Sample Sport 4K', itemId: '102' }),
                ],
            }),
        ]);
        const { find, all, root } = setup(guide([game]));
        expect(find('sports-match')?.textContent).toContain(
            'Sample Sport 1 +1'
        );
        expect(root.textContent).not.toContain('SPORTS.SHOWINGS');
        expect(all('sports-show')).toHaveLength(2);
        expect(find('sports-guide-line')?.textContent).toContain(
            'Football. LIVE. North City v South Town'
        );
        expect(find('sports-detail-status')?.textContent).toContain(
            'SPORTS.STATE.LIVE'
        );
        expect(
            find('sports-detail-status')?.querySelector('[role="progressbar"]')
        ).not.toBeNull();
    });

    it('marks the channel in the mini player window, and stops that one', () => {
        const second = option({ itemId: 'other', name: 'Arena Extra' });
        const game = match('a', [
            show(0, 100, { options: [option(), second] }),
        ]);
        const { fixture, find, all, root } = setup(guide([game]));
        const requests: SportsWatchRequest[] = [];
        fixture.componentInstance.watch.subscribe((request) =>
            requests.push(request)
        );
        expect(root.textContent).not.toContain('equalizer');
        fixture.componentRef.setInput('playing', sportsChannelKey(second));
        fixture.detectChanges();
        const pressed = all('sports-watch-show').map((button) =>
            button.getAttribute('aria-pressed')
        );
        expect(pressed.sort()).toEqual(['false', 'true']);
        // The row stands for the match: its button is about what plays.
        const row = find('sports-watch-row');
        expect(row?.textContent).toContain('equalizer');
        row?.click();
        expect(requests[0].option).toEqual(second);
    });

    it('offers no start for a name hint and says the binding is weak', () => {
        const hinted = match('a', [
            show(0, 100, { options: [option({ via: 'name' })] }),
        ]);
        const { all, root } = setup(guide([hinted]));
        expect(all('sports-watch-show')).toHaveLength(0);
        expect(all('sports-watch-row')).toHaveLength(0);
        expect(root.textContent).toContain('SPORTS.NAME_ONLY');
    });

    it('keeps the rest of the guide in one line each', () => {
        const game = match('a', [
            show(0, 100),
            show(0, 100, { channel: 'Guide Only', options: [] }),
            show(200, 300, {
                evidence: { state: 'likelyReplay', reason: 'repeatRun' },
            }),
        ]);
        // Both first shows air together: one showing.
        game.showings = [
            {
                ...game.showings[0],
                shows: game.showings.slice(0, 2).map((s) => s.shows[0]),
            },
            game.showings[2],
        ];
        const { find, all } = setup(guide([game]));
        expect(all('sports-show')).toHaveLength(1);
        expect(find('sports-elsewhere')?.textContent).toContain('Guide Only');
        expect(all('sports-showing')).toHaveLength(1);
        expect(find('sports-showing')?.textContent).toContain(
            'SPORTS.STATE.REPLAY'
        );
        // A match on no channel of the user's lists the guide's channels.
        TestBed.resetTestingModule();
        const away = setup(
            guide([
                match('b', [
                    show(0, 100, { channel: 'Guide Only', options: [] }),
                ]),
            ])
        );
        expect(away.find('sports-not-in-playlists')).not.toBeNull();
        expect(away.find('sports-show')?.textContent).toContain('Guide Only');
        expect(away.all('sports-watch-show')).toHaveLength(0);
    });

    it('folds what is over or not on the user channels', () => {
        const list = [
            ...games(),
            match('done', [show(-200, -100)], { title: 'Old - Gone' }),
            match('away', [show(0, 100, { options: [] })], {
                title: 'Far - Away',
            }),
        ];
        const { fixture, find, all } = setup(guide(list));
        expect(all('sports-match')).toHaveLength(2);
        find('sports-fold-past')?.click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(3);
        expect(find('sports-fold-past')).toBeNull();
        // A search looks everywhere.
        fixture.componentRef.setInput('query', 'far');
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);
        expect(find('sports-detail-title')?.textContent).toContain(
            'Far - Away'
        );
        // Nothing but finished matches: they are the list.
        TestBed.resetTestingModule();
        const over = setup(guide([list[2]]));
        expect(over.all('sports-match')).toHaveLength(1);
        expect(over.find('sports-fold-past')).toBeNull();
    });

    it('filters by search, sport and live and recovers from no results', () => {
        const { fixture, find, all } = setup(guide(games()));
        const view = fixture.componentInstance;
        // The term comes from the workspace header's search box.
        expect(find('sports-search')).toBeNull();
        fixture.componentRef.setInput('query', 'harbour');
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);
        expect(find('sports-detail-title')?.textContent).toContain(
            'Harbour - Ridge'
        );

        fixture.componentRef.setInput('query', '');
        fixture.detectChanges();
        find('sports-sport')?.click();
        fixture.detectChanges();
        inMenu('sports-sport-tennis')?.click();
        fixture.detectChanges();
        expect(view.sport()).toBe('tennis');
        expect(all('sports-match')).toHaveLength(1);

        // Nothing live in tennis: that side cannot be clicked.
        find('sports-air-live')?.click();
        fixture.detectChanges();
        expect(view.air()).toBe('');
        // The chosen sport left the data: the filter must not stay stuck.
        view.air.set('live');
        fixture.detectChanges();
        expect(view.sport()).toBe('');
        expect(all('sports-match')).toHaveLength(1);

        fixture.componentRef.setInput('query', 'nobody');
        fixture.detectChanges();
        expect(find('sports-no-results')).not.toBeNull();
        // The owner holds the term: resetting asks it to drop it.
        let cleared = 0;
        view.queryCleared.subscribe(() => cleared++);
        view.resetFilters();
        expect(cleared).toBe(1);
        fixture.componentRef.setInput('query', '');
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(2);
    });

    it('turns into placeholders while another day loads', () => {
        const { fixture, find, all } = setup(guide(games()));
        expect(find('sports-loading')).toBeNull();
        fixture.componentRef.setInput('refreshing', true);
        fixture.detectChanges();
        expect(find('sports-loading')?.getAttribute('aria-busy')).toBe('true');
        expect(all('sports-match')).toHaveLength(0);
        // The day can still be changed while it loads.
        expect(find('sports-day-1')).not.toBeNull();
        fixture.componentRef.setInput('refreshing', false);
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(2);
    });

    it('reports day, playlist, selection and refresh choices to its owner', () => {
        const { fixture, find } = setup(
            guide(games(), { confirmedCount: 2, allCount: 5 })
        );
        const view = fixture.componentInstance;
        fixture.componentRef.setInput('playlists', [
            { id: 'p1', name: 'Home list' },
            { id: 'p2', name: 'Second list' },
        ]);
        fixture.detectChanges();
        const seen: unknown[] = [];
        view.dayChanged.subscribe((value) => seen.push(['day', value]));
        view.playlistChanged.subscribe((value) => seen.push(['list', value]));
        view.selectionChanged.subscribe((value) => seen.push(['pick', value]));
        view.refresh.subscribe(() => seen.push(['refresh']));

        find('sports-day-1')?.click();
        find('sports-more')?.click();
        fixture.detectChanges();
        inMenu('sports-playlist')?.click();
        find('sports-selection')?.click();
        find('sports-more')?.click();
        fixture.detectChanges();
        inMenu('sports-refresh')?.click();

        expect(seen).toEqual([
            ['day', 1],
            ['list', 'p1'],
            ['pick', 'all'],
            ['refresh'],
        ]);
        expect(find('sports-selection')?.textContent).toContain('3');
    });

    it('keeps the reasoning behind the info button', () => {
        const disputed = match(
            'a',
            [
                show(0, 100, {
                    inferredStop: true,
                    evidence: {
                        state: 'likelyLive',
                        reason: 'earlierLive',
                        atMs: -60 * MINUTE,
                        channel: 'Arena Two',
                    },
                }),
            ],
            {
                state: 'likelyLive',
                evidence: { state: 'likelyLive', reason: 'laterKickoff' },
                dispute: {
                    atMs: 0,
                    startMs: -120 * MINUTE,
                    stopMs: 0,
                    channels: ['Arena Two'],
                },
                variants: ['N. City v S. Town'],
            }
        );
        const { fixture, find, root } = setup(
            guide([disputed], { selection: 'all', confirmedCount: 0 })
        );
        expect(find('sports-widened')).not.toBeNull();
        // A disputed start decides whether the viewer is on time: always on.
        expect(find('sports-dispute')).not.toBeNull();
        expect(find('sports-detail-why')).toBeNull();
        expect(root.textContent).not.toContain('SPORTS.REASON.EARLIER_LIVE');
        expect(root.textContent).not.toContain('SPORTS.INFERRED_STOP');
        expect(root.textContent).not.toContain('SPORTS.BINDING.ID');

        find('sports-details-toggle')?.click();
        fixture.detectChanges();
        expect(find('sports-detail-why')?.textContent).toContain(
            'SPORTS.REASON.TIME_DISPUTE'
        );
        expect(root.textContent).toContain('SPORTS.REASON.EARLIER_LIVE');
        expect(root.textContent).toContain('Arena Two');
        expect(root.textContent).toContain('SPORTS.INFERRED_STOP');
        expect(root.textContent).toContain('SPORTS.BINDING.ID');
        expect(root.textContent).toContain('N. City v S. Town');
    });

    it('asks for the guide entry of a channel line', () => {
        const { fixture, find } = setup(guide(games()));
        const asked: SportsProgrammeRequest[] = [];
        fixture.componentInstance.programme.subscribe((request) =>
            asked.push(request)
        );
        find('sports-programme')?.click();
        expect(asked).toHaveLength(1);
        expect(asked[0].channel).toBe('Sample Sport 1');
        expect(asked[0].show.title).toBe('Football. North City - South Town');
        // The line is on now on an exact channel: the dialog may start it.
        expect(asked[0].option).toEqual(option());
    });

    const known = () => [
        match('on', [show(0, 100)]),
        match(
            'derby',
            [
                show(40, 190),
                show(70, 190, { channel: 'Sample Sport 2', options: [] }),
            ],
            {
                title: 'Port Vega — Rif United',
                startMs: 70 * MINUTE,
                sides: [
                    { key: 'Q1', name: 'Port Vega' },
                    { key: 'Q2', name: 'Rif United' },
                ],
                league: { key: 'L1', name: 'Harbour League' },
                known: true,
            }
        ),
        match('cup', [show(300, 400)], {
            title: 'Caluna — Norland',
            league: { key: 'L2', name: 'Lowland League' },
        }),
    ];

    it('filters by league and names the league in the row and the pane', () => {
        const { fixture, find, all } = setup(guide(known()));
        expect(all('sports-match')[1].textContent).toContain('Harbour League');
        find('sports-league')?.click();
        fixture.detectChanges();
        const items = [
            ...document.querySelectorAll<HTMLElement>(
                '[data-test-id="sports-league-item"]'
            ),
        ];
        expect(items).toHaveLength(2);
        expect(items[0].textContent).toContain('Harbour League · 1');
        expect(items[1].textContent).toContain('Lowland League · 1');
        items[0].click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);
        expect(find('sports-detail-league')?.textContent).toBe(
            'Harbour League'
        );
        expect(find('sports-league')?.textContent).toContain('Harbour League');
    });

    it('opens the channel of a show that has not started yet', () => {
        const { fixture, find, all } = setup(
            guide([match('later', [show(200, 300)])])
        );
        const requests: SportsWatchRequest[] = [];
        fixture.componentInstance.watch.subscribe((request) =>
            requests.push(request)
        );
        // Not a "watch the match" start: neither the row nor the pane says so.
        expect(find('sports-watch-row')).toBeNull();
        expect(find('sports-watch-show')).toBeNull();
        find('sports-open-channel')?.click();
        expect(requests).toEqual([
            { option: option(), title: 'North City - South Town' },
        ]);
        // Every section count is the shared badge.
        expect(all('sports-match')).toHaveLength(1);
        expect(
            fixture.nativeElement.querySelector('.app-count-badge')?.textContent
        ).toContain('1');
    });

    it('follows teams and leagues and pins a match through its owner', () => {
        const { fixture, find, all } = setup(guide(known()));
        const changes: SportsFollows[] = [];
        fixture.componentInstance.followsChanged.subscribe((next) =>
            changes.push(next)
        );
        // Nothing followed yet: no filter chip, no marks.
        expect(find('sports-mine-only')).toBeNull();
        expect(all('sports-mine-mark')).toHaveLength(0);

        all('sports-match')[1].click();
        fixture.detectChanges();
        all('sports-follow-team')[0].click();
        find('sports-follow-league')?.click();
        find('sports-pin')?.click();
        expect(changes).toEqual([
            { teams: ['Q1'], leagues: [], pins: [] },
            { teams: [], leagues: ['L1'], pins: [] },
            { teams: [], leagues: [], pins: ['Q1/Q2@1970-01-01'] },
        ]);

        fixture.componentRef.setInput('follows', changes[0]);
        fixture.detectChanges();
        expect(all('sports-mine-mark')).toHaveLength(1);
        expect(all('sports-match')[0].textContent).toContain('Port Vega');
        expect(all('sports-follow-team')[0].getAttribute('aria-pressed')).toBe(
            'true'
        );
        find('sports-mine-only')?.click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);

        // The last follow is gone: the filter must not hide everything.
        fixture.componentRef.setInput('follows', {
            teams: [],
            leagues: [],
            pins: [],
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.mineOnly()).toBe(false);
        expect(all('sports-match')).toHaveLength(3);
    });

    it('names the kick-off and flags the channel that opens with a studio', () => {
        const { fixture, find, all } = setup(guide(known()));
        all('sports-match')[1].click();
        fixture.detectChanges();
        // The own channel lists :40, the match itself starts at :10.
        expect(all('sports-match')[1].textContent).toMatch(/^\s*\d{2}:10/);
        expect(
            find('sports-detail')?.querySelector('.detail__when')?.textContent
        ).toMatch(/^\d{2}:10/);
        expect(find('sports-early')?.textContent).toMatch(/\d{2}:40/);
        find('sports-details-toggle')?.click();
        fixture.detectChanges();
        expect(find('sports-dictionary')).not.toBeNull();
    });

    it('shows the clock in 24 hours whatever the language', () => {
        const evening = match('a', [show(20 * 60 + 45, 22 * 60 + 45)]);
        const { find } = setup(guide([evening]), 'ready', 21 * 60);
        const offsetMin = new Date(0).getTimezoneOffset();
        const label = find('sports-match')?.textContent ?? '';
        expect(label).not.toMatch(/AM|PM/);
        expect(label.trim()).toMatch(
            offsetMin === 0 ? /^20:45/ : /^\d{2}:\d{2}/
        );
    });

    it('renders guide text as text', () => {
        const hostile = match('a', [show(0, 100)], {
            title: '<img src=x onerror=alert(1)> - South Town',
        });
        const { root, find } = setup(guide([hostile]));
        expect(root.querySelector('img')).toBeNull();
        expect(find('sports-detail-title')?.textContent).toContain('<img');
    });
});
