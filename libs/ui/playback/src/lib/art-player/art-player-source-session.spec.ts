import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    MockHls,
    MockMpegTsPlayer,
    createMpegTsPlayer,
    createSession,
    createTimeRanges,
    hlsInstances,
    initArtPlayerSourceSessionModule,
    mpegTsInstances,
    resetArtPlayerSourceFixtures,
} from './art-player-source-session.spec-fixtures';

describe('ArtPlayerSourceSession', () => {
    beforeAll(async () => {
        await initArtPlayerSourceSessionModule();
    });

    beforeEach(() => {
        resetArtPlayerSourceFixtures();
    });

    it('binds HLS tracks to shared controls and tears every listener down exactly', () => {
        const { session, player, video, adapter } = createSession({
            sharedControls: true,
        });
        const attach = vi.spyOn(adapter, 'attach');
        const detach = vi.spyOn(adapter, 'detach');
        session.attach(player);
        detach.mockClear();

        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );

        const hls = hlsInstances[0];
        hls.audioTracks = [{ name: 'Main' }, { name: 'Alternate' }];
        hls.emit(MockHls.Events.AUDIO_TRACKS_UPDATED);

        expect(attach).toHaveBeenCalledWith(
            video,
            expect.objectContaining({
                getAudioTracks: expect.any(Function),
                getSubtitleTracks: expect.any(Function),
            })
        );
        expect(adapter.capabilities().audioTracks).toBe(true);
        expect(hls.attachMedia).toHaveBeenCalledWith(video);
        expect(hls.loadSource).toHaveBeenCalledWith(
            'https://example.test/live.m3u8'
        );

        session.destroy();

        expect(detach).toHaveBeenCalledTimes(1);
        expect(hls.off).toHaveBeenCalledWith(
            MockHls.Events.MANIFEST_PARSED,
            expect.any(Function)
        );
        expect(hls.off).toHaveBeenCalledWith(
            MockHls.Events.ERROR,
            expect.any(Function)
        );
        expect(hls.off).toHaveBeenCalledWith(
            MockHls.Events.AUDIO_TRACKS_UPDATED,
            expect.any(Function)
        );
        expect(hls.destroy).toHaveBeenCalledTimes(1);
    });

    it('knows a fixed end once the HLS manifest proves it', () => {
        const { session, player, video } = createSession({
            sharedControls: true,
        });
        expect(session.isFiniteSource()).toBe(false);

        session.attach(player);
        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/film.m3u8',
            player
        );
        expect(session.isFiniteSource()).toBe(false);

        Object.assign(hlsInstances[0], { latestLevelDetails: { live: true } });
        expect(session.isFiniteSource()).toBe(false);
        Object.assign(hlsInstances[0], { latestLevelDetails: { live: false } });
        expect(session.isFiniteSource()).toBe(true);

        session.destroy();
    });

    it('keeps the legacy HLS audio menu and does not attach shared controls', () => {
        const { session, player, video, adapter, settingAdd } = createSession({
            sharedControls: false,
        });
        const attach = vi.spyOn(adapter, 'attach');
        session.attach(player);

        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );
        const hls = hlsInstances[0];
        hls.audioTracks = [{ name: 'Main' }, { name: 'Alternate' }];
        hls.emit(MockHls.Events.AUDIO_TRACKS_UPDATED);

        expect(settingAdd).toHaveBeenCalledTimes(1);
        expect(attach).not.toHaveBeenCalled();
    });

    it('uses browser media-type support for HLS manifest codec diagnostics', () => {
        const mediaSourceDescriptor = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: { isTypeSupported: vi.fn(() => false) },
        });
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        session.attach(player);
        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );

        try {
            hlsInstances[0].emit(MockHls.Events.MANIFEST_PARSED, null, {
                levels: [{ audioCodec: 'ac-3', videoCodec: 'avc1.64001f' }],
            });
        } finally {
            restoreMediaSource(mediaSourceDescriptor);
        }
        expect(emitted).toEqual([
            expect.objectContaining({
                code: 'unsupported-codec',
                source: 'source',
            }),
        ]);
    });

    it('keeps HLS manifest handling alive when the browser support probe throws', () => {
        const mediaSourceDescriptor = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: {
                isTypeSupported: () => {
                    throw new Error('provider-controlled-codec');
                },
            },
        });
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        session.attach(player);
        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );

        try {
            expect(() =>
                hlsInstances[0].emit(MockHls.Events.MANIFEST_PARSED, null, {
                    levels: [
                        {
                            audioCodec: 'provider-controlled-codec',
                            videoCodec: 'avc1.64001f',
                        },
                    ],
                })
            ).not.toThrow();
        } finally {
            restoreMediaSource(mediaSourceDescriptor);
        }
        expect(emitted).toEqual([]);
    });

    it('uses authoritative VOD metadata for shared MPEG-TS and catches autoplay rejection', async () => {
        const { session, player, video, adapter } = createSession({
            sharedControls: true,
            isLive: false,
        });
        const rejectedPlay = Promise.reject(new Error('autoplay blocked'));
        const engine = new MockMpegTsPlayer();
        engine.play.mockReturnValue(rejectedPlay);
        createMpegTsPlayer.mockReturnValueOnce(engine);
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: Number.POSITIVE_INFINITY,
        });
        Object.defineProperty(video, 'seekable', {
            configurable: true,
            value: createTimeRanges([135]),
        });
        session.attach(player);

        session.customType['ts']?.call(
            player,
            video,
            'https://example.test/movie.ts',
            player
        );
        await rejectedPlay.catch(() => undefined);

        expect(createMpegTsPlayer).toHaveBeenCalledWith({
            type: 'mpegts',
            isLive: false,
            url: 'https://example.test/movie.ts',
        });
        expect(adapter.state()).toEqual(
            expect.objectContaining({
                isLive: false,
                durationSeconds: 135,
            })
        );
        expect(session.resolveDuration(Number.POSITIVE_INFINITY)).toBe(135);
        expect(engine.attachMediaElement).toHaveBeenCalledWith(video);
        expect(engine.load).toHaveBeenCalledTimes(1);
        expect(engine.play).toHaveBeenCalledTimes(1);
    });

    it('preserves legacy live MPEG-TS semantics when the rollout flag is off', () => {
        const { session, player, video } = createSession({
            sharedControls: false,
            isLive: false,
        });
        session.attach(player);

        session.customType['ts']?.call(
            player,
            video,
            'https://example.test/movie.ts',
            player
        );

        expect(createMpegTsPlayer).toHaveBeenCalledWith({
            type: 'mpegts',
            isLive: true,
            url: 'https://example.test/movie.ts',
        });
    });

    it('reports HLS and MPEG-TS diagnostics from the session-local source', () => {
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        session.attach(player);

        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );
        const staleHlsError = hlsInstances[0].handlers.get(
            MockHls.Events.ERROR
        )?.[0];
        hlsInstances[0].emit(MockHls.Events.ERROR, null, {
            type: 'mediaError',
            details: 'bufferAddCodecError',
            fatal: true,
            error: new Error('unsupported codec'),
        });

        session.customType['ts']?.call(
            player,
            video,
            'https://example.test/live.ts',
            player
        );
        staleHlsError?.(null, {
            type: 'networkError',
            details: 'stale callback',
            fatal: true,
        });
        const secret = 'art-mpegts-secret';
        mpegTsInstances.at(-1)?.handlers.get('error')?.(
            'MediaError',
            'CodecUnsupported',
            { message: secret, headers: { Authorization: secret } }
        );

        expect(emitted).toEqual([
            expect.objectContaining({
                source: 'hls',
                sourceUrl: 'https://example.test/live.m3u8',
                player: 'artplayer',
            }),
            expect.objectContaining({
                code: 'unsupported-codec',
                source: 'mpegts',
                sourceUrl: 'https://example.test/live.ts',
                player: 'artplayer',
                mpegTs: expect.objectContaining({
                    engineType: 'MediaError',
                    engineDetails: 'CodecUnsupported',
                    failure: 'codec',
                }),
            }),
        ]);
        expect(JSON.stringify(emitted)).not.toContain(secret);
    });

    it('reports only structured evidence for a fatal HLS manifest HTTP failure', () => {
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        const secret = 'art-hls-secret-sentinel';
        session.attach(player);
        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );

        Object.assign(hlsInstances[0], {
            levels: [{ audioCodec: 'mp4a.40.2', videoCodec: 'avc1.64001e' }],
        });
        hlsInstances[0].emit(MockHls.Events.ERROR, null, {
            type: 'networkError',
            details: 'manifestLoadError',
            fatal: true,
            error: new Error(`provider message ${secret}`),
            reason: `provider reason ${secret}`,
            response: {
                code: 503,
                url: `https://provider.example/error?token=${secret}`,
                text: secret,
                data: { body: secret },
            },
            context: {
                url: `https://provider.example/context?token=${secret}`,
                headers: { Authorization: `Bearer ${secret}` },
            },
        });

        expect(emitted).toEqual([
            expect.objectContaining({
                code: 'network-error',
                audioCodecs: ['mp4a.40.2'],
                videoCodecs: ['avc1.64001e'],
                source: 'hls',
                httpStatus: 503,
                hls: {
                    engineType: 'networkError',
                    engineDetails: 'manifestLoadError',
                    disposition: 'fatal',
                    stage: 'manifest',
                    failure: 'http',
                    httpStatus: 503,
                },
            }),
        ]);
        expect(JSON.stringify(emitted[0].hls)).not.toContain(secret);
    });

    it('ignores a delayed customType callback after its player was destroyed', () => {
        const { session, player, video } = createSession({
            sharedControls: true,
        });
        session.attach(player);
        session.destroy();

        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/stale.m3u8',
            player
        );
        session.customType['ts']?.call(
            player,
            video,
            'https://example.test/stale.ts',
            player
        );

        expect(hlsInstances).toHaveLength(0);
        expect(createMpegTsPlayer).not.toHaveBeenCalled();
    });

    it('refreshes caption inputs only through the active shared bridge', () => {
        const { session, player, adapter } = createSession({
            sharedControls: true,
        });
        const refresh = vi.spyOn(adapter, 'refresh');
        session.attach(player);
        refresh.mockClear();

        session.refreshInputs();

        expect(refresh).toHaveBeenCalled();
    });
});

function restoreMediaSource(descriptor?: PropertyDescriptor): void {
    if (descriptor) {
        Object.defineProperty(globalThis, 'MediaSource', descriptor);
        return;
    }
    Reflect.deleteProperty(globalThis, 'MediaSource');
}
