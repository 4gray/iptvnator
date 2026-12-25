import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    SportsGuideService,
    type SportsGuideQuery,
    type SportsGuideResult,
} from '@iptvnator/services/sports';
import type {
    SportsFollows,
    SportsGuideResponse,
} from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import {
    MiniPlayerPreviewService,
    previewChannelKey,
} from '@iptvnator/ui/playback/mini-player-preview';
import { SportsRouteComponent } from './sports-route.component';

// Synthetic sources and guide data only.
function answer(
    overrides: Partial<SportsGuideResponse> = {}
): SportsGuideResponse {
    return {
        rows: 10,
        guideSources: 1,
        guideChannels: 2,
        selection: 'confirmed',
        confirmedCount: 0,
        allCount: 0,
        playlists: [
            { id: 'm1', type: 'm3u', channels: 5, exact: 1, suggested: 0 },
            { id: 'x1', type: 'xtream', channels: 9, exact: 1, suggested: 0 },
            { id: 'empty', type: 'm3u', channels: 0, exact: 0, suggested: 0 },
        ],
        stalkerPlaylists: 1,
        matches: [],
        totals: { live: 0, replay: 0, unknown: 0, unmatched: 0 },
        truncated: false,
        ...overrides,
    };
}

const sportsKeyOf = (playlistId: string, itemId: string) =>
    previewChannelKey({ playlistId, itemId });

function setup(first: SportsGuideResult = { status: 'ok', guide: answer() }) {
    const offsetMinutes = signal(0);
    const lockVersion = signal(0);
    const follows = signal<SportsFollows>({
        teams: [],
        leagues: [],
        pins: [],
    });
    const load = jest
        .fn<Promise<SportsGuideResult>, [SportsGuideQuery]>()
        .mockResolvedValue(first);
    const openProgramme = jest.fn().mockReturnValue(of(undefined));
    const params = new BehaviorSubject(convertToParamMap({}));
    const preview = {
        playing: signal<string | null>(null),
        open: jest.fn().mockResolvedValue(true),
        stop: jest.fn(),
    };
    TestBed.configureTestingModule({
        imports: [SportsRouteComponent, TranslateModule.forRoot()],
        providers: [
            provideMockStore({
                selectors: [
                    {
                        selector: selectAllPlaylistsMeta,
                        value: [
                            { _id: 'm1', title: 'Home list' },
                            {
                                _id: 'x1',
                                title: 'Portal list',
                                serverUrl: 'https://portal.example.test',
                            },
                            { _id: 'empty', title: 'Empty list' },
                            { _id: 's1', macAddress: '00:1A:79:00:00:01' },
                        ],
                    },
                ],
            }),
            {
                provide: SportsGuideService,
                useValue: {
                    load,
                    offsetMinutes,
                    lockVersion,
                    epgEnabled: signal(true),
                    labEnabled: signal(true),
                    follows,
                    setFollows: (next: SportsFollows) => follows.set(next),
                },
            },
            {
                provide: Router,
                useValue: {
                    navigate: jest.fn().mockResolvedValue(true),
                    createUrlTree: (link: string[]) => link,
                    serializeUrl: (link: string[]) => link.join('/'),
                },
            },
            { provide: MiniPlayerPreviewService, useValue: preview },
            {
                provide: ActivatedRoute,
                useValue: { queryParamMap: params },
            },
            {
                provide: EpgProgrammeDialogService,
                useValue: { open: openProgramme },
            },
        ],
    });
    const fixture = TestBed.createComponent(SportsRouteComponent);
    const settle = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        await Promise.resolve();
        fixture.detectChanges();
    };
    return {
        fixture,
        route: fixture.componentInstance,
        load,
        settle,
        offsetMinutes,
        lockVersion,
        follows,
        openProgramme,
        navigate: TestBed.inject(Router).navigate as jest.Mock,
        params,
        preview,
    };
}

