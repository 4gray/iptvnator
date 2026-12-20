import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type {
    SportsBroadcastState,
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideResponse,
    SportsGuideShow,
} from '@iptvnator/shared/interfaces';
import {
    SportsViewComponent,
    type SportsViewState,
    type SportsWatchRequest,
} from './sports-view.component';
import {
    filterSportsMatches,
    sportsCounts,
    sportsDayKey,
    sportsKey,
    sportsPlayable,
    sportsReasonKey,
    sportsSections,
    sportsSportKey,
    sportsTiming,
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

    it('filters by team words, category and own channels', () => {
        const games = [
            match('a', [show(0, 100)]),
            match('b', [show(0, 100, { channel: 'Arena Two' })], {
                title: 'Ёлка United - Harbour',
                watch: 'replay',
                variants: ['Yolka Utd - Harbour FC'],
            }),
            match('c', [show(0, 100)], {
                title: 'East - West',
                watch: 'unmatched',
            }),
        ];
        const ids = (filters: Parameters<typeof filterSportsMatches>[1]) =>
            filterSportsMatches(games, filters).map((item) => item.id);
        const all = { query: '', category: 'all', mineOnly: false } as const;
        expect(ids(all)).toEqual(['a', 'b', 'c']);
        expect(ids({ ...all, query: '  елка  harbour ' })).toEqual(['b']);
        expect(ids({ ...all, query: 'yolka' })).toEqual(['b']);
        expect(ids({ ...all, query: 'arena' })).toEqual(['b']);
        expect(ids({ ...all, category: 'replay' })).toEqual(['b']);
        expect(ids({ ...all, mineOnly: true })).toEqual(['a', 'b']);
        expect(ids({ ...all, query: 'nobody' })).toEqual([]);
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

    it('maps engine ids to translation keys', () => {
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
        nowMin = 50
    ) {
        TestBed.configureTestingModule({
            imports: [SportsViewComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SportsViewComponent);
        fixture.componentRef.setInput('state', state);
        fixture.componentRef.setInput('guide', data);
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
        expect(
            setup(guide([], { rows: 0 })).find('sports-no-guide')
        ).not.toBeNull();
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
        find('sports-watch')?.click();
        expect(requests).toHaveLength(2);
        expect(requests[0]).toEqual({
            option: option(),
            title: 'North City - South Town',
        });
    });

    it('offers no start for a name hint and says the binding is weak', () => {
        const hinted = match('a', [
            show(0, 100, { options: [option({ via: 'name' })] }),
        ]);
        const { find, all, root } = setup(guide([hinted]));
        expect(find('sports-watch')).toBeNull();
        expect(all('sports-watch-show')).toHaveLength(0);
        expect(root.textContent).toContain('SPORTS.BINDING.NAME');
    });

    it('filters by search, sport and category and recovers from no results', () => {
        const { fixture, find, all } = setup(guide(games()));
        const view = fixture.componentInstance;
        const search = find('sports-search') as HTMLInputElement;
        search.value = 'harbour';
        search.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);
        expect(find('sports-detail-title')?.textContent).toContain(
            'Harbour - Ridge'
        );

        view.query.set('');
        fixture.detectChanges();
        find('sports-sport-tennis')?.click();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(1);

        // The chosen sport left the data: the filter must not stay stuck.
        find('sports-filter-live')?.click();
        fixture.detectChanges();
        expect(view.sport()).toBe('');
        expect(all('sports-match')).toHaveLength(1);

        view.query.set('nobody');
        fixture.detectChanges();
        expect(find('sports-no-results')).not.toBeNull();
        view.resetFilters();
        fixture.detectChanges();
        expect(all('sports-match')).toHaveLength(2);
    });

    it('reports day, playlist, selection and refresh choices to its owner', () => {
        const { fixture, find } = setup(
            guide(games(), { confirmedCount: 2, allCount: 5 })
        );
        const view = fixture.componentInstance;
        const seen: unknown[] = [];
        view.dayChanged.subscribe((value) => seen.push(['day', value]));
        view.playlistChanged.subscribe((value) => seen.push(['list', value]));
        view.selectionChanged.subscribe((value) => seen.push(['pick', value]));
        view.remainingChanged.subscribe((value) => seen.push(['left', value]));
        view.refresh.subscribe(() => seen.push(['refresh']));

        find('sports-day-1')?.click();
        const list = find('sports-playlist') as HTMLSelectElement;
        list.value = 'p1';
        list.dispatchEvent(new Event('change'));
        find('sports-selection')?.click();
        find('sports-remaining-only')?.click();
        find('sports-refresh')?.click();

        expect(seen).toEqual([
            ['day', 1],
            ['list', 'p1'],
            ['pick', 'all'],
            ['left', true],
            ['refresh'],
        ]);
    });

    it('explains a widened selection, a dispute and a guessed end time', () => {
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
        const { find, root } = setup(
            guide([disputed], { selection: 'all', confirmedCount: 0 })
        );
        expect(find('sports-widened')).not.toBeNull();
        expect(find('sports-dispute')).not.toBeNull();
        expect(find('sports-detail-why')?.textContent).toContain(
            'SPORTS.REASON.TIME_DISPUTE'
        );
        expect(root.textContent).toContain('SPORTS.REASON.EARLIER_LIVE');
        expect(root.textContent).toContain('Arena Two');
        expect(root.textContent).toContain('SPORTS.INFERRED_STOP');
        expect(root.textContent).toContain('N. City v S. Town');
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
