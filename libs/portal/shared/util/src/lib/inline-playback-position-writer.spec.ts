import { signal } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { createInlinePlaybackPositionWriter } from './inline-playback-position-writer';

function playbackWithInfo(): ResolvedPortalPlayback {
    return {
        streamUrl: 'http://example.com/movie.mkv',
        title: 'Synthetic Feature',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
        },
    };
}

function setup(initial: ResolvedPortalPlayback | null = playbackWithInfo()) {
    const playback = signal<ResolvedPortalPlayback | null>(initial);
    const save = jest.fn();
    const onSaved = jest.fn();
    const writer = createInlinePlaybackPositionWriter({
        playback,
        save,
        onSaved,
    });
    return { playback, save, onSaved, writer };
}

describe('createInlinePlaybackPositionWriter', () => {
    it('saves from zero after Start over although the playback had a resume point', () => {
        const { writer, save } = setup({
            ...playbackWithInfo(),
            startTime: 600,
        });
        writer.handleTimeUpdate({ currentTime: 20, duration: 5000 });
        expect(save).not.toHaveBeenCalled();
        writer.handleTimeUpdate({
            currentTime: 20,
            duration: 5000,
            restarted: true,
        });
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('does not publish an unavailable asynchronous checkpoint and handles its refusal', async () => {
        const { writer, save, onSaved } = setup();
        const refused = Promise.reject(
            new Error('Synthetic profile state unavailable')
        );
        void refused.catch(() => undefined);
        save.mockReturnValue(refused);
        writer.handleTimeUpdate({ currentTime: 12, duration: 100 });
        await Promise.resolve();
        await Promise.resolve();
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('publishes an asynchronous checkpoint only after success and while its playback is current', async () => {
        const { playback, writer, save, onSaved } = setup();
        let finish!: () => void;
        save.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finish = resolve))
        );
        writer.handleTimeUpdate({ currentTime: 12, duration: 100 });
        expect(onSaved).not.toHaveBeenCalled();
        writer.reset();
        playback.set({ ...playbackWithInfo(), startTime: 0 });
        finish();
        await Promise.resolve();
        expect(onSaved).not.toHaveBeenCalled();
        save.mockResolvedValue(undefined);
        writer.handleTimeUpdate({ currentTime: 20, duration: 100 });
        await Promise.resolve();
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('deduplicates paused reports until the asynchronous save is acknowledged', async () => {
        jest.useFakeTimers();
        const { writer, save, onSaved } = setup();
        let finish!: () => void;
        save.mockReturnValue(new Promise<void>((done) => (finish = done)));
        const event = { currentTime: 42, duration: 100, playing: false };
        writer.handleTimeUpdate(event);
        writer.handleTimeUpdate(event);
        jest.advanceTimersByTime(20_000);
        writer.handleTimeUpdate(event);
        writer.flush();
        expect(save).toHaveBeenCalledTimes(1);
        expect(onSaved).not.toHaveBeenCalled();
        finish();
        await Promise.resolve();
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(onSaved).toHaveBeenCalledWith(
            expect.objectContaining({ positionSeconds: 42 })
        );
    });

    it('allows a failed paused checkpoint to retry and preserves a newer in-flight seek', async () => {
        const { writer, save, onSaved } = setup();
        let reject!: (reason: Error) => void;
        let next!: () => void;
        save.mockReturnValueOnce(
            new Promise<void>((_done, fail) => (reject = fail))
        );
        save.mockReturnValueOnce(new Promise<void>((done) => (next = done)));
        const event = { currentTime: 42, duration: 100, playing: false };
        writer.handleTimeUpdate(event);
        writer.handleTimeUpdate(event);
        expect(save).toHaveBeenCalledTimes(1);
        reject(new Error('Synthetic refused checkpoint'));
        await Promise.resolve();
        await Promise.resolve();
        writer.handleTimeUpdate(event);
        expect(save).toHaveBeenCalledTimes(2);
        expect(onSaved).not.toHaveBeenCalled();
        next();
        await Promise.resolve();
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('keeps a newer seek pending when an older save finishes', async () => {
        const { writer, save, onSaved } = setup();
        let old!: () => void;
        let next!: () => void;
        save.mockReturnValueOnce(new Promise<void>((done) => (old = done)));
        save.mockReturnValueOnce(new Promise<void>((done) => (next = done)));
        writer.handleTimeUpdate({
            currentTime: 42,
            duration: 100,
            playing: false,
        });
        writer.handleTimeUpdate({
            currentTime: 55,
            duration: 100,
            playing: false,
        });
        old();
        await Promise.resolve();
        writer.handleTimeUpdate({
            currentTime: 55,
            duration: 100,
            playing: false,
        });
        expect(save).toHaveBeenCalledTimes(2);
        expect(onSaved).not.toHaveBeenCalled();
        next();
        await Promise.resolve();
        expect(onSaved).toHaveBeenCalledWith(
            expect.objectContaining({ positionSeconds: 55 })
        );
    });

    it('does not deduplicate a changed duration or another profile playback', async () => {
        const { writer, save, playback } = setup();
        save.mockReturnValue(new Promise<void>(() => undefined));
        writer.handleTimeUpdate({
            currentTime: 42,
            duration: 0,
            playing: false,
        });
        writer.handleTimeUpdate({
            currentTime: 42,
            duration: 100,
            checkpoint: true,
        });
        expect(save).toHaveBeenCalledTimes(2);
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        writer.reset();
        playback.set({ ...playbackWithInfo() });
        writer.handleTimeUpdate({
            currentTime: 42,
            duration: 100,
            playing: false,
        });
        writer.handleTimeUpdate({
            currentTime: 42,
            duration: 100,
            playing: false,
        });
        expect(save).toHaveBeenCalledTimes(3);
    });

    it('retires held progress before an earlier parent listener tears down playback', () => {
        let reset!: () => void;
        const close = () => reset();
        window.addEventListener('iptvnator-profile-switched', close);
        try {
            const { writer, save, onSaved } = setup();
            reset = () => writer.reset();
            writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
            writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(save).toHaveBeenCalledTimes(1);
            expect(onSaved).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener('iptvnator-profile-switched', close);
        }
    });

    it.each([false, true])(
        'retires old profile ticks and pending saves, already ticking=%s',
        (ticking) => {
            const { writer, save, onSaved } = setup();
            if (ticking) {
                writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
                writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
            }
            const saves = save.mock.calls.length;
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(
                writer.handleTimeUpdate({
                    currentTime: 12,
                    duration: 100,
                    checkpoint: true,
                })
            ).toBe(false);
            writer.flush();
            expect(save).toHaveBeenCalledTimes(saves);
            expect(onSaved).toHaveBeenCalledTimes(saves);
            writer.reset();
            writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
            expect(save).toHaveBeenCalledTimes(saves + 1);
        }
    );

    afterEach(() => {
        jest.useRealTimers();
    });

    it('writes the first update immediately', () => {
        const { writer, save, onSaved } = setup();

        writer.handleTimeUpdate({ currentTime: 12.7, duration: 100.2 });

        expect(save).toHaveBeenCalledWith('playlist-1', {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 12,
            durationSeconds: 100,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('flushes the newest accepted position under its original media key', () => {
        jest.useFakeTimers();
        const { playback, writer, save } = setup();
        writer.handleTimeUpdate({ currentTime: 12, duration: 100 });
        writer.handleTimeUpdate({ currentTime: 21, duration: 100 });
        playback.set(null);

        writer.flush();
        writer.flush();

        expect(save).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenLastCalledWith(
            'playlist-1',
            expect.objectContaining({
                contentXtreamId: 42,
                positionSeconds: 21,
            })
        );
    });

    it('throttles subsequent updates to one per 15s', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        // The player fires ~4x/second; none of these may reach storage.
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 6, duration: 100 });
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(6000);
        writer.handleTimeUpdate({ currentTime: 17, duration: 100 });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('reset persists the held position, then the next update writes immediately', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        jest.advanceTimersByTime(1000);
        writer.handleTimeUpdate({ currentTime: 2, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        writer.reset();
        expect(save).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenLastCalledWith(
            'playlist-1',
            expect.objectContaining({ positionSeconds: 2 })
        );

        writer.handleTimeUpdate({ currentTime: 3, duration: 100 });
        expect(save).toHaveBeenCalledTimes(3);
    });

    describe('closing the player', () => {
        it('persists the last position the throttle held back', () => {
            // The audit reproduction: one tick per second from 600 s, then
            // the player closes. Only 600 reached storage, so Resume went
            // back 14 seconds.
            jest.useFakeTimers();
            const { playback, writer, save } = setup();
            for (let second = 600; second <= 614; second++) {
                writer.handleTimeUpdate({
                    currentTime: second,
                    duration: 7200,
                });
                jest.advanceTimersByTime(1000);
            }
            playback.set(null);

            writer.reset();

            expect(save.mock.calls.map(([, p]) => p.positionSeconds)).toEqual([
                600, 614,
            ]);
        });

        it('writes the held position under the media that produced it', () => {
            const { playback, writer, save } = setup();
            writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
            writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
            // The next playback is already mounted when the host resets.
            playback.set({
                ...playbackWithInfo(),
                contentInfo: {
                    playlistId: 'playlist-2',
                    contentXtreamId: 7,
                    contentType: 'vod',
                },
                startTime: 300,
            });

            writer.reset();

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({
                    contentXtreamId: 42,
                    positionSeconds: 11,
                })
            );
            // The new playback's resume point is untouched: its latch is
            // closed again and drops the engine's ~0 tick.
            expect(
                writer.handleTimeUpdate({ currentTime: 0, duration: 900 })
            ).toBe(false);
            expect(save).toHaveBeenCalledTimes(2);
        });

        it('writes nothing for a playback that never reached its resume point', () => {
            const { writer, save } = setup({
                ...playbackWithInfo(),
                startTime: 2538,
            });
            writer.handleTimeUpdate({ currentTime: 3, duration: 7744 });

            writer.reset();

            expect(save).not.toHaveBeenCalled();
        });

        it('skips onSaved once the page shows another owner, but still saves', () => {
            const owner = signal('movie-42');
            const save = jest.fn();
            const onSaved = jest.fn();
            const writer = createInlinePlaybackPositionWriter({
                playback: signal(playbackWithInfo()),
                save,
                onSaved,
                ownerKey: owner,
            });
            writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
            writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
            owner.set('movie-7');

            writer.reset();

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 11 })
            );
            expect(onSaved).toHaveBeenCalledTimes(1);
        });
    });

    it('flushes a writer without onSaved, as second-stream slots use it', () => {
        const save = jest.fn();
        const writer = createInlinePlaybackPositionWriter({
            playback: signal(playbackWithInfo()),
            save,
        });
        writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
        writer.handleTimeUpdate({ currentTime: 11, duration: 100 });

        writer.reset();

        expect(save).toHaveBeenLastCalledWith(
            'playlist-1',
            expect.objectContaining({ positionSeconds: 11 })
        );
    });

    describe('pause and page hide', () => {
        it('persists a paused position at once, and only once', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();
            writer.handleTimeUpdate({ currentTime: 600, duration: 7200 });
            jest.advanceTimersByTime(4000);
            writer.handleTimeUpdate({
                currentTime: 604,
                duration: 7200,
                playing: true,
            });

            writer.handleTimeUpdate({
                currentTime: 604.4,
                duration: 7200,
                playing: false,
            });
            writer.handleTimeUpdate({
                currentTime: 604.4,
                duration: 7200,
                playing: false,
            });

            expect(save.mock.calls.map(([, p]) => p.positionSeconds)).toEqual([
                600, 604,
            ]);
        });

        it('persists a seek made while paused', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();
            writer.handleTimeUpdate({
                currentTime: 600,
                duration: 7200,
                playing: false,
            });
            writer.handleTimeUpdate({
                currentTime: 900,
                duration: 7200,
                playing: false,
            });

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 900 })
            );
        });

        it('persists every held position when the page is hidden', () => {
            jest.useFakeTimers();
            const first = setup();
            const second = setup();
            for (const { writer } of [first, second]) {
                writer.handleTimeUpdate({ currentTime: 600, duration: 7200 });
                writer.handleTimeUpdate({ currentTime: 610, duration: 7200 });
            }

            window.dispatchEvent(new Event('pagehide'));

            for (const { save } of [first, second]) {
                expect(save).toHaveBeenLastCalledWith(
                    'playlist-1',
                    expect.objectContaining({ positionSeconds: 610 })
                );
            }
            // Flushed writers leave the page-hide set: nothing is written twice.
            window.dispatchEvent(new Event('pagehide'));
            expect(first.save).toHaveBeenCalledTimes(2);
        });
    });

    it('writes nothing without a playback', () => {
        const { writer, save } = setup(null);

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('writes nothing without contentInfo — there is no key to store under', () => {
        const { writer, save } = setup({
            streamUrl: 'http://example.com/movie.mkv',
            title: 'Synthetic Feature',
        });

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('floors fractional times', () => {
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 9.99, duration: 42.99 });

        expect(save.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                positionSeconds: 9,
                durationSeconds: 42,
            })
        );
    });

    describe('resume latch', () => {
        function resuming(startTime: number): ResolvedPortalPlayback {
            return { ...playbackWithInfo(), startTime };
        }

        it('drops updates emitted before the engine reaches startTime', () => {
            // A resuming engine ticks at ~0 while it is still seeking. Writing
            // one of those overwrites the very position being resumed from.
            const { writer, save } = setup(resuming(2538));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
            expect(save).not.toHaveBeenCalled();
        });

        it('saves a verified handoff position below the requested resume point', () => {
            const { writer, save } = setup(resuming(2538));
            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);

            expect(
                writer.handleTimeUpdate({
                    currentTime: 120,
                    duration: 7744,
                    checkpoint: true,
                })
            ).toBe(true);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 120 })
            );
        });

        it('persists a final checkpoint inside the ordinary write throttle', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();
            writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
            writer.handleTimeUpdate({
                currentTime: 5,
                duration: 100,
                checkpoint: true,
            });
            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 5 })
            );
        });

        it('releases once, so a later seek backwards is still saved', () => {
            jest.useFakeTimers();
            const { writer, save } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            // Reaching the resume point latches the guard open for good.
            writer.handleTimeUpdate({ currentTime: 2540, duration: 7744 });

            jest.advanceTimersByTime(16000);
            expect(
                writer.handleTimeUpdate({ currentTime: 30, duration: 7744 })
            ).toBe(true);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 30 })
            );
        });

        it('gives up on a resume point the source cannot reach', () => {
            // Two hours carried into a 90-minute cut: the engine can never
            // report that time, so latching on it would suppress every save
            // for the whole session.
            const { writer, save } = setup(resuming(7200));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 5400 })
            ).toBe(true);
            expect(save).toHaveBeenCalled();
        });

        it('keeps the latch closed across an update with no contentInfo', () => {
            const { writer, playback } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            playback.set({ streamUrl: 'http://example.com/x.mkv', title: 'X' });

            // Reporting `true` here would tell multi-source that a timecode of
            // ~0 can be carried to the next source.
            expect(
                writer.handleTimeUpdate({ currentTime: 13, duration: 7744 })
            ).toBe(false);
        });

        it('is cleared by reset, so a new resume waits again', () => {
            const { writer, playback } = setup();

            writer.handleTimeUpdate({ currentTime: 40, duration: 7744 });
            playback.set(resuming(2538));
            writer.reset();

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
        });
    });
});
