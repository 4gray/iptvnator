import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { RecordingsService } from '@iptvnator/services';
import type {
    DvrStartRecordingResult,
    ElectronBridgeErrorResult,
    ElectronRecordingItem,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { ControlsFeedback } from './controls-feedback';
import type { PlayerTrack } from './player-controls.model';
import { WEB_VIDEO_DVR_CONTEXT } from './web-video-controls-dvr.context';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';

/**
 * Builds a jsdom `<video>` whose readonly media props (duration, readyState,
 * paused, ended, error, seekable) can be overridden per-test.
 */
function createVideo(
    overrides: Partial<{
        duration: number;
        readyState: number;
        networkState: number;
        paused: boolean;
        ended: boolean;
        error: MediaError | null;
        seekableLength: number;
        muted: boolean;
        volume: number;
        currentTime: number;
        playbackRate: number;
    }> = {}
): HTMLVideoElement {
    const video = document.createElement('video');
    const define = (prop: string, value: unknown) =>
        Object.defineProperty(video, prop, {
            configurable: true,
            writable: true,
            value,
        });
    define('duration', overrides.duration ?? NaN);
    define('readyState', overrides.readyState ?? 4);
    define('networkState', overrides.networkState ?? 1);
    define('paused', overrides.paused ?? false);
    define('ended', overrides.ended ?? false);
    define('error', overrides.error ?? null);
    define('seekable', { length: overrides.seekableLength ?? 0 });
    define('muted', overrides.muted ?? false);
    define('volume', overrides.volume ?? 1);
    define('currentTime', overrides.currentTime ?? 0);
    define('playbackRate', overrides.playbackRate ?? 1);
    define('play', jest.fn().mockResolvedValue(undefined));
    define('pause', jest.fn());
    return video;
}

describe('WebVideoControlsAdapter', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('applies fit through the controller command and remembers the fullscreen owner', () => {
        const owner = document.createElement('div');
        const video = createVideo();
        video.style.objectFit = 'contain';
        adapter.setContext({
            seriesNavigation: signal(null),
            fitOwner: signal(owner),
        });
        adapter.attach(video);
        expect(adapter.capabilities().videoFit).toBe(true);
        adapter.commands.setVideoFit('crop');
        expect(video.style.objectFit).toBe('cover');
        expect(adapter.state().videoFit).toBe('crop');
        adapter.detach();
        expect(video.style.objectFit).toBe('contain');
        const replacement = createVideo();
        adapter.attach(replacement);
        expect(replacement.style.objectFit).toBe('cover');
        adapter.commands.setVideoFit('original');
        expect(replacement.style.objectFit).toBe('');
        expect(adapter.state().videoFit).toBe('original');
    });

    it('applies fit without a fullscreen owner', () => {
        const video = createVideo();
        adapter.attach(video);
        adapter.commands.setVideoFit('stretch');
        expect(video.style.objectFit).toBe('fill');
        expect(adapter.state().videoFit).toBe('stretch');
    });

    it('maps a playing VOD video to state with seek + finite duration', () => {
        const video = createVideo({
            duration: 120,
            seekableLength: 1,
            currentTime: 30,
            volume: 0.6,
        });
        adapter.attach(video, { isLive: () => false });

        const state = adapter.state();
        expect(state.status).toBe('playing');
        expect(state.positionSeconds).toBe(30);
        expect(state.durationSeconds).toBe(120);
        expect(state.isLive).toBe(false);
        expect(state.canSeek).toBe(true);
        expect(state.volume).toBe(0.6);
    });

    it('reports a paused video and a muted volume of 0', () => {
        const video = createVideo({ paused: true, muted: true, volume: 0.8 });
        adapter.attach(video, { isLive: () => false });

        const state = adapter.state();
        expect(state.status).toBe('paused');
        expect(state.volume).toBe(0);
    });

    it('treats infinite-duration sources as live with no seek', () => {
        const video = createVideo({ duration: Infinity });
        adapter.attach(video);

        const state = adapter.state();
        expect(state.isLive).toBe(true);
        expect(state.durationSeconds).toBeNull();
        expect(state.canSeek).toBe(false);
    });

    it('prefers getDuration over the element duration (raw-TS VOD)', () => {
        // mpegts VOD: <video>.duration stays Infinity, real duration on player.
        const video = createVideo({ duration: Infinity, seekableLength: 1 });
        adapter.attach(video, { getDuration: () => 164.072 });

        const state = adapter.state();
        expect(state.isLive).toBe(false);
        expect(state.durationSeconds).toBe(164.072);
        expect(state.canSeek).toBe(true);
    });

    it('falls back to the element duration when getDuration returns NaN', () => {
        const video = createVideo({ duration: 90, seekableLength: 1 });
        adapter.attach(video, { getDuration: () => NaN });

        const state = adapter.state();
        expect(state.isLive).toBe(false);
        expect(state.durationSeconds).toBe(90);
    });

    it('is not stalled when paused with partial data, but stalls while buffering', () => {
        const paused = createVideo({
            paused: true,
            readyState: 2,
            duration: 120,
        });
        adapter.attach(paused, { isLive: () => false });
        expect(adapter.state().stalled).toBe(false);

        const buffering = createVideo({
            paused: false,
            ended: false,
            readyState: 2,
            duration: 120,
        });
        const bufferingAdapter = new WebVideoControlsAdapter();
        bufferingAdapter.attach(buffering, { isLive: () => false });
        expect(bufferingAdapter.state().stalled).toBe(true);
        bufferingAdapter.detach();
    });

    it('maps error and ended status from the video element', () => {
        const errorVideo = createVideo({
            error: { code: 4 } as MediaError,
        });
        adapter.attach(errorVideo);
        expect(adapter.state().status).toBe('error');

        const endedAdapter = new WebVideoControlsAdapter();
        endedAdapter.attach(createVideo({ ended: true }));
        expect(endedAdapter.state().status).toBe('ended');
        endedAdapter.detach();
    });

    it('recomputes state when media events fire', () => {
        const video = createVideo({ paused: true });
        adapter.attach(video, { isLive: () => false });
        expect(adapter.state().status).toBe('paused');

        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });
        video.dispatchEvent(new Event('play'));
        expect(adapter.state().status).toBe('playing');
    });

    it('refreshes cached engine getter state only when explicitly invalidated', () => {
        let audioTracks: PlayerTrack[] = [
            { id: 0, label: 'English', selected: true },
        ];
        let subtitleTracks: PlayerTrack[] = [];
        let duration = 90;
        let live = false;
        const video = createVideo({ duration: 90, seekableLength: 1 });
        adapter.attach(video, {
            getAudioTracks: () => audioTracks,
            setAudioTrack: jest.fn(),
            getSubtitleTracks: () => subtitleTracks,
            setSubtitleTrack: jest.fn(),
            getDuration: () => duration,
            isLive: () => live,
        });

        expect(adapter.capabilities().audioTracks).toBe(false);
        expect(adapter.capabilities().subtitles).toBe(false);
        expect(adapter.state().durationSeconds).toBe(90);
        expect(adapter.state().isLive).toBe(false);

        audioTracks = [
            { id: 0, label: 'English', selected: true },
            { id: 1, label: 'German', selected: false },
        ];
        subtitleTracks = [{ id: 2, label: 'English', selected: true }];
        duration = 180;
        live = true;

        expect(adapter.capabilities().audioTracks).toBe(false);
        expect(adapter.capabilities().subtitles).toBe(false);
        expect(adapter.state().durationSeconds).toBe(90);
        expect(adapter.state().isLive).toBe(false);

        adapter.refresh();

        expect(adapter.capabilities().audioTracks).toBe(true);
        expect(adapter.capabilities().subtitles).toBe(true);
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().isLive).toBe(true);
        expect(adapter.state().audioTracks).toEqual(audioTracks);
        expect(adapter.state().subtitleTracks).toEqual(subtitleTracks);
    });

    it('delegates play/pause/seek/volume/speed commands to the element', () => {
        const video = createVideo({ duration: 100, paused: true });
        adapter.attach(video, { isLive: () => false });

        adapter.commands.togglePlay();
        expect(video.play).toHaveBeenCalled();

        adapter.commands.seekTo(42);
        expect(video.currentTime).toBe(42);

        adapter.commands.seekBy(10);
        expect(video.currentTime).toBe(52);

        adapter.commands.setVolume(0.25);
        expect(video.volume).toBe(0.25);
        expect(video.muted).toBe(false);

        adapter.commands.setVolume(0);
        expect(video.muted).toBe(true);

        adapter.commands.setPlaybackSpeed(1.5);
        expect(video.playbackRate).toBe(1.5);
    });

    it('clamps seekTo to the finite duration', () => {
        const video = createVideo({ duration: 60 });
        adapter.attach(video, { isLive: () => false });

        adapter.commands.seekTo(999);
        expect(video.currentTime).toBe(60);
        adapter.commands.seekTo(-5);
        expect(video.currentTime).toBe(0);
    });

    it('gates capabilities: recording always false, aspectRatio false', () => {
        adapter.attach(createVideo({ duration: 100 }), {
            isLive: () => false,
        });
        const caps = adapter.capabilities();
        expect(caps.recording).toBe(false);
        expect(caps.aspectRatio).toBe(false);
        expect(caps.seek).toBe(true);
        expect(caps.volume).toBe(true);
        expect(caps.playbackSpeed).toBe(true);
        expect(caps.fullscreen).toBe(true);
    });

    it('enables audioTracks only when more than one track is exposed', () => {
        const single: PlayerTrack[] = [{ id: 0, label: 'EN', selected: true }];
        const multi: PlayerTrack[] = [
            { id: 0, label: 'EN', selected: true },
            { id: 1, label: 'DE', selected: false },
        ];

        adapter.attach(createVideo(), {
            getAudioTracks: () => single,
            setAudioTrack: jest.fn(),
        });
        expect(adapter.capabilities().audioTracks).toBe(false);

        const multiAdapter = new WebVideoControlsAdapter();
        multiAdapter.attach(createVideo(), {
            getAudioTracks: () => multi,
            setAudioTrack: jest.fn(),
        });
        expect(multiAdapter.capabilities().audioTracks).toBe(true);
        expect(multiAdapter.state().audioTracks).toEqual(multi);
        multiAdapter.detach();
    });

    it('enables subtitles when any subtitle track is present', () => {
        const subtitles: PlayerTrack[] = [
            { id: 0, label: 'EN', selected: true },
        ];
        adapter.attach(createVideo(), {
            getSubtitleTracks: () => subtitles,
            setSubtitleTrack: jest.fn(),
        });
        expect(adapter.capabilities().subtitles).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(true);
    });

    it('refreshes track state after synchronous selection commands', () => {
        let audioTracks: PlayerTrack[] = [
            { id: 1, label: 'English', selected: true },
            { id: 2, label: 'German', selected: false },
        ];
        let subtitleTracks: PlayerTrack[] = [
            { id: 3, label: 'English', selected: false },
        ];
        const setAudioTrack = jest.fn((id: number) => {
            audioTracks = audioTracks.map((track) => ({
                ...track,
                selected: track.id === id,
            }));
        });
        const setSubtitleTrack = jest.fn((id: number) => {
            subtitleTracks = subtitleTracks.map((track) => ({
                ...track,
                selected: track.id === id,
            }));
        });
        adapter.attach(createVideo(), {
            getAudioTracks: () => audioTracks,
            setAudioTrack,
            getSubtitleTracks: () => subtitleTracks,
            setSubtitleTrack,
        });
        expect(adapter.state().audioTracks[0].selected).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(false);

        adapter.commands.setAudioTrack(2);
        adapter.commands.setSubtitleTrack(3);

        expect(setAudioTrack).toHaveBeenCalledWith(2);
        expect(setSubtitleTrack).toHaveBeenCalledWith(3);
        expect(adapter.state().audioTracks[1].selected).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(true);
    });

    it('gates series navigation on context + VOD', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        const video = createVideo({ duration: 100 });
        adapter.attach(video, { isLive: () => false });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.capabilities().seriesNavigation).toBe(true);
        expect(adapter.state().canPreviousEpisode).toBe(true);
        expect(adapter.state().canNextEpisode).toBe(false);
    });

    it('reflects host series-navigation signal updates made AFTER setContext', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: false,
            canNext: false,
            autoplayEnabled: true,
        });
        const video = createVideo({ duration: 100 });
        adapter.attach(video, { isLive: () => false });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(false);

        // Host pushes an update to the SAME signal after setContext.
        nav.set({ canPrevious: true, canNext: true, autoplayEnabled: true });

        expect(adapter.capabilities().seriesNavigation).toBe(true);
        expect(adapter.state().canPreviousEpisode).toBe(true);
        expect(adapter.state().canNextEpisode).toBe(true);

        // Clearing the navigation reactively disables the capability.
        nav.set(null);
        expect(adapter.capabilities().seriesNavigation).toBe(false);
    });

    it('disables series navigation for live streams', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: true,
            autoplayEnabled: true,
        });
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.capabilities().seriesNavigation).toBe(false);
        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(false);
    });

    it('removes listeners on detach', () => {
        const video = createVideo();
        const removeSpy = jest.spyOn(video, 'removeEventListener');
        adapter.attach(video);
        adapter.detach();
        expect(removeSpy).toHaveBeenCalledWith('play', expect.any(Function));
        expect(removeSpy).toHaveBeenCalledWith(
            'timeupdate',
            expect.any(Function)
        );
    });
});

