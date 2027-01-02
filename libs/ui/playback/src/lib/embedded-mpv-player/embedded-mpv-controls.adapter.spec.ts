import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DEFAULT_ASPECT_PRESETS,
    DEFAULT_PLAYER_CAPABILITIES,
    DEFAULT_SPEED_PRESETS,
    createEmptyControlsState,
} from '../player-controls/player-controls-defaults';
import { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { EmbeddedMpvControlsAdapter } from './embedded-mpv-controls.adapter';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

const LIVE_PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/live',
    title: 'Live news',
};

const VOD_PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/movie',
    title: 'Movie',
    contentInfo: {
        contentXtreamId: 42,
        contentType: 'vod',
        playlistId: 'playlist-1',
    },
};

function supported(
    overrides: Partial<EmbeddedMpvSupport> = {}
): EmbeddedMpvSupport {
    return {
        supported: true,
        platform: 'darwin',
        engine: 'frame-copy',
        capabilities: {
            subtitles: true,
            playbackSpeed: true,
            aspectOverride: true,
            screenshot: false,
            recording: true,
            externalSubtitles: true,
            subtitleDelay: true,
            subtitleStyle: true,
            subtitlePosition: true,
        },
        ...overrides,
    };
}

function session(
    overrides: Partial<EmbeddedMpvSession> = {}
): EmbeddedMpvSession {
    return {
        id: 'session-1',
        title: 'Movie',
        streamUrl: VOD_PLAYBACK.streamUrl,
        status: 'playing',
        positionSeconds: 25,
        durationSeconds: 100,
        volume: 0.65,
        audioTracks: [
            {
                id: 1,
                title: 'English',
                selected: true,
                defaultTrack: true,
            },
            { id: 2, selected: false },
        ],
        selectedAudioTrackId: 1,
        subtitleTracks: [
            { id: 3, language: 'de', selected: true },
            { id: 4, selected: false },
        ],
        selectedSubtitleTrackId: 3,
        playbackSpeed: 1.25,
        aspectOverride: '16:9',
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
                RECONNECTING: `${prefix}Reconnecting {{attempt}}/{{maxAttempts}}`,
                STREAM_ENDED: `${prefix}Live stream ended`,
                CHECKING_SUPPORT: `${prefix}Checking support`,
                NOT_AVAILABLE: `${prefix}Not available`,
                LOADING_STREAM: `${prefix}Loading stream`,
                TRACK_DEFAULT: `${prefix}Default`,
                AUDIO_TRACK_FALLBACK: `${prefix}Audio {{index}}`,
                SUBTITLE_TRACK_FALLBACK: `${prefix}Subtitle {{index}}`,
            },
        },
    };
}

