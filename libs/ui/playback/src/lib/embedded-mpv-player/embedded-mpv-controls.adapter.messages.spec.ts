import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { EmbeddedMpvControlsAdapter } from './embedded-mpv-controls.adapter';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

const LIVE_PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/live',
    title: 'Live news',
    isLive: true,
};

const VOD_PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/movie',
    title: 'Movie',
    isLive: false,
    contentInfo: {
        contentXtreamId: 42,
        contentType: 'vod',
        playlistId: 'playlist-1',
    },
};

function supported(recording = true): EmbeddedMpvSupport {
    return {
        supported: true,
        platform: 'darwin',
        engine: 'frame-copy',
        capabilities: {
            subtitles: true,
            playbackSpeed: true,
            aspectOverride: true,
            screenshot: false,
            recording,
        },
    };
}

function session(
    overrides: Partial<EmbeddedMpvSession> = {}
): EmbeddedMpvSession {
    return {
        id: 'session-1',
        title: LIVE_PLAYBACK.title,
        streamUrl: LIVE_PLAYBACK.streamUrl,
        status: 'playing',
        positionSeconds: 0,
        durationSeconds: null,
        volume: 1,
        audioTracks: [{ id: 1, selected: true }],
        selectedAudioTrackId: 1,
        subtitleTracks: [],
        selectedSubtitleTrackId: null,
        playbackSpeed: 1,
        aspectOverride: 'no',
        recording: { active: false },
        startedAt: '2026-07-16T10:00:00.000Z',
        updatedAt: '2026-07-16T10:00:01.000Z',
        ...overrides,
    };
}

function createController() {
    return {
        support: signal<EmbeddedMpvSupport | null>(supported()),
        session: signal<EmbeddedMpvSession | null>(session()),
        stalled: signal(false),
        togglePaused: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        seekTo: vi
            .fn<(...args: [number]) => Promise<void>>()
            .mockResolvedValue(undefined),
        seekBy: vi
            .fn<(...args: [number]) => Promise<boolean>>()
            .mockResolvedValue(true),
        applyVolume: vi
            .fn<(...args: [number]) => Promise<void>>()
            .mockResolvedValue(undefined),
        setAudioTrack: vi
            .fn<(...args: [number]) => Promise<void>>()
            .mockResolvedValue(undefined),
        setSubtitleTrack: vi
            .fn<(...args: [number]) => Promise<void>>()
            .mockResolvedValue(undefined),
        setSpeed: vi
            .fn<(...args: [number]) => Promise<void>>()
            .mockResolvedValue(undefined),
        setAspect: vi
            .fn<(...args: [string]) => Promise<void>>()
            .mockResolvedValue(undefined),
        startRecording: vi
            .fn<
                (
                    ...args: [string | undefined, string]
                ) => Promise<EmbeddedMpvSession['recording'] | null>
            >()
            .mockResolvedValue(null),
        stopRecording: vi
            .fn<() => Promise<EmbeddedMpvSession['recording'] | null>>()
            .mockResolvedValue(null),
    };
}

function translations(prefix = ''): object {
    return {
        EMBEDDED_MPV: {
            PLAYER: {
                PLAYBACK_FAILED: `${prefix}Playback failed`,
                CHECKING_SUPPORT: `${prefix}Checking support`,
                NOT_AVAILABLE: `${prefix}Not available`,
                LOADING_STREAM: `${prefix}Loading stream`,
                TRACK_DEFAULT: `${prefix}Default`,
                AUDIO_TRACK_FALLBACK: `${prefix}Audio {{index}}`,
                SUBTITLE_TRACK_FALLBACK: `${prefix}Subtitle {{index}}`,
                RECORDING_FAILED_TO_START: `${prefix}Failed to start recording`,
                RECORDING_FAILED_TO_STOP: `${prefix}Failed to stop recording`,
                SAVED_TO: `${prefix}Saved to {{path}}`,
            },
        },
    };
}

