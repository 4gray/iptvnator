import { signal } from '@angular/core';
import type { Mock } from 'vitest';
import { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import { EmbeddedMpvCommandRunner } from './embedded-mpv-command-runner';

function createSession(
    overrides: Partial<EmbeddedMpvSession> = {}
): EmbeddedMpvSession {
    return {
        id: 'mpv-1',
        title: 'Example Movie',
        streamUrl: 'https://example.com/movie.mp4',
        status: 'playing',
        positionSeconds: 10,
        durationSeconds: 120,
        volume: 0.7,
        audioTracks: [],
        selectedAudioTrackId: null,
        subtitleTracks: [],
        selectedSubtitleTrackId: null,
        playbackSpeed: 1,
        aspectOverride: 'no',
        recording: { active: false },
        startedAt: '2026-06-02T00:00:00.000Z',
        updatedAt: '2026-06-02T00:00:01.000Z',
        ...overrides,
    };
}

describe('EmbeddedMpvCommandRunner', () => {
    const sessionId = signal<string | null>('mpv-1');
    const session = signal<EmbeddedMpvSession | null>(createSession());
    let runner: EmbeddedMpvCommandRunner;
    const createBridge = () => ({
        setEmbeddedMpvPaused: vi
            .fn()
            .mockResolvedValue(createSession({ status: 'paused' })),
        seekEmbeddedMpv: vi
            .fn()
            .mockResolvedValue(createSession({ positionSeconds: 42 })),
        seekEmbeddedMpvBy: vi
            .fn()
            .mockResolvedValue(createSession({ positionSeconds: 15 })),
        setEmbeddedMpvVolume: vi
            .fn()
            .mockResolvedValue(createSession({ volume: 0.3 })),
        setEmbeddedMpvAudioTrack: vi.fn().mockResolvedValue(null),
        setEmbeddedMpvSubtitleTrack: vi.fn().mockResolvedValue(null),
        setEmbeddedMpvSpeed: vi
            .fn()
            .mockResolvedValue(createSession({ playbackSpeed: 1.5 })),
        setEmbeddedMpvAspect: vi
            .fn()
            .mockResolvedValue(createSession({ aspectOverride: '16:9' })),
        startEmbeddedMpvRecording: vi.fn().mockResolvedValue(
            createSession({
                recording: { active: true, targetPath: '/tmp/rec.ts' },
            })
        ),
        stopEmbeddedMpvRecording: vi.fn().mockResolvedValue(
            createSession({
                recording: { active: false, targetPath: '/tmp/rec.ts' },
            })
        ),
        getEmbeddedMpvDefaultRecordingFolder: vi
            .fn()
            .mockResolvedValue('/movies/recordings'),
    });
    let electron: ReturnType<typeof createBridge> & {
        selectEmbeddedMpvSubtitleFile?: Mock;
        addEmbeddedMpvSubtitle?: Mock;
        setEmbeddedMpvSubtitleDelay?: Mock;
        setEmbeddedMpvSubtitleStyle?: Mock;
    };

    const setBridge = (value: unknown) =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value,
        });

    beforeEach(() => {
        sessionId.set('mpv-1');
        session.set(createSession());
        electron = createBridge();
        setBridge(electron);
        runner = new EmbeddedMpvCommandRunner({ sessionId, session });
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('togglePaused flips based on the current status and reconciles the snapshot', async () => {
        await runner.togglePaused();
        expect(electron.setEmbeddedMpvPaused).toHaveBeenCalledWith(
            'mpv-1',
            true
        );
        expect(session()?.status).toBe('paused');

        await runner.togglePaused();
        // Now paused → resume.
        expect(electron.setEmbeddedMpvPaused).toHaveBeenLastCalledWith(
            'mpv-1',
            false
        );
    });

    it('guards commands when no session id is set', async () => {
        sessionId.set(null);
        await runner.togglePaused();
        expect(await runner.seekBy(10)).toBe(false);
        await runner.seekTo(5);
        await runner.applyVolume(0.5);
        await runner.setSpeed(2);
        expect(await runner.startRecording(undefined, 'Title')).toBeNull();
        expect(await runner.stopRecording()).toBeNull();
        expect(electron.setEmbeddedMpvPaused).not.toHaveBeenCalled();
        expect(electron.seekEmbeddedMpv).not.toHaveBeenCalled();
        expect(electron.seekEmbeddedMpvBy).not.toHaveBeenCalled();
    });

    it('guards session-dependent commands when the session snapshot is missing', async () => {
        session.set(null);
        await runner.togglePaused();
        expect(await runner.seekBy(10)).toBe(false);
        expect(electron.setEmbeddedMpvPaused).not.toHaveBeenCalled();
        expect(electron.seekEmbeddedMpv).not.toHaveBeenCalled();
        expect(electron.seekEmbeddedMpvBy).not.toHaveBeenCalled();
    });

    it('guards every command when the bridge method is unavailable', async () => {
        setBridge({});
        await runner.togglePaused();
        expect(await runner.seekBy(5)).toBe(false);
        await runner.seekTo(5);
        await runner.applyVolume(0.4);
        await runner.setAudioTrack(1);
        await runner.setSubtitleTrack(2);
        await runner.setSpeed(1.25);
        await runner.setAspect('4:3');
        expect(await runner.startRecording('/tmp', 'Title')).toBeNull();
        expect(await runner.stopRecording()).toBeNull();
        expect(session()?.status).toBe('playing');
    });

    it('seekTo seeks to an absolute position and reconciles the snapshot', async () => {
        await runner.seekTo(42);
        expect(electron.seekEmbeddedMpv).toHaveBeenCalledWith('mpv-1', 42);
        expect(session()?.positionSeconds).toBe(42);
    });

    it('seekBy sends the delta as a relative seek instead of a snapshot-derived target', async () => {
        // Regression: the snapshot position is a whole-second value refreshed
        // every 500 ms and a seek reply does not carry the new position, so
        // two presses inside that window computed as `position + delta` both
        // landed on the same absolute target (+5 instead of +10).
        electron.seekEmbeddedMpvBy.mockResolvedValue(
            createSession({ positionSeconds: 10 })
        );
        expect(await runner.seekBy(5)).toBe(true);
        expect(await runner.seekBy(5)).toBe(true);
        expect(electron.seekEmbeddedMpvBy.mock.calls).toEqual([
            ['mpv-1', 5],
            ['mpv-1', 5],
        ]);
        expect(electron.seekEmbeddedMpv).not.toHaveBeenCalled();
    });

    it('seekBy reconciles the relative-seek reply into the session', async () => {
        expect(await runner.seekBy(-5)).toBe(true);
        expect(electron.seekEmbeddedMpvBy).toHaveBeenCalledWith('mpv-1', -5);
        expect(session()?.positionSeconds).toBe(15);
    });

    it('seekBy falls back to a zero-clamped absolute seek when the bridge lacks the relative method', async () => {
        setBridge({ ...electron, seekEmbeddedMpvBy: undefined });
        expect(await runner.seekBy(-999)).toBe(true);
        expect(electron.seekEmbeddedMpv).toHaveBeenCalledWith('mpv-1', 0);
        expect(session()?.positionSeconds).toBe(42);
    });

    it('delegates track/speed/aspect commands and keeps state on null snapshots', async () => {
        const before = session();
        await runner.setAudioTrack(3);
        await runner.setSubtitleTrack(-1);
        expect(electron.setEmbeddedMpvAudioTrack).toHaveBeenCalledWith(
            'mpv-1',
            3
        );
        expect(electron.setEmbeddedMpvSubtitleTrack).toHaveBeenCalledWith(
            'mpv-1',
            -1
        );
        // Null snapshots must not clear the current session.
        expect(session()).toBe(before);

        await runner.setSpeed(1.5);
        expect(session()?.playbackSpeed).toBe(1.5);
        await runner.setAspect('16:9');
        expect(session()?.aspectOverride).toBe('16:9');
    });

    it('swallows IPC errors and leaves the session untouched', async () => {
        const current = session();
        electron.seekEmbeddedMpvBy.mockRejectedValueOnce(
            new Error('session disposed')
        );
        expect(await runner.seekBy(10)).toBe(true);
        expect(session()).toBe(current);

        electron.setEmbeddedMpvVolume.mockRejectedValueOnce(new Error('gone'));
        await expect(runner.applyVolume(0.2)).resolves.toBeUndefined();
        expect(session()).toBe(current);
    });

    it('ignores a command reply after the active session is replaced', async () => {
        let resolveCommand:
            ((value: EmbeddedMpvSession | null) => void) | undefined;
        electron.seekEmbeddedMpv.mockImplementationOnce(
            () =>
                new Promise<EmbeddedMpvSession | null>((resolve) => {
                    resolveCommand = resolve;
                })
        );

        const pendingCommand = runner.seekTo(42);
        const replacement = createSession({
            id: 'mpv-2',
            title: 'Replacement Movie',
        });
        sessionId.set('mpv-2');
        session.set(replacement);
        resolveCommand?.(createSession({ id: 'mpv-1', positionSeconds: 42 }));
        await pendingCommand;

        expect(session()).toBe(replacement);
    });

    it.each([
        ['older', '2026-06-02T00:00:02.000Z'],
        ['same-timestamp', '2026-06-02T00:00:03.000Z'],
    ])(
        'keeps a newer same-session snapshot when a %s command reply settles',
        async (_, replyUpdatedAt) => {
            let resolveCommand:
                ((value: EmbeddedMpvSession | null) => void) | undefined;
            electron.startEmbeddedMpvRecording.mockImplementationOnce(
                () =>
                    new Promise<EmbeddedMpvSession | null>((resolve) => {
                        resolveCommand = resolve;
                    })
            );

            const pendingRecording = runner.startRecording(
                '/custom',
                'My Show'
            );
            const acknowledged = createSession({
                recording: {
                    active: true,
                    targetPath: '/tmp/rec.ts',
                    startedAt: '2026-06-02T00:00:02.000Z',
                },
                updatedAt: '2026-06-02T00:00:03.000Z',
            });
            session.set(acknowledged);
            resolveCommand?.(
                createSession({
                    recording: { active: false },
                    updatedAt: replyUpdatedAt,
                })
            );

            const recording = await pendingRecording;

            expect(session()).toBe(acknowledged);
            expect(recording).toEqual(acknowledged.recording);
        }
    );

    it('startRecording resolves the default folder for blank directories', async () => {
        const recording = await runner.startRecording('   ', 'My Show');
        expect(
            electron.getEmbeddedMpvDefaultRecordingFolder
        ).toHaveBeenCalled();
        expect(electron.startEmbeddedMpvRecording).toHaveBeenCalledWith(
            'mpv-1',
            { directory: '/movies/recordings', title: 'My Show' }
        );
        expect(recording).toEqual({ active: true, targetPath: '/tmp/rec.ts' });
        expect(session()?.recording?.active).toBe(true);
    });

    it('startRecording forwards the channel metadata snapshot in the options', async () => {
        const metadata = {
            channelName: 'Channel One',
            playlistId: 'playlist-a',
            sourceType: 'xtream' as const,
        };
        await runner.startRecording('/custom', 'My Show', metadata);
        expect(electron.startEmbeddedMpvRecording).toHaveBeenCalledWith(
            'mpv-1',
            { directory: '/custom', title: 'My Show', metadata }
        );
    });

    it('does not start recording after the session changes during folder lookup', async () => {
        let resolveFolder: ((folder: string) => void) | undefined;
        electron.getEmbeddedMpvDefaultRecordingFolder.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    resolveFolder = resolve;
                })
        );

        const pendingRecording = runner.startRecording('   ', 'My Show');
        expect(
            electron.getEmbeddedMpvDefaultRecordingFolder
        ).toHaveBeenCalled();
        const replacement = createSession({
            id: 'mpv-2',
            title: 'Replacement Movie',
        });
        sessionId.set('mpv-2');
        session.set(replacement);
        resolveFolder?.('/movies/recordings');

        const recording = await pendingRecording;

        expect(electron.startEmbeddedMpvRecording).not.toHaveBeenCalled();
        expect(recording).toBeNull();
        expect(session()).toBe(replacement);
    });

    it('startRecording uses the explicit directory when provided', async () => {
        await runner.startRecording('/custom/dir', 'My Show');
        expect(
            electron.getEmbeddedMpvDefaultRecordingFolder
        ).not.toHaveBeenCalled();
        expect(electron.startEmbeddedMpvRecording).toHaveBeenCalledWith(
            'mpv-1',
            { directory: '/custom/dir', title: 'My Show' }
        );
    });

    it('startRecording returns null when the IPC call fails', async () => {
        electron.startEmbeddedMpvRecording.mockRejectedValueOnce(
            new Error('no disk')
        );
        expect(await runner.startRecording('/custom', 'Title')).toBeNull();
    });

    it('ignores a recording reply whose session id does not match the request', async () => {
        const current = session();
        electron.startEmbeddedMpvRecording.mockResolvedValueOnce(
            createSession({
                id: 'mpv-mismatch',
                recording: { active: true, targetPath: '/tmp/rec.ts' },
            })
        );

        const recording = await runner.startRecording('/custom', 'Title');

        expect(recording).toBeNull();
        expect(session()).toBe(current);
    });

    it('stopRecording returns the reconciled recording state', async () => {
        const recording = await runner.stopRecording();
        expect(electron.stopEmbeddedMpvRecording).toHaveBeenCalledWith('mpv-1');
        expect(recording).toEqual({ active: false, targetPath: '/tmp/rec.ts' });
        expect(session()?.recording).toEqual(recording);
    });

    it('addExternalSubtitle loads the picked file into the session', async () => {
        electron.selectEmbeddedMpvSubtitleFile = vi
            .fn()
            .mockResolvedValue('/subs/movie.srt');
        electron.addEmbeddedMpvSubtitle = vi
            .fn()
            .mockResolvedValue(createSession());

        await expect(runner.addExternalSubtitle()).resolves.toBe(true);
        expect(electron.addEmbeddedMpvSubtitle).toHaveBeenCalledWith(
            'mpv-1',
            '/subs/movie.srt'
        );
    });

    it('addExternalSubtitle is a no-op on dialog cancel', async () => {
        electron.selectEmbeddedMpvSubtitleFile = vi
            .fn()
            .mockResolvedValue(null);
        electron.addEmbeddedMpvSubtitle = vi.fn();

        await expect(runner.addExternalSubtitle()).resolves.toBe(false);
        expect(electron.addEmbeddedMpvSubtitle).not.toHaveBeenCalled();
    });

    it('addExternalSubtitle drops a pick that outlived its session', async () => {
        let resolveDialog!: (value: string) => void;
        electron.selectEmbeddedMpvSubtitleFile = vi.fn().mockReturnValue(
            new Promise<string>((resolve) => {
                resolveDialog = resolve;
            })
        );
        electron.addEmbeddedMpvSubtitle = vi.fn();

        const pending = runner.addExternalSubtitle();
        sessionId.set('mpv-2');
        resolveDialog('/subs/movie.srt');

        await expect(pending).resolves.toBe(false);
        expect(electron.addEmbeddedMpvSubtitle).not.toHaveBeenCalled();
    });

    it('forwards subtitle delay and style to the bridge', async () => {
        electron.setEmbeddedMpvSubtitleDelay = vi
            .fn()
            .mockResolvedValue(createSession());
        electron.setEmbeddedMpvSubtitleStyle = vi
            .fn()
            .mockResolvedValue(createSession());

        await runner.setSubtitleDelay(1.5);
        expect(electron.setEmbeddedMpvSubtitleDelay).toHaveBeenCalledWith(
            'mpv-1',
            1.5
        );

        await runner.setSubtitleStyle({ sizePercent: 150, color: '#ffffff' });
        expect(electron.setEmbeddedMpvSubtitleStyle).toHaveBeenCalledWith(
            'mpv-1',
            { sizePercent: 150, color: '#ffffff' }
        );
    });

    it('subtitle commands no-op on bridges without the new methods', async () => {
        await expect(runner.addExternalSubtitle()).resolves.toBe(false);
        await expect(runner.setSubtitleDelay(1)).resolves.toBeUndefined();
        await expect(
            runner.setSubtitleStyle({ sizePercent: 100, color: null })
        ).resolves.toBeUndefined();
    });
});
