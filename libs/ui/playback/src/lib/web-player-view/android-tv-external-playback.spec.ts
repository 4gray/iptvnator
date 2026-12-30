import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { ParentalLockService } from '@iptvnator/services';
import { AndroidTvExternalPlayback } from './android-tv-external-playback';

describe('AndroidTvExternalPlayback', () => {
    const playback = signal<ResolvedPortalPlayback>({
        streamUrl: 'https://media.example.test/synthetic-film.mp4',
        title: 'Synthetic film',
        isLive: false,
        startTime: 42,
        contentInfo: {
            playlistId: 'synthetic-source',
            contentType: 'vod',
            contentXtreamId: 17,
        },
    } as ResolvedPortalPlayback);
    const effectiveStartTime = signal(42);
    const androidPosition = vi.fn();
    const postMessage = vi.fn();
    let video: HTMLVideoElement;
    let external: AndroidTvExternalPlayback;

    beforeEach(() => {
        effectiveStartTime.set(42);
        androidPosition.mockReset();
        postMessage.mockReset();
        Object.assign(window, { TvShell: { postMessage } });
        const fullscreenSurface = document.createElement('div');
        video = document.createElement('video');
        fullscreenSurface.append(video);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ParentalLockService,
                    useValue: { enabled: signal(false) },
                },
            ],
        });
        external = TestBed.runInInjectionContext(
            () =>
                new AndroidTvExternalPlayback(playback, {
                    effectiveStartTime,
                    playbackEvents: { androidPosition },
                    fullscreenSurface,
                })
        );
        TestBed.tick();
        const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
        dispatch('iptvnator:android-external-playback', {
            id,
            available: true,
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        Reflect.deleteProperty(window, 'TvShell');
    });

    it('starts the external player where playback is now, not where it began', () => {
        expect(launch().resumeMs).toBe(42_000);
        effectiveStartTime.set(600);
        expect(launch().resumeMs).toBe(600_000);
    });

    it('moves the web player to where the external player stopped, once per result', () => {
        const { id } = launch();
        report('another-launch', 700_000, 1000);
        expect(androidPosition).not.toHaveBeenCalled();

        report(id, 700_000, 1000);
        report(id, 700_000, 1000);
        expect(androidPosition).toHaveBeenCalledTimes(1);
        expect(androidPosition).toHaveBeenCalledWith(
            expect.objectContaining({ currentTime: 700, duration: 900 }),
            700
        );
        expect(video.currentTime).toBe(700);
    });

    it('replays a finished item from the start once Play is pressed', () => {
        const { id } = launch();
        video.currentTime = 42;
        report(id, 900_000, 1000);
        expect(androidPosition).toHaveBeenCalledWith(
            expect.objectContaining({ currentTime: 900, duration: 900 }),
            0
        );
        expect(video.currentTime).toBe(42);
        video.dispatchEvent(new Event('play'));
        expect(video.currentTime).toBe(0);
        video.currentTime = 30;
        video.dispatchEvent(new Event('play'));
        expect(video.currentTime).toBe(30);
    });

    it('continues at a newer stop instead of replaying', () => {
        const { id } = launch();
        report(id, 900_000, 1000);
        report(id, 80_000, 2000);
        video.dispatchEvent(new Event('play'));
        expect(video.currentTime).toBe(80);
    });

    function launch(): { id: string; resumeMs: number } {
        external.choose();
        const message = JSON.parse(postMessage.mock.lastCall?.[0] as string);
        expect(message[0]).toBe('chooseExternalPlayback');
        return { id: message[3], resumeMs: message[5] };
    }

    function report(id: string, positionMs: number, savedAt: number): void {
        dispatch('iptvnator:android-playback-checkpoint', {
            id,
            positionMs,
            durationMs: 900_000,
            savedAt,
        });
    }

    function dispatch(name: string, detail: object): void {
        window.dispatchEvent(new CustomEvent(name, { detail }));
    }
});