describe('EmbeddedMpvControlsAdapter', () => {
    let adapter: EmbeddedMpvControlsAdapter;
    let controller: ReturnType<typeof createController>;
    let playback: WritableSignal<ResolvedPortalPlayback>;
    let seriesNavigation: WritableSignal<SeriesPlaybackNavigation | null>;

    beforeEach(() => {
        localStorage.clear();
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

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', translations());
        translate.setDefaultLang('en');
        translate.use('en');

        adapter = TestBed.inject(EmbeddedMpvControlsAdapter);
        playback = signal(VOD_PLAYBACK);
        seriesNavigation = signal({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
    });

    function configure(): void {
        adapter.configure({
            playback,
            seriesNavigation,
            recordingFolder: signal('/recordings'),
        });
    }

    it('projects fit capability and forwards choices to the active player owner', () => {
        const mode = signal<'original' | 'crop' | 'stretch'>('original');
        const available = signal(true);
        const select = vi.fn();
        adapter.configure({
            playback,
            seriesNavigation,
            recordingFolder: signal('/recordings'),
            videoFit: { mode, available, select },
        });
        expect(adapter.capabilities().videoFit).toBe(true);
        adapter.commands.setVideoFit('stretch');
        expect(select).toHaveBeenCalledWith('stretch');
        mode.set('stretch');
        expect(adapter.state().videoFit).toBe('stretch');
        available.set(false);
        expect(adapter.capabilities().videoFit).toBe(false);
    });

    it('returns safe empty defaults before it is configured', () => {
        expect(adapter.capabilities()).toEqual(DEFAULT_PLAYER_CAPABILITIES);
        expect(adapter.state()).toEqual(createEmptyControlsState());
    });

    it('sends volume to the audio owner while transport stays on the selected view', () => {
        const audioOwner = createController();
        audioOwner.session.set(session({ volume: 0.4 }));
        const volumeCommandsEnabled = signal(false);
        adapter.configure({
            playback,
            seriesNavigation,
            recordingFolder: signal('/recordings'),
            volumeController: () => audioOwner,
            volumeCommandsEnabled,
        });

        expect(adapter.state().volume).toBe(0.4);
        adapter.commands.setVolume(0.8);
        expect(audioOwner.applyVolume).not.toHaveBeenCalled();

        volumeCommandsEnabled.set(true);
        adapter.commands.setVolume(0.6);
        adapter.commands.togglePlay();
        expect(audioOwner.applyVolume).toHaveBeenCalledWith(0.6);
        expect(controller.applyVolume).not.toHaveBeenCalled();
        expect(controller.togglePaused).toHaveBeenCalledTimes(1);
        expect(audioOwner.togglePaused).not.toHaveBeenCalled();
    });

    it('derives baseline, optional, and VOD series capabilities', () => {
        configure();

        expect(adapter.capabilities()).toEqual({
            seek: true,
            volume: true,
            audioTracks: true,
            subtitles: true,
            externalSubtitles: true,
            subtitleDelay: true,
            subtitleStyle: true,
            subtitlePosition: true,
            qualityLevels: false,
            playbackSpeed: true,
            aspectRatio: true,
            videoFit: false,
            recording: true,
            pictureInPicture: false,
            fullscreen: true,
            seriesNavigation: true,
            streamStats: false,
            liveEdge: false,
            pictureAdjust: false,
        });

        controller.support.set(
            supported({
                capabilities: {
                    subtitles: false,
                    playbackSpeed: false,
                    aspectOverride: false,
                    screenshot: true,
                    recording: false,
                },
            })
        );

        expect(adapter.capabilities()).toEqual({
            seek: true,
            volume: true,
            audioTracks: true,
            subtitles: false,
            externalSubtitles: false,
            subtitleDelay: false,
            subtitleStyle: false,
            subtitlePosition: false,
            qualityLevels: false,
            playbackSpeed: false,
            aspectRatio: false,
            videoFit: false,
            recording: false,
            pictureInPicture: false,
            fullscreen: true,
            seriesNavigation: true,
            streamStats: false,
            liveEdge: false,
            pictureAdjust: false,
        });
    });

    it('advertises stream stats only once mpv reports some', () => {
        configure();
        expect(adapter.capabilities().streamStats).toBe(false);
        expect(adapter.streamStats.sample()).toBeNull();

        controller.session.set(
            session({ videoWidth: 1920, videoHeight: 1080, stats: { fps: 25 } })
        );

        expect(adapter.capabilities().streamStats).toBe(true);
        expect(adapter.streamStats.sample()).toEqual(
            expect.objectContaining({ width: 1920, height: 1080, fps: 25 })
        );
    });

    it('uses semantic live detection and disables seek and series navigation for live playback', () => {
        configure();
        expect(adapter.state().isLive).toBe(false);

        playback.set({ ...LIVE_PLAYBACK, isLive: false });
        expect(adapter.state().isLive).toBe(false);

        playback.set({ ...VOD_PLAYBACK, isLive: true });

        expect(adapter.capabilities().seek).toBe(false);
        expect(adapter.capabilities().seriesNavigation).toBe(false);
        expect(adapter.state().isLive).toBe(true);
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().canSeek).toBe(false);
        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(false);
    });

    describe('jump to live edge', () => {
        const liveTs = (bufferedAheadSeconds: number) =>
            session({
                durationSeconds: null,
                stats: { container: 'mpegts', bufferedAheadSeconds },
            });

        beforeEach(() => {
            playback.set(LIVE_PLAYBACK);
            configure();
        });

        it('offers the jump only for live MPEG-TS', () => {
            controller.session.set(liveTs(23));
            expect(adapter.capabilities().liveEdge).toBe(true);

            controller.session.set(
                session({
                    stats: { container: 'hls', bufferedAheadSeconds: 23 },
                })
            );
            expect(adapter.capabilities().liveEdge).toBe(false);

            controller.session.set(liveTs(23));
            playback.set(VOD_PLAYBACK);
            expect(adapter.capabilities().liveEdge).toBe(false);
        });

        it('does nothing at or below the 3 s target, and jumps just above it', () => {
            controller.session.set(liveTs(3));
            expect(adapter.capabilities().liveEdge).toBe(true);
            expect(adapter.jumpToLiveEdge()).toBe(false);
            expect(controller.seekBy).not.toHaveBeenCalled();

            controller.session.set(liveTs(3.4));
            expect(adapter.jumpToLiveEdge()).toBe(true);
            expect(controller.seekBy).toHaveBeenCalledTimes(1);
            expect(controller.seekBy.mock.calls[0][0]).toBeCloseTo(0.4);
        });

        it('seeks forward through mpv by the buffer minus 3 s', () => {
            controller.session.set(liveTs(23));

            adapter.commands.jumpToLiveEdge();

            expect(controller.seekBy).toHaveBeenCalledWith(20);
        });

        it('ignores the command for HLS and VOD', () => {
            controller.session.set(
                session({
                    stats: { container: 'hls', bufferedAheadSeconds: 23 },
                })
            );
            expect(adapter.jumpToLiveEdge()).toBe(false);

            controller.session.set(liveTs(23));
            playback.set(VOD_PLAYBACK);
            expect(adapter.jumpToLiveEdge()).toBe(false);
            expect(controller.seekBy).not.toHaveBeenCalled();
        });
    });

    it('maps session state, presets, seekability, stalled state, and reactive series navigation', () => {
        configure();
        controller.stalled.set(true);

        expect(adapter.state()).toMatchObject({
            status: 'playing',
            statusMessage: '',
            stalled: true,
            positionSeconds: 25,
            durationSeconds: 100,
            isLive: false,
            canSeek: true,
            volume: 0.65,
            subtitlesEnabled: true,
            playbackSpeed: 1.25,
            speedPresets: DEFAULT_SPEED_PRESETS,
            aspectRatio: '16:9',
            aspectPresets: DEFAULT_ASPECT_PRESETS,
            pictureInPictureActive: false,
            canPictureInPicture: false,
            canPreviousEpisode: true,
            canNextEpisode: false,
        });

        seriesNavigation.set({
            canPrevious: false,
            canNext: true,
            autoplayEnabled: false,
        });
        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(true);

        controller.session.set(
            session({ positionSeconds: -5, durationSeconds: 0 })
        );
        expect(adapter.state().positionSeconds).toBe(0);
        expect(adapter.state().canSeek).toBe(false);
    });

    it('uses the stored volume when there is no session', () => {
        localStorage.setItem('volume', '0.35');
        controller.session.set(null);
        controller.support.set(supported());
        configure();

        expect(adapter.state().volume).toBe(0.35);
    });

    it('uses translated existing helpers for audio and subtitle labels', () => {
        configure();

        expect(adapter.state().audioTracks).toEqual([
            {
                id: 1,
                label: 'English · Default',
                selected: true,
                title: 'English',
            },
            { id: 2, label: 'Audio 2', selected: false },
        ]);
        expect(adapter.state().subtitleTracks).toEqual([
            { id: 3, label: 'de', selected: true, language: 'de' },
            { id: 4, label: 'Subtitle 2', selected: false },
        ]);
    });

    it('maps support and session statuses with detailed and translated fallback messages', () => {
        configure();

        controller.support.set(null);
        expect(adapter.state()).toMatchObject({
            status: 'loading',
            statusMessage: 'Checking support',
        });

        controller.support.set({
            supported: false,
            platform: 'linux',
            reason: 'libmpv is missing',
        });
        expect(adapter.state()).toMatchObject({
            status: 'idle',
            statusMessage: 'libmpv is missing',
        });

        controller.support.set({ supported: false, platform: 'linux' });
        expect(adapter.state().statusMessage).toBe('Not available');

        controller.support.set(supported());
        controller.session.set(null);
        expect(adapter.state()).toMatchObject({
            status: 'loading',
            statusMessage: 'Loading stream',
        });

        controller.session.set(session({ status: 'loading' }));
        expect(adapter.state()).toMatchObject({
            status: 'loading',
            statusMessage: 'Loading stream',
        });

        for (const status of ['playing', 'paused', 'idle'] as const) {
            controller.session.set(session({ status }));
            expect(adapter.state()).toMatchObject({
                status,
                statusMessage: '',
            });
        }

        for (const status of ['ended', 'closed'] as const) {
            controller.session.set(session({ status }));
            expect(adapter.state()).toMatchObject({
                status: 'ended',
                statusMessage: '',
            });
        }

        controller.session.set(
            session({ status: 'error', error: 'Decoder exploded' })
        );
        expect(adapter.state()).toMatchObject({
            status: 'error',
            statusMessage: 'Decoder exploded',
        });

        controller.session.set(session({ status: 'error', error: undefined }));
        expect(adapter.state().statusMessage).toBe('Playback failed');

        controller.session.set(session({ status: 'error', error: 'HTTP 511' }));
        expect(adapter.state().statusMessage).toBe(
            'HTTP 511\nPLAYBACK_DIAGNOSTICS.HTTP_NETWORK_AUTH'
        );
        for (const error of [
            'HTTP 404 provider details',
            'HTTP 200',
            'Failed to open https://media.test/movie',
        ]) {
            controller.session.set(session({ status: 'error', error }));
            expect(adapter.state().statusMessage).toBe('Playback failed');
        }

        playback.set({ ...LIVE_PLAYBACK, isLive: true });
        controller.session.set(session({ status: 'ended' }));
        expect(adapter.state()).toMatchObject({
            status: 'error',
            statusMessage: 'Live stream ended',
        });
        playback.set({ ...VOD_PLAYBACK, isLive: false });

        controller.session.set(
            session({
                status: 'error',
                error: 'Decoder exploded',
                reconnect: {
                    attempt: 3,
                    maxAttempts: 6,
                    nextAttemptAt: '2026-09-03T10:00:08Z',
                },
            })
        );
        expect(adapter.state()).toMatchObject({
            status: 'loading',
            statusMessage: 'Reconnecting 3/6',
        });
    });

    it('delegates every non-recording shared-controls command', () => {
        configure();

        expect(() => adapter.commands.togglePictureInPicture()).not.toThrow();
        adapter.commands.togglePlay();
        adapter.commands.seekTo(45);
        adapter.commands.seekBy(-10);
        adapter.commands.setVolume(0.4);
        adapter.commands.setAudioTrack(2);
        adapter.commands.setSubtitleTrack(-1);
        adapter.commands.setPlaybackSpeed(1.5);
        adapter.commands.setAspectRatio('4:3');

        expect(controller.togglePaused).toHaveBeenCalledTimes(1);
        expect(controller.seekTo).toHaveBeenCalledWith(45);
        expect(controller.seekBy).toHaveBeenCalledWith(-10);
        expect(controller.applyVolume).toHaveBeenCalledWith(0.4);
        expect(controller.setAudioTrack).toHaveBeenCalledWith(2);
        expect(controller.setSubtitleTrack).toHaveBeenCalledWith(-1);
        expect(controller.setSpeed).toHaveBeenCalledWith(1.5);
        expect(controller.setAspect).toHaveBeenCalledWith('4:3');
    });
});