describe('WebVideoControlsAdapter DVR recording', () => {
    const LIVE_CHANNEL_A: ResolvedPortalPlayback = {
        streamUrl: 'https://stream.example.test/live/ch-a.m3u8',
        liveAutoTsUrl: 'https://stream.example.test/live/ch-a.ts',
        title: 'News One',
        isLive: true,
        userAgent: 'PlayerAgent/1.0',
        referer: 'https://portal.example.test/ref',
        origin: 'https://portal.example.test',
        headers: {
            'User-Agent': 'PlayerAgent/1.0',
            Authorization: 'Bearer secret-token',
        },
        catalogIdentity: {
            playlistId: 'pl-1',
            type: 'live',
            id: 101,
        },
    };
    const META_A: RecordingStartMetadata = {
        channelName: 'News One',
        playlistId: 'pl-1',
        sourceType: 'xtream',
        epgChannelId: 'news.one',
        sourceItemKey: 'xtream:pl-1:101',
    };
    const LIVE_CHANNEL_B: ResolvedPortalPlayback = {
        streamUrl: 'https://stream.example.test/live/ch-b.ts',
        title: 'Sports Two',
        isLive: true,
        catalogIdentity: {
            playlistId: 'pl-1',
            type: 'live',
            id: 202,
        },
    };
    const META_B: RecordingStartMetadata = {
        channelName: 'Sports Two',
        playlistId: 'pl-1',
        sourceType: 'xtream',
        epgChannelId: 'sports.two',
        sourceItemKey: 'xtream:pl-1:202',
    };

    let playbackSignal: ReturnType<typeof signal<ResolvedPortalPlayback>>;
    let folderSignal: ReturnType<typeof signal<string>>;
    let metadataSignal: ReturnType<typeof signal<RecordingStartMetadata | null>>;
    let supportsDvrSignal: ReturnType<typeof signal<boolean>>;
    let recordingsSignal: ReturnType<typeof signal<ElectronRecordingItem[]>>;
    let startDvrRecording: jest.Mock<Promise<DvrStartRecordingResult>, [unknown]>;
    let stopRecording: jest.Mock<Promise<ElectronBridgeErrorResult>, [number]>;
    let emitRecordingStopped: jest.Mock<void, [RecordingStoppedEvent]>;
    let adapter: WebVideoControlsAdapter;
    let translate: TranslateService;

    function createAdapter(withContext = true): WebVideoControlsAdapter {
        playbackSignal = signal<ResolvedPortalPlayback>(LIVE_CHANNEL_A);
        folderSignal = signal('/recordings');
        metadataSignal = signal<RecordingStartMetadata | null>(META_A);
        supportsDvrSignal = signal(true);
        recordingsSignal = signal<ElectronRecordingItem[]>([]);
        startDvrRecording = jest.fn(async (_payload: unknown) => ({
            success: true,
            id: 10,
            filePath: '/recordings/News One.ts',
        }));
        stopRecording = jest.fn(async (_recordingId: number) => ({
            success: true,
        }));
        emitRecordingStopped = jest.fn();

        const recordingsServiceMock = {
            supportsDvr: supportsDvrSignal,
            findActiveRecordingForChannel: jest.fn(
                (criteria: {
                    sourceItemKey?: string | null;
                    playlistId?: string | null;
                    epgChannelId?: string | null;
                    channelName?: string | null;
                }) =>
                    recordingsSignal().find((item) => {
                        if (item.status !== 'recording') return false;
                        if (criteria.sourceItemKey && item.sourceItemKey) {
                            return criteria.sourceItemKey === item.sourceItemKey;
                        }
                        return (
                            item.playlistId === criteria.playlistId &&
                            item.epgChannelId === criteria.epgChannelId
                        );
                    })
            ),
            startDvrRecording,
            stopRecording,
        };

        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WebVideoControlsAdapter,
                { provide: RecordingsService, useValue: recordingsServiceMock },
                ...(withContext
                    ? [
                          {
                              provide: WEB_VIDEO_DVR_CONTEXT,
                              useValue: {
                                  playback: playbackSignal,
                                  recordingFolder: folderSignal,
                                  recordingMetadata: metadataSignal,
                                  emitRecordingStopped,
                              },
                          },
                      ]
                    : []),
            ],
        });

        translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: {
                    RECORDING: 'Recording',
                    RECORDING_SAVED: 'Recording saved',
                    RECORDING_FAILED_TO_START: 'Recording failed to start.',
                    RECORDING_FAILED_TO_STOP: 'Recording failed to stop.',
                    SAVED_TO: 'Saved to {{path}}',
                },
            },
            RECORDINGS: {
                ERRORS: {
                    DVR_INVALID_RECORDING_FOLDER:
                        'The configured recording folder is invalid or not writable.',
                },
            },
        });
        translate.use('en');

        return TestBed.inject(WebVideoControlsAdapter);
    }

    afterEach(() => {
        adapter?.detach();
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('enables recording capability only for live streams when supportsDvr and DVR context exist', () => {
        adapter = createAdapter(true);
        const video = createVideo({ duration: Infinity });
        let isLive = true;
        adapter.attach(video, { isLive: () => isLive });

        expect(adapter.capabilities().recording).toBe(true);

        isLive = false;
        adapter.refresh();
        expect(adapter.capabilities().recording).toBe(false);

        isLive = true;
        supportsDvrSignal.set(false);
        adapter.refresh();
        expect(adapter.capabilities().recording).toBe(false);
    });

    it('disables recording capability and ignores toggleRecording in Browser/PWA (supportsDvr = false)', () => {
        adapter = createAdapter(true);
        supportsDvrSignal.set(false);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        expect(adapter.capabilities().recording).toBe(false);
        expect(adapter.state().recording.active).toBe(false);

        adapter.commands.toggleRecording();
        expect(startDvrRecording).not.toHaveBeenCalled();
        expect(stopRecording).not.toHaveBeenCalled();
    });

    it('starts DVR recording with fallbackStreamUrl, headers, folder, metadata, and sourceItemKey', async () => {
        adapter = createAdapter(true);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        adapter.commands.toggleRecording();
        await Promise.resolve();

        expect(startDvrRecording).toHaveBeenCalledWith({
            streamUrl: LIVE_CHANNEL_A.streamUrl,
            fallbackStreamUrl: LIVE_CHANNEL_A.liveAutoTsUrl,
            headers: LIVE_CHANNEL_A.headers,
            userAgent: LIVE_CHANNEL_A.userAgent,
            referer: LIVE_CHANNEL_A.referer,
            origin: LIVE_CHANNEL_A.origin,
            directory: '/recordings',
            title: 'News One',
            metadata: META_A,
            sourceItemKey: META_A.sourceItemKey,
        });
    });

    it('tracks active per-channel recording with 1s elapsed ticker and restores it on channel return', () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-09T12:00:10.000Z'));

        adapter = createAdapter(true);
        recordingsSignal.set([
            {
                id: 10,
                status: 'recording',
                recorderKind: 'dvr-manual',
                filePath: '/recordings/News One.ts',
                channelName: 'News One',
                playlistId: 'pl-1',
                epgChannelId: 'news.one',
                sourceItemKey: 'xtream:pl-1:101',
                startedAt: '2026-12-09T12:00:05.000Z',
                fileAvailability: 'available',
            },
        ]);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });
        TestBed.flushEffects();

        expect(adapter.state().recording.active).toBe(true);
        expect(adapter.state().recording.elapsedSeconds).toBe(5);

        jest.advanceTimersByTime(3000);
        expect(adapter.state().recording.elapsedSeconds).toBe(8);

        // Switch to Channel B: active backend recording is NOT stopped and Channel B is idle.
        playbackSignal.set(LIVE_CHANNEL_B);
        metadataSignal.set(META_B);
        TestBed.flushEffects();
        expect(stopRecording).not.toHaveBeenCalled();
        expect(adapter.state().recording.active).toBe(false);
        expect(adapter.state().recording.elapsedSeconds).toBe(0);

        // Return to Channel A: active REC state and live elapsed counter are restored.
        playbackSignal.set(LIVE_CHANNEL_A);
        metadataSignal.set(META_A);
        TestBed.flushEffects();
        expect(adapter.state().recording.active).toBe(true);
        expect(adapter.state().recording.elapsedSeconds).toBe(8);
    });

    it('prevents bogus Recording saved flash in ControlsFeedback when switching channels', () => {
        adapter = createAdapter(true);
        recordingsSignal.set([
            {
                id: 10,
                status: 'recording',
                recorderKind: 'dvr-manual',
                filePath: '/recordings/News One.ts',
                channelName: 'News One',
                playlistId: 'pl-1',
                epgChannelId: 'news.one',
                sourceItemKey: 'xtream:pl-1:101',
                startedAt: '2026-12-09T12:00:00.000Z',
                fileAvailability: 'available',
            },
        ]);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        const feedback = new ControlsFeedback();
        const labels = {
            active: 'Recording',
            inactive: 'Recording saved',
        };
        feedback.flashRecordingState(adapter.state().recording, labels);
        expect(feedback.current()?.label).toBe('Recording');

        playbackSignal.set(LIVE_CHANNEL_B);
        metadataSignal.set(META_B);
        feedback.flashRecordingState(adapter.state().recording, labels);
        expect(feedback.current()).toBeNull();
        feedback.dispose();
    });

    it('stops active recording and emits recordingStopped only when still on the same channel', async () => {
        adapter = createAdapter(true);
        const activeRow: ElectronRecordingItem = {
            id: 42,
            status: 'recording',
            recorderKind: 'dvr-manual',
            filePath: '/recordings/News One.ts',
            channelName: 'News One',
            playlistId: 'pl-1',
            epgChannelId: 'news.one',
            sourceItemKey: 'xtream:pl-1:101',
            startedAt: '2026-12-09T12:00:00.000Z',
            fileAvailability: 'available',
        };
        recordingsSignal.set([activeRow]);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        adapter.commands.toggleRecording();
        await Promise.resolve();

        expect(stopRecording).toHaveBeenCalledWith(42);
        expect(emitRecordingStopped).toHaveBeenCalledWith(
            expect.objectContaining({
                targetPath: '/recordings/News One.ts',
                startedAt: '2026-12-09T12:00:00.000Z',
                epgChannelId: 'news.one',
                sourceItemKey: 'xtream:pl-1:101',
            })
        );
        recordingsSignal.set([]);
        expect(adapter.state().recording.message).toBe(
            'Saved to /recordings/News One.ts'
        );
        expect(adapter.state().recording.error).toBe(false);

        // If user switches channels before stop resolves, recordingStopped is NOT emitted.
        emitRecordingStopped.mockClear();
        let resolveStop!: (res: ElectronBridgeErrorResult) => void;
        stopRecording.mockImplementationOnce(
            () =>
                new Promise<ElectronBridgeErrorResult>((resolve) => {
                    resolveStop = resolve;
                })
        );
        recordingsSignal.set([activeRow]);
        adapter.commands.toggleRecording();
        playbackSignal.set(LIVE_CHANNEL_B);
        metadataSignal.set(META_B);
        resolveStop({ success: true });
        await Promise.resolve();

        expect(emitRecordingStopped).not.toHaveBeenCalled();
        expect(adapter.state().recording.message).toBeNull();
    });

    it('shows translated error feedback on errorCode and redacts sensitive URLs in raw errors', async () => {
        jest.useFakeTimers();
        adapter = createAdapter(true);
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        startDvrRecording.mockResolvedValueOnce({
            success: false,
            errorCode: 'DVR_INVALID_RECORDING_FOLDER',
            error: 'DVR_INVALID_RECORDING_FOLDER',
        });
        adapter.commands.toggleRecording();
        await Promise.resolve();
        expect(adapter.state().recording.message).toBe(
            'The configured recording folder is invalid or not writable.'
        );
        expect(adapter.state().recording.error).toBe(true);

        jest.advanceTimersByTime(5000);
        expect(adapter.state().recording.message).toBeNull();
        expect(adapter.state().recording.error).toBe(false);

        startDvrRecording.mockResolvedValueOnce({
            success: false,
            error: 'Request failed for https://user:pass@secret.example/live/1.ts?token=abc',
        });
        adapter.commands.toggleRecording();
        await Promise.resolve();
        expect(adapter.state().recording.message).toBe(
            'Recording failed to start.'
        );
        expect(adapter.state().recording.error).toBe(true);
        expect(adapter.state().recording.message).not.toContain('secret.example');
    });

    it('forwards playback.drm into startDvrRecording payload when present', async () => {
        adapter = createAdapter(true);
        playbackSignal.set({
            ...LIVE_CHANNEL_A,
            drm: {
                licenseType: 'clearkey',
                supported: true,
                clearKeys: { kid1: '00112233445566778899aabbccddeeff' },
            },
        });
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });

        adapter.commands.toggleRecording();
        await Promise.resolve();

        expect(startDvrRecording).toHaveBeenCalledWith(
            expect.objectContaining({
                drm: {
                    licenseType: 'clearkey',
                    supported: true,
                    clearKeys: { kid1: '00112233445566778899aabbccddeeff' },
                },
            })
        );
    });
});
