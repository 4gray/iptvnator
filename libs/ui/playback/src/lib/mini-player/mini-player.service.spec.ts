import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { withStreamRenewal } from '@iptvnator/playback/data-access';
import { TestBed } from '@angular/core/testing';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationSkipped,
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    type ResolvedPortalPlayback,
    type EmbeddedMpvSession,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { EmbeddedMpvSessionHandover } from '../embedded-mpv-player/embedded-mpv-session-handover';
import {
    MiniPlayerService,
    resumeFromMiniPlayer,
    returnStateForMiniPlayer,
    type MiniPlayerOffer,
} from './mini-player.service';

const offer: MiniPlayerOffer = {
    playback: {
        streamUrl: 'http://provider.test/movie/1.mp4',
        title: 'Film',
    } as ResolvedPortalPlayback,
    isLive: false,
    position: 73,
};
const moviePage = '/workspace/xtreams/p1/vod/3/55';

describe('MiniPlayerService', () => {
    it('does not float a Stalker search result when leaving for the dashboard', async () => {
        const { service, router, leave } = setup();
        router.url = '/workspace/stalker/p1/search?q=example';
        const ready = () => true;
        service.pageStreamOpened(
            offer.playback.streamUrl,
            VideoPlayer.VideoJs,
            ready
        );
        await leave('/workspace/dashboard', offer, ready);
        expect(service.session()).toBeNull();
    });

    function setup(enabled = true) {
        const events = new Subject<RouterEvent>();
        const router = {
            events,
            url: moviePage,
            navigateByUrl: vi.fn(async () => true),
        };
        const miniPlayerEnabled = signal(enabled);
        const seriesAutoplay = signal(true);
        const locked = signal(false);
        const external = signal<unknown>(null);
        const nextEpisode = {
            next: vi.fn(async () => null as unknown),
            renew: vi.fn<() => Promise<ResolvedPortalPlayback>>(),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: router },
                {
                    provide: SettingsStore,
                    useValue: { miniPlayerEnabled, seriesAutoplay },
                },
                { provide: ParentalLockService, useValue: { active: locked } },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: external },
                },
            ],
        });
        const service = TestBed.inject(MiniPlayerService);
        service.loadNextEpisode = async () => nextEpisode as never;
        /** Leaves `router.url` for `to`, offering `leftWith` on the way. */
        const leave = async (
            to: string,
            leftWith: MiniPlayerOffer | null,
            ready?: () => boolean
        ) => {
            events.next(new NavigationStart(1, to));
            service.pageStreamClosed(leftWith, ready);
            router.url = to;
            events.next(new NavigationEnd(1, to, to));
            await Promise.resolve();
            await Promise.resolve();
        };
        return {
            service,
            router,
            events,
            miniPlayerEnabled,
            seriesAutoplay,
            locked,
            external,
            leave,
            nextEpisode,
        };
    }

    it('rejects a web player that stalled after its last playing report', async () => {
        const { service, events } = setup();
        const dashboard = '/workspace/dashboard';
        const ready = () => false;
        service.pageStreamOpened(
            offer.playback.streamUrl,
            VideoPlayer.VideoJs,
            ready
        );
        events.next(new NavigationStart(1, dashboard));
        service.pageStreamClosed(offer, ready);
        events.next(new NavigationEnd(1, dashboard, dashboard));
        await Promise.resolve();
        await Promise.resolve();
        expect(service.session()).toBeNull();
    });

    it('renews a single-use link with the current position and fresh headers', async () => {
        const { service, leave, nextEpisode } = setup();
        const fresh = {
            streamUrl: 'https://new.example.test/movie',
            title: 'New',
        };
        nextEpisode.renew.mockResolvedValue(fresh);
        await leave('/workspace/dashboard', {
            ...offer,
            player: VideoPlayer.VideoJs,
            playback: withStreamRenewal(
                {
                    ...offer.playback,
                    requiresFreshStreamUrl: true,
                    headers: { Origin: 'https://old.example.test' },
                },
                nextEpisode.renew
            ),
        });
        await vi.waitFor(() =>
            expect(service.session()?.playback.streamUrl).toBe(fresh.streamUrl)
        );
        expect(service.session()?.playback.headers).toBeUndefined();
        expect(service.session()?.playback.startTime).toBe(offer.position);
        expect(service.session()?.player).toBe(VideoPlayer.VideoJs);
    });

    it('drops a late link renewal after another page has taken ownership', async () => {
        const { service, leave, nextEpisode } = setup();
        let finish!: (value: ResolvedPortalPlayback) => void;
        const later = new Promise<ResolvedPortalPlayback>((resolve) => {
            finish = resolve;
        });
        nextEpisode.renew.mockReturnValue(later);
        await leave('/workspace/dashboard', {
            ...offer,
            playback: withStreamRenewal(
                { ...offer.playback, requiresFreshStreamUrl: true },
                nextEpisode.renew
            ),
        });
        await vi.waitFor(() =>
            expect(nextEpisode.renew).toHaveBeenCalledOnce()
        );
        service.pageStreamOpened(
            'https://media.example.test/another',
            VideoPlayer.VideoJs
        );
        service.pageStreamClosed(null);
        finish(offer.playback);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(service.session()).toBeNull();
    });

    it('requires explicit frame-copy support for MPV, even on bridge failure', async () => {
        const { service } = setup();
        const getEmbeddedMpvSupport = vi.fn();
        vi.stubGlobal('electron', { getEmbeddedMpvSupport });
        try {
            for (const support of [
                undefined,
                { supported: false, engine: 'frame-copy' },
                { supported: true, engine: 'native' },
            ]) {
                getEmbeddedMpvSupport.mockResolvedValueOnce(support);
                await expect(
                    service.canFloat(VideoPlayer.EmbeddedMpv)
                ).resolves.toBe(false);
            }
            getEmbeddedMpvSupport.mockRejectedValueOnce(
                new Error('unavailable')
            );
            await expect(
                service.canFloat(VideoPlayer.EmbeddedMpv)
            ).resolves.toBe(false);
            getEmbeddedMpvSupport.mockResolvedValueOnce({
                supported: true,
                engine: 'frame-copy',
            });
            await expect(
                service.canFloat(VideoPlayer.EmbeddedMpv)
            ).resolves.toBe(true);
            for (const player of [VideoPlayer.MPV, VideoPlayer.VLC])
                await expect(service.canFloat(player)).resolves.toBe(false);
            for (const player of [
                VideoPlayer.Html5Player,
                VideoPlayer.VideoJs,
                VideoPlayer.ArtPlayer,
            ])
                await expect(service.canFloat(player)).resolves.toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('takes the stream of a page that is left while it plays', async () => {
        const { service, leave } = setup();
        service.pageStreamOpened();

        await leave('/workspace/dashboard', offer);

        expect(service.session()).toEqual(
            expect.objectContaining({
                isLive: false,
                position: 73,
                // Embedded MPV reads its start from the descriptor.
                playback: { ...offer.playback, startTime: 73 },
                returnUrl: moviePage,
            })
        );
    });

    it('stays away while the setting is off', async () => {
        const { service, leave, miniPlayerEnabled } = setup(false);
        service.pageStreamOpened();

        await leave('/workspace/dashboard', offer);
        miniPlayerEnabled.set(true);

        expect(service.session()).toBeNull();
    });

    it('ignores a player closed without leaving, or left without playing', async () => {
        const { service, leave } = setup();
        service.pageStreamOpened();
        service.pageStreamClosed(offer);
        expect(service.session()).toBeNull();

        service.pageStreamOpened();
        await leave('/workspace/dashboard', null);
        expect(service.session()).toBeNull();
    });

    it('ignores a navigation that stays on the page or is cancelled', async () => {
        const { service, leave, events } = setup();
        service.pageStreamOpened();
        await leave(`${moviePage}?tab=about`, offer);
        expect(service.session()).toBeNull();

        service.pageStreamOpened();
        events.next(new NavigationStart(2, '/workspace/dashboard'));
        service.pageStreamClosed(offer);
        events.next(new NavigationCancel(2, '/workspace/dashboard', ''));
        events.next(new NavigationEnd(3, moviePage, moviePage));
        await Promise.resolve();
        expect(service.session()).toBeNull();
    });

    it('stands down when the next page starts a stream of its own', async () => {
        const { service, leave } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        expect(service.session()).not.toBeNull();

        service.pageStreamOpened();

        expect(service.session()).toBeNull();
    });

    it('ends with its profile and with the setting, and is not kept for later', async () => {
        const { service, leave, miniPlayerEnabled } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        await service.expand();

        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.session()).toBeNull();
        expect(service.resumePending()).toBe(false);

        service.pageStreamOpened();
        await leave('/workspace/settings', offer);
        expect(service.session()).not.toBeNull();
        miniPlayerEnabled.set(false);
        TestBed.tick();
        miniPlayerEnabled.set(true);
        TestBed.tick();
        expect(service.session()).toBeNull();
    });

    it('ends when the parental lock returns or MPV/VLC takes over', async () => {
        const { service, leave, locked, external } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        locked.set(true);
        TestBed.tick();
        expect(service.session()).toBeNull();

        locked.set(false);
        service.pageStreamOpened();
        await leave('/workspace/settings', offer);
        expect(service.session()).not.toBeNull();
        external.set({ id: 'mpv-1' });
        TestBed.tick();
        expect(service.session()).toBeNull();
    });

    it('goes back to the page and lets it start the title once', async () => {
        const { service, leave, router } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        const start = vi.fn();
        const ready = signal(false);
        TestBed.runInInjectionContext(() => resumeFromMiniPlayer(ready, start));

        await service.expand(95);
        expect(router.navigateByUrl).toHaveBeenCalledWith(moviePage, {
            state: undefined,
        });
        // Still playing until the page's own player has a stream.
        expect(service.session()).not.toBeNull();

        router.url = moviePage;
        TestBed.tick();
        expect(start).not.toHaveBeenCalled();
        ready.set(true);
        TestBed.tick();
        expect(start).toHaveBeenCalledTimes(1);
        // The page gets the stream the window plays, to pick that episode.
        expect(start).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Film', startTime: 73 }),
            95
        );
        expect(service.resumePending()).toBe(false);

        service.pageStreamOpened();
        expect(service.session()).toBeNull();
    });

    it('drops the request to resume when the window is closed meanwhile', async () => {
        const { service, leave, router } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        const start = vi.fn();
        const ready = signal(false);
        TestBed.runInInjectionContext(() => resumeFromMiniPlayer(ready, start));
        await service.expand();
        router.url = moviePage;

        // Closed while the page is still loading its title.
        service.close();
        ready.set(true);
        TestBed.tick();

        expect(start).not.toHaveBeenCalled();
    });

    it('drops the request to resume when the user goes elsewhere', async () => {
        const { service, leave, events } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        await service.expand();

        events.next(new NavigationStart(5, '/workspace/settings'));

        expect(service.resumePending()).toBe(false);
    });

    it('gives a page without saved positions the second the window reached', async () => {
        const { service, leave, events, router } = setup();
        const url = offer.playback.streamUrl;
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        expect(service.returnPosition(url)).toBeUndefined();

        // The router announces the way back while `expand` is under way.
        router.navigateByUrl.mockImplementation(async () => {
            events.next(new NavigationStart(7, moviePage));
            return true;
        });
        await service.expand(410);
        expect(service.returnPosition(url)).toBe(410);
        expect(service.returnPosition('http://provider.test/other')).toBe(
            undefined
        );

        router.url = moviePage;
        // A search on that page changes only its query: the second stays.
        events.next(new NavigationStart(8, `${moviePage}?q=film`));
        expect(service.returnPosition(url)).toBe(410);

        // Leaving that page ends it.
        events.next(new NavigationStart(9, '/workspace/settings'));
        expect(service.returnPosition(url)).toBeUndefined();
    });

    it('has no second to give back for a live channel', async () => {
        const { service, leave } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', { ...offer, isLive: true });

        await service.expand(12);

        expect(service.returnPosition(offer.playback.streamUrl)).toBe(
            undefined
        );
    });

    it('returns with the history state of the left page after a browser Back', async () => {
        const { service, router, events } = setup();
        const original = window.history.state;
        try {
            window.history.replaceState({ page: 'movie' }, '');
            events.next(new NavigationEnd(1, moviePage, moviePage));
            await Promise.resolve();
            service.pageStreamOpened();

            // Back: the browser is already on the entry it went to.
            window.history.replaceState({ page: 'list' }, '');
            events.next(new NavigationStart(2, '/workspace/list', 'popstate'));
            service.pageStreamClosed(offer);
            router.url = '/workspace/list';
            events.next(
                new NavigationEnd(2, '/workspace/list', '/workspace/list')
            );
            await Promise.resolve();
            await Promise.resolve();

            expect(service.session()?.returnState).toEqual({ page: 'movie' });
        } finally {
            window.history.replaceState(original, '');
        }
    });

    it('returns with the state a page offers for the title it shows in place', async () => {
        const { service, leave } = setup();
        const item = { id: '7', name: 'Series' };
        const withdraw = service.offerReturnState(() => ({
            openStalkerItem: item,
        }));
        service.pageStreamOpened();

        await leave('/workspace/dashboard', offer);

        expect(service.session()?.returnState).toMatchObject({
            openStalkerItem: item,
        });
        expect(service.returnTarget()?.state).toMatchObject({
            openStalkerItem: item,
        });

        // A page that is gone adds nothing to the next hand-over.
        withdraw();
        service.pageStreamOpened();
        await leave('/workspace/settings', offer);
        expect(service.session()?.returnState ?? {}).not.toHaveProperty(
            'openStalkerItem'
        );
    });

    it('adds a page state only while the page lives', async () => {
        const { service, leave } = setup();
        let item: Record<string, unknown> | null = null;
        const page = TestBed.runInInjectionContext(() => {
            const injector = createEnvironmentInjector(
                [],
                TestBed.inject(EnvironmentInjector)
            );
            runInInjectionContext(injector, () =>
                returnStateForMiniPlayer(() => item)
            );
            return injector;
        });

        // Nothing to add: the left page's own state stays as it is.
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        expect(service.session()?.returnState ?? {}).not.toHaveProperty('open');

        item = { open: 1 };
        service.pageStreamOpened();
        await leave('/workspace/settings', offer);
        expect(service.session()?.returnState).toMatchObject({ open: 1 });

        page.destroy();
        service.pageStreamOpened();
        await leave('/workspace/sources', offer);
        expect(service.session()?.returnState ?? {}).not.toHaveProperty('open');
    });

    describe('a title closed in place, without leaving its page', () => {
        it('moves to the window and opens again on the same page', async () => {
            const { service, router } = setup();
            const item = { id: '7' };
            service.offerReturnState(() => ({ openStalkerItem: item }));
            const ready = signal(false);
            service.pageStreamOpened(
                offer.playback.streamUrl,
                VideoPlayer.Html5Player,
                ready
            );
            expect(service.pagePlaying).toBe(false);
            ready.set(true);
            expect(service.pagePlaying).toBe(true);

            service.closingInPlace();
            service.pageStreamClosed(offer, ready);
            await Promise.resolve();
            await Promise.resolve();

            expect(service.pagePlaying).toBe(false);
            expect(service.session()).toEqual(
                expect.objectContaining({
                    returnUrl: moviePage,
                    returnState: { openStalkerItem: item },
                })
            );

            // The user is still there: the router would skip the step.
            await expect(service.expand(80)).resolves.toBe(true);
            expect(router.navigateByUrl).not.toHaveBeenCalled();
            expect(service.reopenInPlace()).toEqual({
                state: { openStalkerItem: item },
            });
            expect(service.takeReopenInPlace()).toEqual({
                openStalkerItem: item,
            });
            expect(service.reopenInPlace()).toBeNull();
            expect(service.takeReopenInPlace()).toBeNull();
        });

        it('survives the history step some Backs take afterwards', async () => {
            const { service, events } = setup();
            service.offerReturnState(() => ({ openStalkerItem: { id: '7' } }));
            service.pageStreamOpened();

            service.closingInPlace();
            // The same URL again: skipped, or started before the player went.
            events.next(new NavigationSkipped(1, moviePage, 'same url'));
            events.next(new NavigationStart(2, moviePage, 'popstate'));
            service.pageStreamClosed(offer);
            await Promise.resolve();
            await Promise.resolve();
            expect(service.session()?.returnUrl).toBe(moviePage);

            // Its end must not take the window away again.
            events.next(new NavigationEnd(2, moviePage, moviePage));
            await Promise.resolve();
            expect(service.session()).not.toBeNull();
        });

        it('does nothing for a paused player, a page without one, or the setting off', async () => {
            const { service, miniPlayerEnabled } = setup();
            service.offerReturnState(() => ({ openStalkerItem: { id: '7' } }));
            service.closingInPlace();
            service.pageStreamClosed(offer);
            await Promise.resolve();
            expect(service.session()).toBeNull();

            service.pageStreamOpened();
            service.closingInPlace();
            service.pageStreamClosed(null);
            await Promise.resolve();
            await Promise.resolve();
            expect(service.session()).toBeNull();

            miniPlayerEnabled.set(false);
            service.pageStreamOpened();
            service.closingInPlace();
            service.pageStreamClosed(offer);
            await Promise.resolve();
            expect(service.session()).toBeNull();
        });

        it('stays with the page when nothing could open the title again', async () => {
            // Stalker search: its detail is in no return state.
            const { service } = setup();
            service.pageStreamOpened();
            service.closingInPlace();
            service.pageStreamClosed(offer);
            await Promise.resolve();
            await Promise.resolve();
            expect(service.session()).toBeNull();
        });

        it('drops an unanswered reopen request with the next navigation', async () => {
            const { service, events } = setup();
            service.offerReturnState(() => ({ openStalkerItem: { id: '7' } }));
            service.pageStreamOpened();
            service.closingInPlace();
            service.pageStreamClosed(offer);
            await Promise.resolve();
            await Promise.resolve();
            await service.expand();
            expect(service.reopenInPlace()).not.toBeNull();

            events.next(new NavigationStart(3, '/workspace/settings'));
            expect(service.reopenInPlace()).toBeNull();
        });
    });

    describe('the next episode', () => {
        const episode: MiniPlayerOffer = {
            ...offer,
            playback: {
                ...offer.playback,
                contentInfo: {
                    playlistId: 'p1',
                    contentType: 'episode',
                    contentXtreamId: 11,
                    seriesXtreamId: 1,
                },
            } as ResolvedPortalPlayback,
        };
        const following = {
            streamUrl: 'http://provider.test/series/12.mp4',
            title: 'Episode 2',
            startTime: 40,
        } as ResolvedPortalPlayback;

        it('respects disabled autoplay and still lets the user choose Next', async () => {
            const { service, leave, nextEpisode, seriesAutoplay } = setup();
            seriesAutoplay.set(false);
            service.pageStreamOpened();
            await leave('/workspace/dashboard', episode);
            nextEpisode.next.mockResolvedValue(following);
            await expect(service.advance(true)).resolves.toBe(false);
            expect(nextEpisode.next).not.toHaveBeenCalled();
            await expect(service.advance()).resolves.toBe(true);
        });

        it('replaces the stream of the window', async () => {
            const { service, leave, nextEpisode } = setup();
            service.pageStreamOpened();
            await leave('/workspace/dashboard', episode);
            const before = service.session();
            expect(service.canAdvance()).toBe(true);
            nextEpisode.next.mockResolvedValue(following);

            await expect(service.advance()).resolves.toBe(true);

            expect(service.session()).toEqual(
                expect.objectContaining({
                    playback: following,
                    position: 40,
                    returnUrl: before?.returnUrl,
                })
            );
            expect(service.session()?.key).not.toBe(before?.key);
        });

        it('returns to an episode without giving its temporary tracking ID to the position writer', async () => {
            const { service, leave, nextEpisode, router } = setup();
            service.pageStreamOpened();
            await leave('/workspace/dashboard', episode);
            const returnInfo = {
                ...episode.playback.contentInfo,
                seriesXtreamId: 0,
                contentXtreamId: 12,
            };
            nextEpisode.next.mockResolvedValue({ ...following, returnInfo });
            await service.advance();
            expect(service.canAdvance()).toBe(true);
            expect(service.session()?.playback.contentInfo).toBeUndefined();

            const start = vi.fn();
            TestBed.runInInjectionContext(() =>
                resumeFromMiniPlayer(() => true, start)
            );
            await service.expand(52);
            router.url = moviePage;
            TestBed.tick();
            expect(start).toHaveBeenCalledWith(
                expect.objectContaining({ contentInfo: returnInfo }),
                52
            );
            expect(service.session()?.playback.contentInfo).toBeUndefined();
        });

        it('is not offered for a movie and reports a series that is over', async () => {
            const { service, leave, nextEpisode } = setup();
            service.pageStreamOpened();
            await leave('/workspace/dashboard', offer);
            expect(service.canAdvance()).toBe(false);
            await expect(service.advance()).resolves.toBe(false);
            expect(nextEpisode.next).not.toHaveBeenCalled();

            service.pageStreamOpened();
            await leave('/workspace/settings', episode);
            await expect(service.advance()).resolves.toBe(false);
            nextEpisode.next.mockRejectedValue(new Error('offline'));
            await expect(service.advance()).resolves.toBe(false);
            expect(service.session()?.playback).toEqual(
                expect.objectContaining({ title: 'Film' })
            );
        });

        it('joins a second request made while the first one looks up', async () => {
            const { service, leave, nextEpisode } = setup();
            service.pageStreamOpened();
            await leave('/workspace/dashboard', episode);
            let answer: (value: unknown) => void = () => undefined;
            nextEpisode.next.mockReturnValue(
                new Promise((resolve) => (answer = resolve))
            );

            // The end of the episode, then the button.
            const atEnd = service.advance();
            const byHand = service.advance();
            await Promise.resolve();
            answer(following);

            await expect(atEnd).resolves.toBe(true);
            await expect(byHand).resolves.toBe(true);
            expect(nextEpisode.next).toHaveBeenCalledTimes(1);
            expect(service.session()?.playback).toBe(following);
        });

        it('forgets an answer that arrives after the window closed', async () => {
            const { service, leave, nextEpisode } = setup();
            service.pageStreamOpened();
            await leave('/workspace/dashboard', episode);
            let answer: (value: unknown) => void = () => undefined;
            nextEpisode.next.mockReturnValue(
                new Promise((resolve) => (answer = resolve))
            );

            const advanced = service.advance();
            service.close();
            answer(following);

            await expect(advanced).resolves.toBe(false);
            expect(service.session()).toBeNull();
        });
    });

    it('counts return requests only while the window is open', async () => {
        const { service, leave } = setup();
        service.requestReturn();
        expect(service.returnRequests()).toBe(0);

        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        service.requestReturn();
        expect(service.returnRequests()).toBe(1);
    });

    describe('an Embedded MPV session that moves with the stream', () => {
        it('is expected while a page is being left, and ended if no window opens', async () => {
            const { service, leave, events } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const endParked = vi.spyOn(handover, 'endParked');
            service.pageStreamOpened();

            events.next(new NavigationStart(1, '/workspace/dashboard'));
            expect(handover.takeoverExpected).toBe(true);
            events.next(
                new NavigationCancel(1, '/workspace/dashboard', 'guard')
            );
            expect(handover.takeoverExpected).toBe(false);

            // Left without a playing stream: nothing may stay running.
            await leave('/workspace/dashboard', null);
            expect(handover.takeoverExpected).toBe(false);
            expect(endParked).toHaveBeenCalled();
        });

        it('moves only a parked MPV session and skips the bridge probe', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const check = vi.spyOn(service, 'canFloat');
            const mpv = { ...offer, player: VideoPlayer.EmbeddedMpv };
            service.pageStreamOpened();
            await leave('/workspace/dashboard', mpv);
            expect(service.session()).toBeNull();

            service.pageStreamOpened();
            handover.park(offer.playback.streamUrl, {
                id: 'test-mpv',
                status: 'playing',
            } as EmbeddedMpvSession);
            await leave('/workspace/sources', mpv);
            expect(service.session()?.player).toBe(VideoPlayer.EmbeddedMpv);
            expect(handover.claim(offer.playback.streamUrl)?.id).toBe(
                'test-mpv'
            );
            expect(check).not.toHaveBeenCalled();
        });

        it('is kept for the window that opens', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            service.pageStreamOpened();
            const endParked = vi.spyOn(handover, 'endParked');

            await leave('/workspace/dashboard', offer);

            expect(service.session()).not.toBeNull();
            expect(endParked).not.toHaveBeenCalled();
        });

        it('ends when the window is closed before it picked the session up', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            service.pageStreamOpened();
            await leave('/workspace/dashboard', offer);
            const endParked = vi.spyOn(handover, 'endParked');

            service.close();

            expect(endParked).toHaveBeenCalled();
        });

        it('is not expected while the setting is off', () => {
            const { events } = setup(false);
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);

            events.next(new NavigationStart(1, '/workspace/dashboard'));

            expect(handover.takeoverExpected).toBe(false);
        });

        it('goes to the page that opens the stream the window plays', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const keep = vi.spyOn(handover, 'keepHeldFor');
            service.pageStreamOpened();
            await leave('/workspace/dashboard', offer);

            service.pageStreamOpened(
                'http://provider.test/other.mp4',
                VideoPlayer.EmbeddedMpv
            );
            expect(keep).not.toHaveBeenCalled();

            await leave('/workspace/settings', offer);
            service.pageStreamOpened(
                offer.playback.streamUrl,
                VideoPlayer.EmbeddedMpv
            );
            expect(keep).toHaveBeenCalledWith(offer.playback.streamUrl);
        });

        it('ends with the window when the page plays with another engine', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const keep = vi.spyOn(handover, 'keepHeldFor');
            service.pageStreamOpened();
            await leave('/workspace/dashboard', offer);

            service.pageStreamOpened(
                offer.playback.streamUrl,
                VideoPlayer.Html5Player
            );

            expect(keep).not.toHaveBeenCalled();
        });
    });
});
