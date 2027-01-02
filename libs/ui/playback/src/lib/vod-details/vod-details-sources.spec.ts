import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    PlaybackPositionData,
    PlayerContentInfo,
    VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import {
    DETAIL_VOD_SOURCES,
    injectVodDetailsSources,
} from './vod-details-sources';

describe('injectVodDetailsSources', () => {
    const own = {
        playbackPosition: signal<number | null>(300),
        playbackDurationSeconds: signal<number | null>(6000),
        isWatched: signal(false),
    };
    const pinnedCopy = signal<VodSourceDescriptor | null>(null);
    const primaryPosition = signal<Partial<PlaybackPositionData> | null>(null);
    const host = {
        multiSource: { isAvailable: true },
        ui: {
            pinnedCopy,
            primaryPosition,
            hasPlaybackPosition: () => primaryPosition() !== null,
        },
        startedCopy: signal<PlayerContentInfo | null>(null),
        playPinned: vi.fn(),
        resetPinned: vi.fn(),
    };

    const create = (provided: boolean) => {
        TestBed.configureTestingModule({
            providers: provided
                ? [{ provide: DETAIL_VOD_SOURCES, useValue: host }]
                : [],
        });
        return TestBed.runInInjectionContext(() =>
            injectVodDetailsSources(own)
        );
    };

    beforeEach(() => {
        vi.clearAllMocks();
        host.multiSource.isAvailable = true;
        own.isWatched.set(false);
        pinnedCopy.set(null);
        primaryPosition.set(null);
    });

    it('starts the page copy at once on a page without other copies', () => {
        const startOwn = vi.fn();
        create(false).start(startOwn);
        expect(startOwn).toHaveBeenCalledOnce();
    });

    it('starts it at once where copies cannot be searched', () => {
        host.multiSource.isAvailable = false;
        const startOwn = vi.fn();
        create(true).start(startOwn, { restart: true });
        expect(startOwn).toHaveBeenCalledOnce();
        expect(host.playPinned).not.toHaveBeenCalled();
    });

    it('asks for the pinned copy first and falls back to the page copy', async () => {
        const sources = create(true);
        const startOwn = vi.fn();
        host.playPinned.mockResolvedValueOnce(true);
        sources.start(startOwn, { player: 'mpv' });
        await Promise.resolve();
        await Promise.resolve();
        expect(host.playPinned).toHaveBeenCalledWith({ player: 'mpv' });
        expect(startOwn).not.toHaveBeenCalled();

        host.playPinned.mockResolvedValueOnce(false);
        sources.start(startOwn);
        await Promise.resolve();
        await Promise.resolve();
        expect(startOwn).toHaveBeenCalledOnce();
    });

    it('shows the position of the pinned copy and leaves the watched mark out', () => {
        own.isWatched.set(true);
        const sources = create(true);
        expect(sources.positionSeconds()).toBe(300);
        expect(sources.hasPosition()).toBe(false);
        expect(sources.isWatched()).toBe(true);

        pinnedCopy.set({ id: 'other' } as VodSourceDescriptor);
        primaryPosition.set({ positionSeconds: 90, durationSeconds: 5000 });
        expect(sources.positionSeconds()).toBe(90);
        expect(sources.durationSeconds()).toBe(5000);
        expect(sources.hasPosition()).toBe(true);
        expect(sources.isWatched()).toBe(false);
    });

    it('resets the copy that Play would start', () => {
        const sources = create(true);
        const resetOwn = vi.fn();
        sources.reset(resetOwn);
        expect(resetOwn).toHaveBeenCalledOnce();

        pinnedCopy.set({ id: 'other' } as VodSourceDescriptor);
        sources.reset(resetOwn);
        expect(host.resetPinned).toHaveBeenCalledOnce();
        expect(resetOwn).toHaveBeenCalledOnce();
    });
});