async function flushPromises(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('EmbeddedMpvControlsAdapter recording messages and lifecycle', () => {
    let adapter: EmbeddedMpvControlsAdapter;
    let controller: ReturnType<typeof createController>;
    let translate: TranslateService;
    let playback: WritableSignal<ResolvedPortalPlayback>;
    let seriesNavigation: WritableSignal<SeriesPlaybackNavigation | null>;
    let recordingFolder: WritableSignal<string>;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-07-16T10:00:10.000Z'));

        controller = createController();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                EmbeddedMpvControlsAdapter,
                {
                    provide: EmbeddedMpvSessionController,
                    useValue: controller,
                },
            ],
        });

        translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', translations());
        translate.setDefaultLang('en');
        translate.use('en');

        adapter = TestBed.inject(EmbeddedMpvControlsAdapter);
        playback = signal(LIVE_PLAYBACK);
        seriesNavigation = signal(null);
        recordingFolder = signal('/recordings');
        adapter.configure({
            playback,
            seriesNavigation,
            recordingFolder,
        });
        TestBed.tick();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        vi.useRealTimers();
    });

    it('guards recording unless playback is live and recording is supported', async () => {
        playback.set(VOD_PLAYBACK);
        adapter.commands.toggleRecording();
        await flushPromises();
        expect(controller.startRecording).not.toHaveBeenCalled();

        playback.set(LIVE_PLAYBACK);
        controller.support.set(supported(false));
        adapter.commands.toggleRecording();
        await flushPromises();
        expect(controller.startRecording).not.toHaveBeenCalled();

        controller.support.set(supported(true));
        controller.session.set(session({ status: 'error' }));
        adapter.commands.toggleRecording();
        await flushPromises();
        expect(controller.startRecording).not.toHaveBeenCalled();
    });

    it('computes recording elapsed time and refreshes it every second', () => {
        controller.session.set(
            session({
                recording: {
                    active: true,
                    startedAt: '2026-07-16T10:00:00.000Z',
                },
            })
        );
        TestBed.tick();

        expect(adapter.state().recording).toMatchObject({
            active: true,
            elapsedSeconds: 10,
        });

        vi.advanceTimersByTime(1000);
        expect(adapter.state().recording.elapsedSeconds).toBe(11);

        controller.session.set(
            session({
                recording: {
                    active: true,
                    startedAt: 'not-a-date',
                },
            })
        );
        expect(adapter.state().recording.elapsedSeconds).toBe(0);
    });

    it('reacts to active-language changes', () => {
        expect(adapter.state().audioTracks[0].label).toBe('Audio 1');

        translate.setTranslation('de', translations('DE '));
        translate.use('de');

        expect(adapter.state().audioTracks[0].label).toBe('DE Audio 1');
    });

    it('reacts when translations for the active language change', () => {
        expect(adapter.state().audioTracks[0].label).toBe('Audio 1');

        translate.setTranslation('en', translations('Updated '));

        expect(adapter.state().audioTracks[0].label).toBe('Updated Audio 1');
    });

    it('reacts when the default language changes', () => {
        translate.setTranslation('de', translations('DE '));
        translate.use('');
        translate.setDefaultLang('en');
        expect(adapter.state().audioTracks[0].label).toBe('Audio 1');

        translate.setDefaultLang('de');

        expect(adapter.state().audioTracks[0].label).toBe('DE Audio 1');
    });

    it('forwards the host recording metadata into the start command', async () => {
        const metadata = {
            channelName: 'Channel One',
            playlistId: 'playlist-a',
            sourceType: 'm3u' as const,
            currentProgram: {
                title: 'Evening News',
                start: '2026-07-16T10:00:00.000Z',
                stop: '2026-07-16T11:00:00.000Z',
            },
        };
        adapter.configure({
            playback,
            seriesNavigation,
            recordingFolder,
            recordingMetadata: signal(metadata),
        });
        TestBed.tick();

        adapter.commands.toggleRecording();
        await flushPromises();

        expect(controller.startRecording).toHaveBeenCalledWith(
            '/recordings',
            LIVE_PLAYBACK.title,
            metadata
        );
    });

    it('relocalizes saved feedback for every translate event source', async () => {
        const targetPath = '/recordings/live.ts';
        controller.session.set(
            session({ recording: { active: true, targetPath } })
        );
        adapter.commands.toggleRecording();
        await flushPromises();
        controller.session.set(
            session({ recording: { active: false, targetPath } })
        );
        TestBed.tick();
        expect(adapter.state().recording.message).toBe(
            `Saved to ${targetPath}`
        );

        translate.setTranslation('de', translations('DE '));
        translate.use('de');
        expect(adapter.state().recording.message).toBe(
            `DE Saved to ${targetPath}`
        );

        translate.setTranslation('de', translations('Updated '));
        expect(adapter.state().recording.message).toBe(
            `Updated Saved to ${targetPath}`
        );

        translate.setTranslation('fr', translations('FR '));
        translate.use('');
        translate.setDefaultLang('fr');
        expect(adapter.state().recording.message).toBe(
            `FR Saved to ${targetPath}`
        );
    });

    it('times out and relocalizes generic feedback for every translate event source', async () => {
        adapter.commands.toggleRecording();
        await flushPromises();
        vi.advanceTimersByTime(5000);
        expect(adapter.state().recording.message).toBe(
            'Failed to start recording'
        );

        translate.setTranslation('de', translations('DE '));
        translate.use('de');
        expect(adapter.state().recording.message).toBe(
            'DE Failed to start recording'
        );

        translate.setTranslation('de', translations('Updated '));
        expect(adapter.state().recording.message).toBe(
            'Updated Failed to start recording'
        );

        translate.setTranslation('fr', translations('FR '));
        translate.use('');
        translate.setDefaultLang('fr');
        expect(adapter.state().recording.message).toBe(
            'FR Failed to start recording'
        );
    });

    it('retains the pre-stop path and protects newer feedback from the saved timer', async () => {
        const targetPath = '/recordings/original.ts';
        controller.session.set(
            session({ recording: { active: true, targetPath } })
        );
        adapter.commands.toggleRecording();
        await flushPromises();
        controller.session.set(session({ recording: { active: false } }));
        TestBed.tick();
        expect(adapter.state().recording.message).toBe(
            `Saved to ${targetPath}`
        );

        adapter.commands.toggleRecording();
        await flushPromises();
        controller.session.set(
            session({
                recording: {
                    active: false,
                    error: 'Newer addon failure',
                },
            })
        );
        TestBed.tick();
        vi.advanceTimersByTime(5000);

        expect(adapter.state().recording.message).toBe('Newer addon failure');
    });

    it('does not restart the elapsed interval for position-only snapshots', () => {
        const setIntervalSpy = vi.spyOn(window, 'setInterval');
        const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
        controller.session.set(
            session({
                recording: {
                    active: true,
                    startedAt: '2026-07-16T10:00:00.000Z',
                },
            })
        );
        TestBed.tick();

        controller.session.set(
            session({
                positionSeconds: 1,
                recording: {
                    active: true,
                    startedAt: '2026-07-16T10:00:00.000Z',
                },
            })
        );
        TestBed.tick();
        controller.session.set(
            session({
                positionSeconds: 2,
                recording: {
                    active: true,
                    startedAt: '2026-07-16T10:00:00.000Z',
                },
            })
        );
        TestBed.tick();

        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        expect(clearIntervalSpy).not.toHaveBeenCalled();
        setIntervalSpy.mockRestore();
        clearIntervalSpy.mockRestore();
    });

    it('clears an active elapsed interval on destruction', () => {
        const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
        controller.session.set(
            session({
                recording: {
                    active: true,
                    startedAt: '2026-07-16T10:00:00.000Z',
                },
            })
        );
        TestBed.tick();

        TestBed.resetTestingModule();

        expect(clearIntervalSpy).toHaveBeenCalled();
        clearIntervalSpy.mockRestore();
    });
});
