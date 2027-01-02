import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ChannelFramesService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    channelFrameTarget,
    startChannelFrameCapture,
} from './channel-frame-capture';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';

const grab = {
    findPlayingSource: vi.fn(),
    grabChannelFrame: vi.fn(),
    encodeChannelFrame: vi.fn(),
};

const live: ResolvedPortalPlayback = {
    streamUrl: 'http://example.test/live/1.m3u8',
    title: 'Sport 1',
    isLive: true,
    catalogIdentity: { playlistId: 'pl-1', type: 'live', id: 'c1' },
};

const candidate = (score: number, hash: string) => ({
    canvas: { id: score } as unknown as HTMLCanvasElement,
    score: {
        usable: score > 0,
        score,
        hash,
        luma: 100,
        contrast: 40,
        darkShare: 0,
        detail: 10,
        colour: 20,
    },
});

describe('channelFrameTarget', () => {
    it('needs a live playback with a source and a title', () => {
        expect(channelFrameTarget(live)?.key).toBe('pl-1::sport 1');
        expect(channelFrameTarget({ ...live, isLive: false })).toBeNull();
        expect(
            channelFrameTarget({ ...live, catalogIdentity: undefined })
        ).toBeNull();
        expect(channelFrameTarget(null)).toBeNull();
    });
});

describe('startChannelFrameCapture', () => {
    const playback = signal<ResolvedPortalPlayback | null>(live);
    const enabled = signal(true);
    const unlocked = signal(false);
    const frames = {
        isDue: vi.fn(),
        save: vi.fn(),
        clearEpoch: 0,
    };

    @Component({ template: '' })
    class HostComponent {
        constructor() {
            startChannelFrameCapture({
                host: document.createElement('div'),
                playback,
                io: grab,
            });
        }
    }

    beforeEach(() => {
        vi.useFakeTimers();
        playback.set(live);
        enabled.set(true);
        unlocked.set(false);
        frames.isDue.mockReset().mockResolvedValue(true);
        frames.save.mockReset().mockResolvedValue(null);
        grab.findPlayingSource.mockReset().mockReturnValue({});
        grab.grabChannelFrame.mockReset();
        grab.encodeChannelFrame.mockReset().mockResolvedValue(new Blob(['x']));
        TestBed.configureTestingModule({
            providers: [
                { provide: ChannelFramesService, useValue: frames },
                {
                    provide: SettingsStore,
                    useValue: { channelFramesLab: enabled },
                },
                { provide: ParentalLockService, useValue: { unlocked } },
            ],
        });
    });

    afterEach(() => vi.useRealTimers());

    const run = async (seconds: number) => {
        for (let t = 0; t < seconds; t += 5) {
            vi.advanceTimersByTime(5_000);
            await Promise.resolve();
        }
        await Promise.resolve();
        await Promise.resolve();
    };

    it('saves the best of the candidates after the last one', async () => {
        grab.grabChannelFrame
            .mockReturnValueOnce(candidate(10, '00000000000000ff'))
            .mockReturnValueOnce(candidate(30, 'ff00000000000000'))
            .mockReturnValueOnce(candidate(20, '0f0f0f0f0f0f0f0f'));
        TestBed.createComponent(HostComponent);
        await run(160);
        expect(grab.grabChannelFrame).toHaveBeenCalledTimes(3);
        expect(grab.encodeChannelFrame).toHaveBeenCalledWith({ id: 30 });
        expect(frames.save).toHaveBeenCalledWith(
            expect.objectContaining({
                playlistId: 'pl-1',
                title: 'Sport 1',
                score: 30,
            })
        );
    });

    it('waits for a grab that needs an animation frame', async () => {
        grab.grabChannelFrame
            .mockResolvedValueOnce(candidate(10, '00000000000000ff'))
            .mockResolvedValueOnce(candidate(40, 'ff00000000000000'))
            .mockResolvedValueOnce(null);
        TestBed.createComponent(HostComponent);
        await run(160);
        expect(grab.grabChannelFrame).toHaveBeenCalledTimes(3);
        expect(frames.save).toHaveBeenCalledWith(
            expect.objectContaining({ score: 40 })
        );
    });

    it('skips a channel captured recently', async () => {
        frames.isDue.mockResolvedValue(false);
        TestBed.createComponent(HostComponent);
        await run(160);
        expect(grab.grabChannelFrame).not.toHaveBeenCalled();
    });

    it('takes nothing while the parental lock is open or the setting is off', async () => {
        unlocked.set(true);
        TestBed.createComponent(HostComponent);
        await run(80);
        unlocked.set(false);
        enabled.set(false);
        await run(80);
        expect(grab.grabChannelFrame).not.toHaveBeenCalled();
    });

    it('drops a still slate and gives up on a tainted video', async () => {
        grab.grabChannelFrame
            .mockReturnValueOnce(candidate(10, '00000000000000ff'))
            .mockReturnValueOnce(candidate(30, '00000000000000ff'))
            .mockReturnValueOnce('tainted');
        TestBed.createComponent(HostComponent);
        await run(160);
        expect(frames.save).not.toHaveBeenCalled();
    });

    it('saves what it has when the channel changes', async () => {
        grab.grabChannelFrame.mockReturnValueOnce(
            candidate(10, '00000000000000ff')
        );
        TestBed.createComponent(HostComponent);
        await run(30);
        playback.set({ ...live, title: 'News' });
        await run(5);
        expect(frames.save).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Sport 1', score: 10 })
        );
    });

    it('keeps an earlier good picture when a later slate repeats', async () => {
        grab.grabChannelFrame
            .mockReturnValueOnce(candidate(40, 'ff00000000000000'))
            .mockReturnValueOnce(candidate(5, '00000000000000ff'))
            .mockReturnValueOnce(candidate(5, '00000000000000ff'));
        TestBed.createComponent(HostComponent);
        await run(160);
        expect(frames.save).toHaveBeenCalledWith(
            expect.objectContaining({ score: 40 })
        );
    });

    it('drops a pending picture when the lab is switched off', async () => {
        grab.grabChannelFrame.mockReturnValueOnce(
            candidate(10, '00000000000000ff')
        );
        TestBed.createComponent(HostComponent);
        await run(30);
        enabled.set(false);
        await run(5);
        playback.set({ ...live, title: 'News' });
        await run(5);
        expect(frames.save).not.toHaveBeenCalled();
        expect(frames.isDue).toHaveBeenCalledTimes(1);
    });

    it('drops a pending picture when the profile changes', async () => {
        grab.grabChannelFrame.mockReturnValueOnce(
            candidate(10, '00000000000000ff')
        );
        TestBed.createComponent(HostComponent);
        await run(30);
        setActivePersonalScope('profile:kid');
        try {
            await run(5);
            expect(frames.save).not.toHaveBeenCalled();
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('drops a pending picture when the frames are cleared', async () => {
        grab.grabChannelFrame.mockReturnValueOnce(
            candidate(10, '00000000000000ff')
        );
        TestBed.createComponent(HostComponent);
        await run(30);
        // Switched off and on again between two ticks.
        frames.clearEpoch++;
        playback.set({ ...live, title: 'News' });
        await run(5);
        expect(frames.save).not.toHaveBeenCalled();
    });
});
