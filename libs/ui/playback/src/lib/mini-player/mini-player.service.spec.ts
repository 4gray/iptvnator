import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    type ResolvedPortalPlayback,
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
    function setup(labOn = true) {
        const events = new Subject<RouterEvent>();
        const router = {
            events,
            url: moviePage,
            navigateByUrl: jest.fn(async () => true),
        };
        const labs = signal<unknown>({ miniPlayer: labOn });
        const locked = signal(false);
        const external = signal<unknown>(null);
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: router },
                { provide: SettingsStore, useValue: { labs } },
                { provide: ParentalLockService, useValue: { active: locked } },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: external },
                },
            ],
        });
        const service = TestBed.inject(MiniPlayerService);
        /** Leaves `router.url` for `to`, offering `leftWith` on the way. */
        const leave = async (to: string, leftWith: MiniPlayerOffer | null) => {
            events.next(new NavigationStart(1, to));
            service.pageStreamClosed(leftWith);
            router.url = to;
            events.next(new NavigationEnd(1, to, to));
            await Promise.resolve();
            await Promise.resolve();
        };
        return { service, router, events, labs, locked, external, leave };
    }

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

    it('stays away while the lab is off', async () => {
        const { service, leave, labs } = setup(false);
        service.pageStreamOpened();

        await leave('/workspace/dashboard', offer);
        labs.set({ miniPlayer: true });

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

    it('ends with its profile and with the lab, and is not kept for later', async () => {
        const { service, leave, labs } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        await service.expand();

        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.session()).toBeNull();
        expect(service.resumePending()).toBe(false);

        service.pageStreamOpened();
        await leave('/workspace/settings', offer);
        expect(service.session()).not.toBeNull();
        labs.set({ miniPlayer: false });
        TestBed.tick();
        labs.set({ miniPlayer: true });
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
        const start = jest.fn();
        const ready = signal(false);
        TestBed.runInInjectionContext(() => resumeFromMiniPlayer(ready, start));

        await service.expand();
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
            expect.objectContaining({ title: 'Film', startTime: 73 })
        );
        expect(service.resumePending()).toBe(false);

        service.pageStreamOpened();
        expect(service.session()).toBeNull();
    });

    it('drops the request to resume when the window is closed meanwhile', async () => {
        const { service, leave, router } = setup();
        service.pageStreamOpened();
        await leave('/workspace/dashboard', offer);
        const start = jest.fn();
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

    describe('an Embedded MPV session that moves with the stream', () => {
        it('is expected while a page is being left, and ended if no window opens', async () => {
            const { service, leave, events } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const endParked = jest.spyOn(handover, 'endParked');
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

        it('is kept for the window that opens', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            service.pageStreamOpened();
            const endParked = jest.spyOn(handover, 'endParked');

            await leave('/workspace/dashboard', offer);

            expect(service.session()).not.toBeNull();
            expect(endParked).not.toHaveBeenCalled();
        });

        it('ends when the window is closed before it picked the session up', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            service.pageStreamOpened();
            await leave('/workspace/dashboard', offer);
            const endParked = jest.spyOn(handover, 'endParked');

            service.close();

            expect(endParked).toHaveBeenCalled();
        });

        it('is not expected while the lab is off', () => {
            const { events } = setup(false);
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);

            events.next(new NavigationStart(1, '/workspace/dashboard'));

            expect(handover.takeoverExpected).toBe(false);
        });

        it('goes to the page that opens the stream the window plays', async () => {
            const { service, leave } = setup();
            const handover = TestBed.inject(EmbeddedMpvSessionHandover);
            const keep = jest.spyOn(handover, 'keepHeldFor');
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
            const keep = jest.spyOn(handover, 'keepHeldFor');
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
