import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    MiniPlayerService,
    type MiniPlayerSession,
} from './mini-player.service';

// The real player view pulls in video.js, which does not load under Jest.
jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

@Component({
    selector: 'app-web-player-view',
    template: '<video></video>',
})
class PlayerStubComponent {
    readonly streamUrl = input<string>();
    readonly playbackSessionKey = input<string>();
    readonly title = input<string>();
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly startTime = input(0);
    readonly volume = input(1);
    readonly playerOverride = input<unknown>(null);
    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly playbackEnded = output<void>();
}

function movie(patch: Partial<MiniPlayerSession> = {}): MiniPlayerSession {
    return {
        key: 'mini-player-1',
        playback: {
            streamUrl: 'http://provider.test/movie/1.mp4',
            title: 'Film',
            startTime: 73,
        } as ResolvedPortalPlayback,
        isLive: false,
        position: 73,
        returnUrl: '/workspace/xtreams/p1/vod/3/55',
        returnState: null,
        ...patch,
    };
}

function pointer(type: string, x: number, y: number): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        button: 0,
        pointerId: 1,
        clientX: x,
        clientY: y,
    });
}

describe('MiniPlayerComponent', () => {
    let MiniPlayerComponent: typeof import('./mini-player.component').MiniPlayerComponent;
    let WebPlayerViewComponent: typeof import('../web-player-view/web-player-view.component').WebPlayerViewComponent;

    beforeAll(async () => {
        ({ MiniPlayerComponent } = await import('./mini-player.component'));
        ({ WebPlayerViewComponent } =
            await import('../web-player-view/web-player-view.component'));
    });

    function setup(session: MiniPlayerSession | null = movie()) {
        const current = signal(session);
        const service = {
            session: current,
            expand: jest.fn(async () => true),
            close: jest.fn(),
            canAdvance: signal(false),
            advance: jest.fn(async () => false),
            returnRequests: signal(0),
        };
        const savePlaybackPosition = jest.fn(async () => undefined);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: MiniPlayerService, useValue: service },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { savePlaybackPosition },
                },
            ],
        });
        TestBed.overrideComponent(MiniPlayerComponent, {
            remove: { imports: [WebPlayerViewComponent] },
            add: { imports: [PlayerStubComponent] },
        });
        const fixture = TestBed.createComponent(MiniPlayerComponent);
        fixture.detectChanges();
        const root: HTMLElement = fixture.nativeElement;
        const query = (id: string) =>
            root.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
        const report = (update: Partial<PlayerTimeUpdate>) => {
            fixture.componentInstance.onTimeUpdate({
                currentTime: 0,
                duration: 0,
                ...update,
            } as PlayerTimeUpdate);
            fixture.detectChanges();
        };
        return { fixture, root, query, report, service, current };
    }

    afterEach(() => localStorage.clear());

    it('renders nothing without a stream', () => {
        const { query } = setup(null);
        expect(query('mini-player')).toBeNull();
    });

    it('opens in the remembered place and remembers a new one', () => {
        localStorage.setItem(
            'mini-player:placement',
            JSON.stringify({ point: { x: 0, y: 0 }, width: 400 })
        );
        const { fixture, query } = setup();
        const windowElement = query('mini-player');

        expect(windowElement?.style.width).toBe('400px');
        fixture.componentInstance.placement.point.set({ x: 0.5, y: 0.5 });
        TestBed.tick();
        expect(
            JSON.parse(localStorage.getItem('mini-player:placement') ?? '{}')
        ).toEqual({ point: { x: 0.5, y: 0.5 }, width: 400 });
    });

    it('shows the title, and progress for a movie but not for a channel', () => {
        const { root, report, current } = setup();
        expect(root.textContent).toContain('Film');
        report({ currentTime: 30, duration: 120 });
        expect(root.querySelector('[role="progressbar"] span')).toHaveProperty(
            'style.width',
            '25%'
        );

        current.set(movie({ key: 'mini-player-2', isLive: true }));
        TestBed.tick();
        report({ currentTime: 30, duration: 120 });
        expect(root.querySelector('[role="progressbar"]')).toBeNull();
    });

    it('goes back from the button, a click on the picture and Enter', () => {
        const { query, service, report } = setup();
        report({ currentTime: 95, duration: 120 });
        query('mini-player-expand')?.click();
        expect(service.expand).toHaveBeenCalledTimes(1);
        // The second the window reached goes back with the user.
        expect(service.expand).toHaveBeenLastCalledWith(95);

        const windowElement = query('mini-player') as HTMLElement;
        windowElement.setPointerCapture = jest.fn();
        windowElement.dispatchEvent(pointer('pointerdown', 100, 100));
        windowElement.dispatchEvent(
            Object.assign(new MouseEvent('click', { bubbles: true }), {})
        );
        // jsdom's MouseEvent carries clientX/Y 0: a press elsewhere is a drag.
        expect(service.expand).toHaveBeenCalledTimes(1);

        windowElement.dispatchEvent(pointer('pointerdown', 0, 0));
        windowElement.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(service.expand).toHaveBeenCalledTimes(2);

        windowElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        expect(service.expand).toHaveBeenCalledTimes(3);
    });

    it('closes on request and when the stream ends', async () => {
        const { query, service, fixture } = setup();
        query('mini-player-close')?.click();
        expect(service.close).toHaveBeenCalledTimes(1);
        // The close button is not a way back.
        expect(service.expand).not.toHaveBeenCalled();

        fixture.debugElement.children[0].children[0].triggerEventHandler(
            'playbackEnded'
        );
        // It asks for a next episode first; a movie has none.
        await fixture.whenStable();
        expect(service.close).toHaveBeenCalledTimes(2);
    });

    it('keeps the volume the page player stored', () => {
        localStorage.setItem('volume', '0.25');
        const { fixture } = setup();
        expect(fixture.componentInstance.volume()).toBe(0.25);
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
    });

    it('unmutes a stream that was muted on the page to an audible level', () => {
        localStorage.setItem('volume', '0');
        const { root, query, report } = setup();
        const video = root.querySelector('video') as HTMLVideoElement;
        video.volume = 0;
        report({ currentTime: 1, duration: 120 });
        expect(query('mini-player-mute')?.textContent).toContain('volume_off');

        query('mini-player-mute')?.click();

        expect(video.muted).toBe(false);
        expect(video.volume).toBeGreaterThan(0);
    });

    it('pauses and mutes the video element of a web engine', () => {
        const { root, query, report } = setup();
        expect(query('mini-player-pause')).toBeNull();
        const video = root.querySelector('video') as HTMLVideoElement;
        let paused = false;
        Object.defineProperty(video, 'paused', { get: () => paused });
        video.pause = jest.fn(() => {
            paused = true;
        });
        video.play = jest.fn(async () => {
            paused = false;
        });
        report({ currentTime: 1, duration: 120 });

        query('mini-player-pause')?.click();
        expect(video.pause).toHaveBeenCalled();
        query('mini-player-pause')?.click();
        expect(video.play).toHaveBeenCalled();

        query('mini-player-mute')?.click();
        expect(video.muted).toBe(true);
        query('mini-player-mute')?.click();
        expect(video.muted).toBe(false);
    });

    it('pauses and mutes a running Embedded MPV session', async () => {
        const setEmbeddedMpvPaused = jest.fn(async () => null);
        const setEmbeddedMpvVolume = jest.fn(async () => null);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { setEmbeddedMpvPaused, setEmbeddedMpvVolume },
        });
        try {
            const { fixture, root, query, report } = setup();
            root.querySelector('video')?.remove();
            const canvas = document.createElement('canvas');
            canvas.setAttribute('data-embedded-mpv-frame', '');
            canvas.setAttribute('data-session-id', 'mpv-7');
            root.querySelector('app-web-player-view')?.append(canvas);
            report({ currentTime: 1, duration: 120 });
            const click = async (id: string) => {
                query(id)?.click();
                await Promise.resolve();
                await Promise.resolve();
                fixture.detectChanges();
            };

            await click('mini-player-pause');
            expect(setEmbeddedMpvPaused).toHaveBeenLastCalledWith(
                'mpv-7',
                true
            );
            await click('mini-player-pause');
            expect(setEmbeddedMpvPaused).toHaveBeenLastCalledWith(
                'mpv-7',
                false
            );

            // Two clicks before the first answer still ask for both states.
            query('mini-player-pause')?.click();
            query('mini-player-pause')?.click();
            expect(setEmbeddedMpvPaused.mock.calls.slice(-2)).toEqual([
                ['mpv-7', true],
                ['mpv-7', false],
            ]);

            await click('mini-player-mute');
            expect(setEmbeddedMpvVolume).toHaveBeenLastCalledWith('mpv-7', 0);
            await click('mini-player-mute');
            const [, level] = setEmbeddedMpvVolume.mock.calls.at(-1) as never[];
            expect(level).toBeGreaterThan(0);
        } finally {
            delete (window as unknown as { electron?: unknown }).electron;
        }
    });

    describe('the next episode', () => {
        it('offers the button only when something can follow', () => {
            const { fixture, query, report, service } = setup();
            report({ currentTime: 5, duration: 100 });
            expect(query('mini-player-next')).toBeNull();

            service.canAdvance.set(true);
            fixture.detectChanges();
            query('mini-player-next')?.click();
            expect(service.advance).toHaveBeenCalledTimes(1);
            // Asked for by hand, a series that is over leaves the window.
            expect(service.close).not.toHaveBeenCalled();
        });

        it('closes the window when the last episode ends', async () => {
            const { fixture, service } = setup();
            await fixture.componentInstance.next(true);
            expect(service.close).toHaveBeenCalledTimes(1);

            service.close.mockClear();
            service.advance.mockResolvedValue(true);
            await fixture.componentInstance.next(true);
            expect(service.close).not.toHaveBeenCalled();
        });
    });

    it('goes back to the page when asked from outside the window', () => {
        const { fixture, report, service } = setup();
        report({ currentTime: 91, duration: 100 });
        expect(service.expand).not.toHaveBeenCalled();

        service.returnRequests.set(1);
        fixture.detectChanges();
        expect(service.expand).toHaveBeenCalledWith(91);
    });
});