describe('SportsRouteComponent', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('loads today for every list and offers lists that have channels', async () => {
        const { route, load, settle } = setup();
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
        const query = load.mock.calls[0][0];
        expect(query).toMatchObject({
            playlistId: '',
            selection: 'confirmed',
            refresh: false,
            // Stalker portals and Xtream sources have no M3U groups to lock.
            m3uPlaylistIds: ['m1', 'empty'],
        });
        expect(new Date(query.fromMs).getHours()).toBe(0);
        expect(query.toMs).toBeGreaterThan(query.fromMs);
        expect(route.state()).toBe('ready');
        expect(route.playlists()).toEqual([
            { id: 'm1', name: 'Home list' },
            { id: 'x1', name: 'Portal list' },
        ]);
    });

    it('asks for names in the app language and stores what the viewer follows', async () => {
        const { fixture, load, settle, follows } = setup();
        TestBed.inject(TranslateService).use('ru');
        await settle();
        expect(load.mock.calls.at(-1)?.[0].locale).toBe('ru');

        const view = fixture.debugElement.children[0].componentInstance;
        view.followsChanged.emit({ teams: ['Q1'], leagues: [], pins: [] });
        expect(follows().teams).toEqual(['Q1']);
    });

    it('asks again when the day, list, offset or lock changes', async () => {
        const { route, load, settle, offsetMinutes, lockVersion } = setup();
        await settle();
        route.day.set(1);
        await settle();
        route.playlistId.set('x1');
        await settle();
        offsetMinutes.set(30);
        await settle();
        lockVersion.set(1);
        await settle();
        route.reload(true);
        await settle();
        expect(load).toHaveBeenCalledTimes(6);
        expect(load.mock.calls[1][0].fromMs).toBe(load.mock.calls[0][0].toMs);
        expect(load.mock.calls[2][0].playlistId).toBe('x1');
        expect(load.mock.calls.map(([query]) => query.refresh)).toEqual([
            false,
            false,
            false,
            false,
            false,
            true,
        ]);
    });

    it('drops a late answer to an older request', async () => {
        const { route, load, settle } = setup();
        let finishFirst!: (result: SportsGuideResult) => void;
        load.mockReturnValueOnce(
            new Promise<SportsGuideResult>((resolve) => (finishFirst = resolve))
        );
        await settle();
        route.day.set(1);
        await settle();
        expect(route.guide()?.rows).toBe(10);
        finishFirst({ status: 'ok', guide: answer({ rows: 999 }) });
        await settle();
        expect(route.guide()?.rows).toBe(10);
    });

    it('maps what the service could not do to a screen state', async () => {
        for (const [status, state] of [
            ['off', 'off'],
            ['unavailable', 'unavailable'],
            ['failed', 'error'],
        ] as const) {
            const { route, settle } = setup({ status });
            await settle();
            expect(route.state()).toBe(state);
            expect(route.guide()).toBeNull();
            TestBed.resetTestingModule();
        }
    });

    it('lets go of a chosen list that no longer has channels', async () => {
        const { route, load, settle } = setup();
        await settle();
        load.mockResolvedValue({
            status: 'ok',
            guide: answer({ playlists: [] }),
        });
        route.playlistId.set('m1');
        await settle();
        await settle();
        expect(route.playlistId()).toBe('');
    });

    it('tries a channel out in the window and keeps the list', async () => {
        const { fixture, route, settle, navigate, preview } = setup();
        await settle();
        const xtream = {
            option: {
                playlistId: 'x1',
                name: 'Sample Sport 1',
                via: 'id' as const,
                itemId: '101',
            },
            title: 'North City - South Town',
        };
        const m3u = {
            ...xtream,
            option: { ...xtream.option, playlistId: 'm1', itemId: 'c2' },
        };
        await route.watch(xtream);
        await route.watch(m3u);
        // A list the answer does not know cannot be opened.
        await route.watch({
            option: { playlistId: 'gone', name: '', via: 'id', itemId: '1' },
            title: '',
        });
        expect(navigate).not.toHaveBeenCalled();
        expect(preview.open).toHaveBeenCalledTimes(2);
        const [first, second] = preview.open.mock.calls;
        expect(first[0]).toEqual({
            playlistId: 'x1',
            itemId: '101',
            name: 'Sample Sport 1',
        });
        // Where a click on the window leads.
        expect(first[1].url).toBe('/workspace/xtreams/x1/live');
        expect(JSON.stringify(first[1].state)).toContain('101');
        expect(second[1]).toEqual({
            url: '/workspace/playlists/m1/all',
            state: { openM3uChannelId: 'c2' },
            resume: false,
        });
        // No stream address travels with either.
        expect(JSON.stringify(preview.open.mock.calls)).not.toContain('http');

        // Playing already: the same button stops it.
        preview.playing.set(sportsKeyOf('m1', 'c2'));
        fixture.detectChanges();
        route.toggle(m3u);
        expect(preview.stop).toHaveBeenCalledTimes(1);
        route.toggle(xtream);
        expect(preview.stop).toHaveBeenCalledTimes(1);
        expect(preview.open).toHaveBeenCalledTimes(3);
    });

    it('opens the page of a channel the window cannot play', async () => {
        const { route, settle, navigate, preview } = setup();
        await settle();
        preview.open.mockResolvedValue(false);
        await route.watch({
            option: {
                playlistId: 'm1',
                name: 'Sample Sport 2',
                via: 'manual',
                itemId: 'c2',
            },
            title: 'North City - South Town',
        });
        expect(navigate.mock.calls).toEqual([
            [
                ['/workspace', 'playlists', 'm1', 'all'],
                { state: { openM3uChannelId: 'c2' } },
            ],
        ]);
        route.openEpgSettings();
        expect(navigate).toHaveBeenLastCalledWith([
            '/workspace/settings',
            'epg',
        ]);
    });

    it('shows the guide entry in the programme dialog and starts it from there', async () => {
        const { route, settle, preview, openProgramme, offsetMinutes } =
            setup();
        offsetMinutes.set(60);
        await settle();
        const option = {
            playlistId: 'x1',
            name: 'Sample Sport 1',
            via: 'id',
            itemId: '101',
        } as const;
        const show = {
            channel: 'Guide Sport',
            source: 1,
            // Display time: the answer is already corrected by the offset.
            startMs: Date.UTC(2026, 0, 10, 20, 0),
            stopMs: Date.UTC(2026, 0, 10, 22, 0),
            title: 'Football. North City - South Town',
            description: 'Matchday 17.',
            options: [option],
        };
        route.showProgramme({ show, channel: 'Sample Sport 1', option: null });
        expect(openProgramme).toHaveBeenLastCalledWith({
            // The dialog adds the offset itself.
            start: '2026-01-10T19:00:00.000Z',
            stop: '2026-01-10T21:00:00.000Z',
            channel: 'Guide Sport',
            title: 'Football. North City - South Town',
            desc: 'Matchday 17.',
            category: null,
            channelName: 'Sample Sport 1',
            primaryAction: null,
        });
        expect(preview.open).not.toHaveBeenCalled();

        openProgramme.mockReturnValue(of('live'));
        route.showProgramme({ show, channel: 'Sample Sport 1', option });
        expect(openProgramme.mock.calls[1][0].primaryAction).toBe('live');
        expect(preview.open).toHaveBeenCalledTimes(1);
        expect(preview.open.mock.calls[0][0]).toMatchObject({ itemId: '101' });
        // Already in the window: "watch" must not stop it.
        preview.playing.set(sportsKeyOf('x1', '101'));
        route.showProgramme({ show, channel: 'Sample Sport 1', option });
        expect(preview.open).toHaveBeenCalledTimes(1);
        expect(preview.stop).not.toHaveBeenCalled();
    });

    it('filters by the header search term and clears it on request', async () => {
        const { fixture, route, navigate, params, settle } = setup();
        await settle();
        params.next(convertToParamMap({ q: 'harbour' }));
        fixture.detectChanges();
        expect(route.query()).toBe('harbour');
        route.clearQuery();
        expect(navigate).toHaveBeenCalledWith(
            [],
            expect.objectContaining({ queryParams: { q: null } })
        );
    });

    it('shows placeholders only for a reload that takes a while', async () => {
        jest.useFakeTimers();
        try {
            const { route, load, settle } = setup();
            await settle();
            let answer: (value: SportsGuideResult) => void = () => undefined;
            const first = await load.mock.results[0].value;
            load.mockReturnValueOnce(
                new Promise<SportsGuideResult>((resolve) => (answer = resolve))
            );
            route.day.set(1);
            await settle();
            expect(route.refreshing()).toBe(false);
            jest.advanceTimersByTime(200);
            expect(route.refreshing()).toBe(true);
            answer(first);
            await settle();
            expect(route.refreshing()).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('filters a day under the cap on screen without asking the worker again', async () => {
        const { fixture, load, params, settle } = setup();
        await settle();
        const view = fixture.debugElement.children[0].componentInstance;
        view.sport.set('hockey');
        view.air.set('live');
        params.next(convertToParamMap({ q: 'nightstar' }));
        await settle();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('asks the worker with active filters on a day over the cap', async () => {
        const { fixture, load, params, settle } = setup({
            status: 'ok',
            guide: answer({
                truncated: true,
                facets: {
                    scopedCount: 420,
                    sports: [
                        { sport: 'soccer', count: 410 },
                        { sport: 'hockey', count: 10 },
                    ],
                    leagues: [],
                    air: { all: 420, live: 30, replay: 300 },
                },
            }),
        });
        await settle();
        // The over-cap answer alone, with no filter set, asks nothing more.
        expect(load).toHaveBeenCalledTimes(1);

        const view = fixture.debugElement.children[0].componentInstance;
        view.sport.set('hockey');
        await settle();
        expect(load).toHaveBeenCalledTimes(2);
        expect(load.mock.calls[1][0]).toMatchObject({ sport: 'hockey' });

        view.sport.set('');
        params.next(convertToParamMap({ q: 'nightstar' }));
        await settle();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await settle();
        const last = load.mock.calls.at(-1)?.[0];
        expect(last).toMatchObject({ query: 'nightstar' });
        expect(last?.sport).toBeUndefined();
    });

    it('asks a cut day again each minute for live, replays and their counts', async () => {
        const facets = {
            scopedCount: 420,
            sports: [],
            leagues: [],
            air: { all: 420, live: 30, replay: 300 },
        };
        const { fixture, route, load, settle } = setup({
            status: 'ok',
            guide: answer({ truncated: true, facets }),
        });
        await settle();
        const view = fixture.debugElement.children[0].componentInstance;
        view.air.set('live');
        await settle();
        const asked = load.mock.calls.length;
        expect(load.mock.calls.at(-1)?.[0]).toMatchObject({ air: 'live' });

        // The same minute changes nothing; the next one asks again.
        const minute = Math.floor(route.nowMs() / 60_000);
        route.nowMs.set(minute * 60_000 + 59_000);
        await settle();
        expect(load).toHaveBeenCalledTimes(asked);
        route.nowMs.set((minute + 1) * 60_000);
        await settle();
        expect(load).toHaveBeenCalledTimes(asked + 1);

        // Under All the counts on the switch still follow the clock.
        view.air.set('');
        await settle();
        const after = load.mock.calls.length;
        route.nowMs.set((minute + 3) * 60_000);
        await settle();
        expect(load).toHaveBeenCalledTimes(after + 1);
        expect(load.mock.calls.at(-1)?.[0].air).toBeUndefined();
    });

    it('shows the last visit at once when the user comes back', async () => {
        const { fixture, route, load, settle } = setup({
            status: 'ok',
            guide: answer({
                truncated: true,
                facets: {
                    scopedCount: 420,
                    sports: [
                        { sport: 'soccer', count: 410 },
                        { sport: 'hockey', count: 10 },
                    ],
                    leagues: [],
                    air: { all: 420, live: 30, replay: 300 },
                },
            }),
        });
        await settle();
        route.day.set(1);
        await settle();
        const view = fixture.debugElement.children[0].componentInstance;
        view.air.set('live');
        view.sport.set('hockey');
        await settle();
        const shown = route.guide();
        fixture.destroy();

        // The worker takes its time: the screen must not wait for it.
        let finish: (result: SportsGuideResult) => void = () => undefined;
        load.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const again = TestBed.createComponent(SportsRouteComponent);
        again.detectChanges();
        await Promise.resolve();
        again.detectChanges();
        const back = again.componentInstance;
        expect(back.day()).toBe(1);
        expect(back.state()).toBe('ready');
        expect(back.guide()).toBe(shown);
        expect(back.refreshing()).toBe(false);
        expect(again.debugElement.children[0].componentInstance.air()).toBe(
            'live'
        );
        // Not reset while there was no answer to judge the sport by.
        expect(again.debugElement.children[0].componentInstance.sport()).toBe(
            'hockey'
        );
        // The fresh answer replaces the remembered one.
        // A capped or filtered answer always names its facets.
        const fresh = answer({ rows: 7, facets: shown?.facets });
        finish({ status: 'ok', guide: fresh });
        await again.whenStable();
        expect(back.guide()).toBe(fresh);

        // "Read the guide again" never shows a remembered answer.
        again.destroy();
        const forced = TestBed.createComponent(SportsRouteComponent);
        forced.detectChanges();
        forced.componentInstance.reload(true);
        forced.detectChanges();
        expect(load.mock.calls.at(-1)?.[0].refresh).toBe(true);
    });

    it('replaces placeholders with the remembered day', async () => {
        const { route, load, settle } = setup();
        await settle();
        const today = route.guide();
        load.mockReturnValue(new Promise(() => undefined));
        route.day.set(1);
        await settle();
        // The other day took long enough for the placeholders.
        route.refreshing.set(true);
        route.day.set(0);
        await settle();
        expect(route.guide()).toBe(today);
        expect(route.refreshing()).toBe(false);
    });
});
