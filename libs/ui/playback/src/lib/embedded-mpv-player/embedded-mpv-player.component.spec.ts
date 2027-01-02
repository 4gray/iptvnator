import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvPlayerComponent } from './embedded-mpv-player.component';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

@Component({
    imports: [EmbeddedMpvPlayerComponent],
    template: `
        <app-embedded-mpv-player
            [playback]="playback"
            [revealSourceList]="revealSourceList()"
            [seriesNavigation]="seriesNavigation"
            (playbackEnded)="endedCount = endedCount + 1"
            (previousEpisodeRequested)="previousCount = previousCount + 1"
            (nextEpisodeRequested)="nextCount = nextCount + 1"
        />
    `,
})
class EmbeddedMpvPlayerHostComponent {
    readonly revealSourceList = signal<(() => void) | undefined>(undefined);
    playback: ResolvedPortalPlayback = {
        streamUrl: 'https://example.test/series/1002.mp4',
        title: 'Episode 2',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 1002,
            contentType: 'episode',
        },
    };

    seriesNavigation = {
        canPrevious: true,
        canNext: false,
        autoplayEnabled: true,
    };

    endedCount = 0;
    previousCount = 0;
    nextCount = 0;
}

describe('EmbeddedMpvPlayerComponent series navigation', () => {
    let fixture: ComponentFixture<EmbeddedMpvPlayerHostComponent>;
    let player: EmbeddedMpvPlayerComponent;
    let controller: EmbeddedMpvSessionController;

    const configureReadyController = (
        sessionOverrides: Partial<EmbeddedMpvSession> = {}
    ) => {
        controller.support.set({
            supported: true,
            platform: 'darwin',
            engine: 'native',
            capabilities: {
                subtitles: false,
                playbackSpeed: false,
                aspectOverride: false,
                screenshot: false,
                recording: false,
            },
        });
        controller.session.set({
            id: 'session-1',
            title: 'Episode 2',
            streamUrl: 'https://example.test/series/1002.mp4',
            status: 'playing',
            positionSeconds: 30,
            durationSeconds: 120,
            volume: 1,
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: { active: false },
            startedAt: '2026-06-06T12:00:00Z',
            updatedAt: '2026-06-06T12:00:00Z',
            ...sessionOverrides,
        });
        fixture.detectChanges();
    };

    const bindPlayer = () => {
        const playerDebugElement = fixture.debugElement.query(
            By.directive(EmbeddedMpvPlayerComponent)
        );
        player = playerDebugElement.componentInstance;
        controller = playerDebugElement.injector.get(
            EmbeddedMpvSessionController
        );
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                EmbeddedMpvPlayerHostComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: EmbeddedMpvOverlayVisibilityService,
                    useValue: { overlayActive: signal(false) },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(EmbeddedMpvPlayerHostComponent);
        fixture.detectChanges();
        bindPlayer();
        configureReadyController();
    });

    afterEach(() => {
        fixture.destroy();
    });

    it('renders previous and next episode controls with season boundary disabled state', () => {
        const previousButton = fixture.debugElement.query(
            By.css('[data-test-id="embedded-mpv-previous-episode"]')
        );
        const nextButton = fixture.debugElement.query(
            By.css('[data-test-id="embedded-mpv-next-episode"]')
        );

        expect(previousButton).not.toBeNull();
        expect(previousButton.nativeElement.disabled).toBe(false);
        expect(nextButton).not.toBeNull();
        expect(nextButton.nativeElement.disabled).toBe(true);

        previousButton.nativeElement.click();
        nextButton.nativeElement.click();

        expect(fixture.componentInstance.previousCount).toBe(1);
        expect(fixture.componentInstance.nextCount).toBe(0);
    });

    it('emits playbackEnded exactly once for an ended session snapshot', () => {
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      status: 'ended',
                      positionSeconds: 120,
                      updatedAt: '2026-06-06T12:02:00Z',
                  }
                : session
        );
        fixture.detectChanges();
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      updatedAt: '2026-06-06T12:02:01Z',
                  }
                : session
        );
        fixture.detectChanges();

        expect(fixture.componentInstance.endedCount).toBe(1);
        expect(player.isPlaying()).toBe(false);
    });

    it('does not end the episode while the main process reloads a dropped stream', () => {
        // A connection lost mid-episode reaches mpv as EOF (#1902); the
        // reconnect owns it, and autoplay would skip the rest of the episode.
        const reconnect = {
            attempt: 1,
            maxAttempts: 6,
            nextAttemptAt: '2026-06-06T12:00:52Z',
        };
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      status: 'ended',
                      positionSeconds: 50,
                      reconnect,
                      updatedAt: '2026-06-06T12:00:50Z',
                  }
                : session
        );
        fixture.detectChanges();
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      status: 'loading',
                      updatedAt: '2026-06-06T12:00:52Z',
                  }
                : session
        );
        fixture.detectChanges();

        expect(fixture.componentInstance.endedCount).toBe(0);
        expect(player.statusLabel()).toContain('RECONNECTING');

        // The reloaded episode later finishes for real.
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      status: 'ended',
                      positionSeconds: 120,
                      reconnect: undefined,
                      updatedAt: '2026-06-06T12:02:00Z',
                  }
                : session
        );
        fixture.detectChanges();

        expect(fixture.componentInstance.endedCount).toBe(1);
    });

    it('hides episode navigation for live playback', () => {
        fixture.destroy();
        fixture = TestBed.createComponent(EmbeddedMpvPlayerHostComponent);
        fixture.componentInstance.playback = {
            streamUrl: 'https://example.test/live/zdf-hd.ts',
            title: 'ZDF HD',
            isLive: true,
        };
        fixture.detectChanges();
        bindPlayer();
        configureReadyController({
            streamUrl: 'https://example.test/live/zdf-hd.ts',
            title: 'ZDF HD',
            durationSeconds: 120,
        });

        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="embedded-mpv-previous-episode"]')
            )
        ).toBeNull();
        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="embedded-mpv-next-episode"]')
            )
        ).toBeNull();
        const liveBadge = fixture.debugElement.query(
            By.css('.embedded-mpv-player__live-badge')
        );
        expect(liveBadge).not.toBeNull();
        // Named on an element with a role, so the name is announced.
        expect(liveBadge.attributes['role']).toBe('img');
        // Live has nothing to seek: no ±10 buttons and no seek bar.
        expect(
            fixture.debugElement.query(
                By.css(
                    'button[aria-label="EMBEDDED_MPV.PLAYER.BACK_10_SECONDS"]'
                )
            )
        ).toBeNull();
        expect(
            fixture.debugElement.query(
                By.css(
                    'button[aria-label="EMBEDDED_MPV.PLAYER.FORWARD_10_SECONDS"]'
                )
            )
        ).toBeNull();
        expect(
            fixture.debugElement.query(By.css('.embedded-mpv-player__slider'))
        ).toBeNull();
    });

    it('omits the seek bar for live playback', () => {
        fixture.destroy();
        fixture = TestBed.createComponent(EmbeddedMpvPlayerHostComponent);
        fixture.componentInstance.playback = {
            streamUrl: 'https://example.test/live/101.ts',
            title: 'Example Live',
            isLive: true,
        };
        fixture.detectChanges();
        bindPlayer();
        configureReadyController({
            streamUrl: 'https://example.test/live/101.ts',
            title: 'Example Live',
            durationSeconds: null,
            recording: { active: true },
        });

        const timeline = fixture.debugElement.query(
            By.css('.embedded-mpv-player__timeline')
        );
        // A disabled seek bar beside the mute button reads as the volume
        // slider. The elapsed time, LIVE and the recording status stay, as
        // in the shared dock.
        expect(timeline.query(By.css('input'))).toBeNull();
        const time = timeline.query(By.css('.embedded-mpv-player__time'))
            .nativeElement.textContent;
        expect(time).toMatch(/\d+:\d{2}/);
        expect(time).toContain('EMBEDDED_MPV.PLAYER.LIVE_BADGE');
        expect(
            timeline.query(By.css('.embedded-mpv-player__recording-status'))
                .nativeElement.textContent
        ).toContain('REC');
    });

    it('offers jump to live right of play in the legacy dock for live MPEG-TS', () => {
        fixture.destroy();
        fixture = TestBed.createComponent(EmbeddedMpvPlayerHostComponent);
        fixture.componentInstance.playback = {
            streamUrl: 'https://example.test/live/101.ts',
            title: 'Example Live',
            isLive: true,
        };
        fixture.detectChanges();
        bindPlayer();
        const seekBy = vi.spyOn(controller, 'seekBy').mockResolvedValue(true);
        configureReadyController({
            streamUrl: 'https://example.test/live/101.ts',
            title: 'Example Live',
            durationSeconds: null,
            stats: { container: 'mpegts', bufferedAheadSeconds: 23 },
        });

        const transport = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.embedded-mpv-player__transport button'
            ) as NodeListOf<HTMLButtonElement>
        );
        expect(transport[1].dataset['testId']).toBe(
            'embedded-mpv-jump-to-live'
        );
        expect(transport[1].disabled).toBe(false);

        transport[1].click();
        expect(seekBy).toHaveBeenCalledWith(20);
        fixture.detectChanges();
        expect(
            fixture.debugElement.query(By.css('.embedded-mpv-player__feedback'))
        ).toBeNull();

        configureReadyController({
            streamUrl: 'https://example.test/live/101.m3u8',
            title: 'Example Live',
            durationSeconds: null,
            stats: { container: 'hls', bufferedAheadSeconds: 23 },
        });
        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="embedded-mpv-jump-to-live"]')
            )
        ).toBeNull();
    });

    it('re-evaluates instant()-based labels when the language changes', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: { PLAYER: { ENTER_FULLSCREEN: 'Enter fullscreen' } },
        });
        translate.use('en');
        expect(player.fullscreenLabel()).toBe('Enter fullscreen');

        translate.setTranslation('de', {
            EMBEDDED_MPV: { PLAYER: { ENTER_FULLSCREEN: 'Vollbild starten' } },
        });
        translate.use('de');

        // translate.instant() is invisible to the signal graph; the
        // translationsTick dependency must invalidate the computed.
        expect(player.fullscreenLabel()).toBe('Vollbild starten');
    });

    describe('timeline scrubbing', () => {
        const slider = () =>
            fixture.debugElement.query(By.css('.embedded-mpv-player__slider'))
                .nativeElement as HTMLInputElement;

        const dispatch = (type: string, value: string) => {
            slider().value = value;
            slider().dispatchEvent(new Event(type, { bubbles: true }));
            fixture.detectChanges();
        };

        it('previews the drag position locally without firing seeks', () => {
            const seekTo = vi
                .spyOn(controller, 'seekTo')
                .mockResolvedValue(undefined);

            dispatch('input', '55');
            dispatch('input', '60');

            expect(seekTo).not.toHaveBeenCalled();
            expect(player.timelineValue()).toBe(60);
            expect(fixture.nativeElement.textContent).toContain('01:00');
        });

        it('commits a single seek on release and returns to session position', () => {
            const seekTo = vi
                .spyOn(controller, 'seekTo')
                .mockResolvedValue(undefined);

            dispatch('input', '60');
            dispatch('change', '60');

            expect(seekTo).toHaveBeenCalledTimes(1);
            expect(seekTo).toHaveBeenCalledWith(60);
            expect(player.scrubPosition()).toBeNull();
            // Back to the session-reported position once the scrub ends.
            expect(player.timelineValue()).toBe(30);
        });

        it.each(['playing', 'paused'] as const)(
            'starts over with a seek while %s',
            (status) => {
                const seekTo = vi
                    .spyOn(controller, 'seekTo')
                    .mockResolvedValue(undefined);
                const retry = vi.spyOn(controller, 'retry');
                configureReadyController({ status });

                player.startOver();

                expect(seekTo).toHaveBeenCalledWith(0);
                expect(retry).not.toHaveBeenCalled();
            }
        );

        it.each(['error', 'loading', 'ended', 'idle'] as const)(
            'starts over with a reload from zero after %s, also on later retries',
            (status) => {
                const originalElectron = window.electron;
                window.electron = {} as typeof window.electron;
                const seekTo = vi.spyOn(controller, 'seekTo');
                const startSession = vi
                    .spyOn(controller, 'startSession')
                    .mockReturnValue(() => undefined);
                try {
                    fixture.componentInstance.playback.startTime = 60;
                    configureReadyController({ status });

                    player.startOver();
                    fixture.detectChanges();
                    expect(startSession.mock.lastCall?.[1]).toMatchObject({
                        startTime: 0,
                    });

                    player.retry();
                    fixture.detectChanges();
                    expect(startSession.mock.lastCall?.[1]).toMatchObject({
                        startTime: 0,
                    });
                    expect(seekTo).not.toHaveBeenCalled();

                    // The next video keeps its own resume point.
                    fixture.componentInstance.playback = {
                        ...fixture.componentInstance.playback,
                        startTime: 30,
                    };
                    fixture.changeDetectorRef.markForCheck();
                    fixture.detectChanges();
                    expect(startSession.mock.lastCall?.[1]).toMatchObject({
                        startTime: 30,
                    });
                } finally {
                    window.electron = originalElectron;
                }
            }
        );
    });

    describe('viewport click-to-pause', () => {
        const clickViewport = () => {
            fixture.debugElement
                .query(By.css('.embedded-mpv-player__viewport'))
                .nativeElement.dispatchEvent(
                    new MouseEvent('click', { bubbles: true })
                );
        };

        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('toggles pause after the double-click grace period', () => {
            const togglePaused = vi
                .spyOn(controller, 'togglePaused')
                .mockResolvedValue(undefined);

            clickViewport();
            expect(togglePaused).not.toHaveBeenCalled();

            vi.advanceTimersByTime(300);
            expect(togglePaused).toHaveBeenCalledTimes(1);
        });

        it('does not pause when the click turns into a double-click (fullscreen)', () => {
            const togglePaused = vi
                .spyOn(controller, 'togglePaused')
                .mockResolvedValue(undefined);

            clickViewport();
            fixture.debugElement
                .query(By.css('.embedded-mpv-player__viewport'))
                .nativeElement.dispatchEvent(
                    new MouseEvent('dblclick', { bubbles: true })
                );

            vi.advanceTimersByTime(300);
            expect(togglePaused).not.toHaveBeenCalled();
        });

        it('closes an open popover instead of pausing', () => {
            const togglePaused = vi
                .spyOn(controller, 'togglePaused')
                .mockResolvedValue(undefined);
            player.menus.open('audio');

            clickViewport();
            vi.advanceTimersByTime(300);

            expect(player.menus.anyOpen()).toBe(false);
            expect(togglePaused).not.toHaveBeenCalled();
        });

        it('ignores clicks while the session is loading', () => {
            const togglePaused = vi
                .spyOn(controller, 'togglePaused')
                .mockResolvedValue(undefined);
            controller.session.update((session) =>
                session ? { ...session, status: 'loading' } : session
            );
            fixture.detectChanges();

            clickViewport();
            vi.advanceTimersByTime(300);

            expect(togglePaused).not.toHaveBeenCalled();
        });
    });

    it('does not label VOD or episode playback as live while duration is loading', () => {
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      durationSeconds: null,
                  }
                : session
        );
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(
                By.css('.embedded-mpv-player__live-badge')
            )
        ).toBeNull();
        expect(fixture.nativeElement.textContent).toContain('--:--');
        expect(
            fixture.debugElement.query(
                By.css(
                    '.embedded-mpv-player__time [role="img"][aria-label="EMBEDDED_MPV.PLAYER.DURATION_UNKNOWN"]'
                )
            )?.nativeElement.textContent
        ).toBe('--:--');
        // Only live playback drops the seek bar; the elapsed time stays.
        expect(
            fixture.debugElement.query(By.css('.embedded-mpv-player__slider'))
                .nativeElement.disabled
        ).toBe(true);
        expect(
            fixture.debugElement.query(By.css('.embedded-mpv-player__time'))
                .nativeElement.textContent
        ).toContain('0:30');
    });

    it('offers the movie list beside Retry only while an alternative is available on error', () => {
        const host = fixture.componentInstance;
        host.playback = {
            ...host.playback,
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 1002,
                contentType: 'vod',
            },
            isLive: false,
        };
        fixture.detectChanges();
        const action = () =>
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLButtonElement>('.embedded-mpv-player__sources');
        configureReadyController({ status: 'error', error: 'HTTP 401' });
        expect(action()).toBeNull();
        const reveal = vi.fn();
        host.revealSourceList.set(reveal);
        fixture.detectChanges();
        const retry = vi.spyOn(controller, 'retry');
        expect(player.revealSourceList()).toBe(reveal);
        expect(player.isErrored()).toBe(true);
        expect(action()?.textContent).toContain('TRY_ANOTHER_SOURCE');
        action()?.click();
        expect(reveal).toHaveBeenCalledOnce();
        expect(retry).not.toHaveBeenCalled();
        configureReadyController({ status: 'loading' });
        expect(action()).toBeNull();
        configureReadyController({
            status: 'error',
            reconnect: {
                attempt: 1,
                maxAttempts: 6,
                nextAttemptAt: '2026-06-06T12:00:52Z',
            },
        });
        expect(action()).toBeNull();
        configureReadyController({ status: 'error', error: 'loading failed' });
        expect(action()).toBeTruthy();
        host.revealSourceList.set(undefined);
        fixture.detectChanges();
        expect(action()).toBeNull();
    });

    it('uses the same styled Retry action without source selection when loading stalls', () => {
        fixture.componentInstance.revealSourceList.set(vi.fn());
        configureReadyController({ status: 'loading' });
        controller.stalled.set(true);
        fixture.detectChanges();

        const alert: HTMLElement =
            fixture.nativeElement.querySelector('[role="alert"]');
        expect(alert.textContent).toContain('EMBEDDED_MPV.PLAYER.STALLED');
        expect(alert.querySelectorAll('button')).toHaveLength(1);
        const button = alert.querySelector<HTMLButtonElement>(
            'app-embedded-mpv-recovery-actions .embedded-mpv-player__retry'
        );
        expect(button).not.toBeNull();
        const retry = vi.spyOn(controller, 'retry');
        button?.click();
        expect(retry).toHaveBeenCalledOnce();
    });

    it('explains the HTTP error for the current attempt and clears it on retry', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PLAYBACK_DIAGNOSTICS: { HTTP_NOT_FOUND: 'Stream not found' },
        });
        translate.use('en');
        configureReadyController({ status: 'error', error: 'HTTP 404' });
        const alert = () =>
            fixture.nativeElement.querySelector('[role="alert"]');
        expect(alert().textContent).toContain('HTTP 404');
        expect(alert().textContent).toContain('Stream not found');
        translate.setTranslation('en', {
            PLAYBACK_DIAGNOSTICS: { HTTP_NOT_FOUND: 'Stream unavailable' },
        });
        fixture.detectChanges();
        expect(alert().textContent).toContain('Stream unavailable');
        configureReadyController({ status: 'loading' });
        expect(alert()).toBeNull();
        configureReadyController({ status: 'error', error: 'loading failed' });
        expect(alert().textContent).not.toMatch(/loading failed|404/i);
        expect(alert().textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.NETWORK_ERROR.TITLE'
        );
    });

    it('offers Retry when a live stream ends without a reconnect in progress', () => {
        fixture.componentInstance.playback = {
            ...fixture.componentInstance.playback,
            contentInfo: undefined,
            isLive: true,
        };
        fixture.detectChanges();
        controller.session.update((session) =>
            session ? { ...session, status: 'ended' } : session
        );
        fixture.detectChanges();

        const overlay = fixture.debugElement.query(
            By.css('.embedded-mpv-player__stalled')
        );
        expect(overlay).not.toBeNull();
        expect(overlay.nativeElement.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.STREAM_ENDED'
        );
        expect(overlay.query(By.css('button'))).not.toBeNull();
    });

    it('shows the reconnect attempt instead of the mpv error while the main process retries', () => {
        controller.session.update((session) =>
            session
                ? {
                      ...session,
                      status: 'error',
                      error: 'Connection reset by peer',
                      reconnect: {
                          attempt: 2,
                          maxAttempts: 6,
                          nextAttemptAt: '2026-06-06T12:00:04Z',
                      },
                  }
                : session
        );
        fixture.detectChanges();

        const overlay = fixture.debugElement.query(
            By.css('.embedded-mpv-player__stalled[data-reconnecting]')
        );
        expect(overlay).not.toBeNull();
        expect(overlay.nativeElement.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.RECONNECTING'
        );
        expect(overlay.nativeElement.textContent).not.toContain(
            'Connection reset by peer'
        );
        expect(overlay.query(By.css('button'))).not.toBeNull();

        controller.session.update((session) =>
            session
                ? { ...session, status: 'playing', reconnect: undefined }
                : session
        );
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.css('.embedded-mpv-player__stalled'))
        ).toBeNull();
    });
});
