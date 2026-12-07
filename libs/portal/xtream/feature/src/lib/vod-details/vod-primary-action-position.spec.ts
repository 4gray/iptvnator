import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    PlaybackPositionData,
    VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import {
    createPrimaryActionPosition,
    formatPlaybackPosition,
    isResumablePosition,
} from './vod-primary-action-position';

/**
 * Which position the primary button describes.
 *
 * The page loads the ROUTE copy's row, but a pin means the button plays a
 * different copy — with its own row, or none at all. Reading the wrong one
 * makes the button lie about where it will start.
 */

const ROUTE_PLAYLIST = 'playlist-1';
const ROUTE_CONTENT = 650020;

function source(
    overrides: Partial<VodSourceDescriptor> = {}
): VodSourceDescriptor {
    return {
        id: `${ROUTE_PLAYLIST}:xtream:${ROUTE_CONTENT}`,
        playlistId: ROUTE_PLAYLIST,
        playlistName: 'Portal One',
        portalType: 'xtream',
        contentId: ROUTE_CONTENT,
        rawTitle: 'Example',
        matchConfidence: 'exact',
        year: null,
        isActive: true,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
        ...overrides,
    } as VodSourceDescriptor;
}

function position(seconds: number): PlaybackPositionData {
    return {
        playlistId: 'any',
        contentXtreamId: 1,
        contentType: 'vod',
        positionSeconds: seconds,
        durationSeconds: 7200,
    };
}

const ALT = source({
    id: 'playlist-2:xtream:991',
    playlistId: 'playlist-2',
    contentId: 991,
    isPinned: true,
    isActive: false,
});

function setup(
    sources: VodSourceDescriptor[],
    routePosition: PlaybackPositionData | null,
    load: (source: VodSourceDescriptor) => Promise<PlaybackPositionData | null>
) {
    const sourcesSignal = signal(sources);
    const livePosition = signal<PlaybackPositionData | null>(null);
    const api = TestBed.runInInjectionContext(() =>
        createPrimaryActionPosition({
            sources: sourcesSignal,
            routePlaylistId: signal<string | undefined>(ROUTE_PLAYLIST),
            routeContentId: signal(ROUTE_CONTENT),
            routePosition: signal(routePosition),
            livePosition,
            load,
        })
    );
    return { api, sourcesSignal, livePosition };
}

describe('createPrimaryActionPosition', () => {
    it('clears and reloads the same pinned copy on profile switch', async () => {
        let incoming!: (value: PlaybackPositionData | null) => void;
        const load = jest
            .fn()
            .mockResolvedValueOnce(position(4200))
            .mockImplementationOnce(
                () =>
                    new Promise<PlaybackPositionData | null>(
                        (done) => (incoming = done)
                    )
            );
        const { api } = setup([source(), ALT], null, load);
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();
        expect(api.position()?.positionSeconds).toBe(4200);
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(api.position()).toBeNull();
        TestBed.tick();
        expect(load).toHaveBeenCalledTimes(2);
        incoming(position(60));
        await Promise.resolve();
        TestBed.tick();
        expect(api.position()?.positionSeconds).toBe(60);
    });

    it('rejects a pending pinned lookup across a profile switch even if its pin stays the same', async () => {
        let old!: (value: PlaybackPositionData | null) => void;
        const load = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<PlaybackPositionData | null>(
                        (done) => (old = done)
                    )
            )
            .mockResolvedValue(null);
        const { api } = setup([source(), ALT], null, load);
        TestBed.tick();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();
        old(position(4200));
        await Promise.resolve();
        TestBed.tick();
        expect(api.position()).toBeNull();
    });

    it('describes the route copy when nothing is pinned', () => {
        const load = jest.fn();
        const { api } = setup([source()], position(2538), load);
        TestBed.tick();

        expect(api.hasPosition()).toBe(true);
        expect(api.position()?.positionSeconds).toBe(2538);
        expect(load).not.toHaveBeenCalled();
    });

    it('describes the pinned copy once its row is loaded', async () => {
        const { api } = setup([source(), ALT], position(2538), async () =>
            position(4200)
        );
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();

        // Otherwise the button offers to resume at the ROUTE copy's timecode
        // and then starts the pinned copy somewhere else entirely.
        expect(api.position()?.positionSeconds).toBe(4200);
    });

    it('claims nothing while the pinned copy’s row is still loading', () => {
        const { api } = setup(
            [source(), ALT],
            position(2538),
            () => new Promise(() => undefined)
        );
        TestBed.tick();

        // The route copy's "Resume 42:18" would be a label for a stream this
        // button is not going to start — and a click across this window looks
        // the pinned position up separately and begins somewhere else.
        expect(api.position()).toBeNull();
        expect(api.hasPosition()).toBe(false);
    });

    it('reads Play for a pinned copy that was never watched', async () => {
        const { api } = setup(
            [source(), ALT],
            position(2538),
            async () => null
        );
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();

        // "Never watched" is an answer, not an absence: falling back to the
        // route copy here would show "Resume 42:18" on a copy that starts at 0.
        expect(api.position()).toBeNull();
        expect(api.hasPosition()).toBe(false);
    });

    it('follows the pinned copy while it is being watched', async () => {
        const { api, livePosition } = setup(
            [source(), ALT],
            position(2538),
            async () => position(600)
        );
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();
        expect(api.position()?.positionSeconds).toBe(600);

        // Playing the pinned copy leaves its stored row behind; the button
        // would keep offering the timecode it had before this session.
        livePosition.set({
            playlistId: ALT.playlistId,
            contentXtreamId: ALT.contentId,
            contentType: 'vod',
            positionSeconds: 3000,
            durationSeconds: 7200,
        });
        TestBed.tick();

        expect(api.position()?.positionSeconds).toBe(3000);
    });

    it('ignores live progress from a copy the button will not play', async () => {
        const { api, livePosition } = setup(
            [source(), ALT],
            position(2538),
            async () => position(600)
        );
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();

        livePosition.set({
            playlistId: 'playlist-9',
            contentXtreamId: 5,
            contentType: 'vod',
            positionSeconds: 3000,
            durationSeconds: 7200,
        });
        TestBed.tick();

        expect(api.position()?.positionSeconds).toBe(600);
    });

    it('ignores a pin on the route’s own copy', () => {
        const load = jest.fn();
        const { api } = setup(
            [source({ isPinned: true })],
            position(2538),
            load
        );
        TestBed.tick();

        // Same row: the position the page already loaded IS this copy's.
        expect(api.position()?.positionSeconds).toBe(2538);
        expect(load).not.toHaveBeenCalled();
    });

    it('stops describing the old pin the moment a new one is chosen', async () => {
        const load = jest
            .fn()
            .mockResolvedValueOnce(position(4200))
            .mockImplementationOnce(
                () => new Promise<PlaybackPositionData | null>(() => undefined)
            );

        const { api, sourcesSignal } = setup(
            [source(), ALT],
            position(2538),
            load
        );
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();
        expect(api.position()?.positionSeconds).toBe(4200);

        sourcesSignal.set([
            source(),
            source({
                id: 'playlist-3:xtream:77',
                playlistId: 'playlist-3',
                contentId: 77,
                isPinned: true,
                isActive: false,
            }),
        ]);
        TestBed.tick();

        // A row IS loaded — the one belonging to the copy that was pinned a
        // moment ago. Treating "loaded something" as "loaded this" makes the
        // button offer the old copy's timecode for the new one.
        expect(api.position()).toBeNull();
        expect(api.hasPosition()).toBe(false);
    });

    it('forgets the pinned row after a reset and drops a lookup still in flight', async () => {
        let resolveLookup: (
            value: PlaybackPositionData | null
        ) => void = () => {
            /* replaced below */
        };
        const load = jest.fn().mockImplementation(
            () =>
                new Promise<PlaybackPositionData | null>((resolve) => {
                    resolveLookup = resolve;
                })
        );
        const { api } = setup([source(), ALT], position(2538), load);
        TestBed.tick();

        // "Reset progress" cleared the pinned copy's row while its lookup
        // was still out: the button must read Play, not the row that the
        // lookup brings back afterwards.
        api.forgetPinnedPosition();
        resolveLookup(position(4200));
        await Promise.resolve();
        TestBed.tick();

        expect(api.position()).toBeNull();
        expect(api.hasPosition()).toBe(false);
    });

    it('drops a lookup the pin outran', async () => {
        let resolveFirst: (value: PlaybackPositionData | null) => void = () => {
            /* replaced below */
        };
        const load = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<PlaybackPositionData | null>((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(position(60));

        const { api, sourcesSignal } = setup(
            [source(), ALT],
            position(2538),
            load
        );
        TestBed.tick();

        const other = source({
            id: 'playlist-3:xtream:77',
            playlistId: 'playlist-3',
            contentId: 77,
            isPinned: true,
            isActive: false,
        });
        sourcesSignal.set([source(), other]);
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();

        // The first lookup lands late, describing a copy the button no longer
        // plays.
        resolveFirst(position(4200));
        await Promise.resolve();
        TestBed.tick();

        expect(api.position()?.positionSeconds).toBe(60);
    });
});

describe('isResumablePosition', () => {
    it('can resume a verified offset without a duration unless it is watched', () => {
        const checkpoint = { ...position(32), durationSeconds: undefined };
        expect(isResumablePosition(checkpoint)).toBe(true);
        expect(isResumablePosition({ ...checkpoint, watched: true })).toBe(
            false
        );
    });

    it('is false for a copy watched through', () => {
        // The primary button reads Play at this point, so a pinned start must
        // not seek back to where the film ended.
        expect(
            isResumablePosition({ ...position(6900), durationSeconds: 7200 })
        ).toBe(false);
    });

    it('is false at the very beginning', () => {
        expect(isResumablePosition(position(0))).toBe(false);
        expect(isResumablePosition(null)).toBe(false);
    });

    it('is true in the middle', () => {
        expect(isResumablePosition(position(2538))).toBe(true);
    });
});

describe('formatPlaybackPosition', () => {
    it('drops the hour when there is none', () => {
        expect(formatPlaybackPosition(position(123))).toBe('02:03');
    });

    it('keeps the hour when there is one', () => {
        expect(formatPlaybackPosition(position(3723))).toBe('01:02:03');
    });

    it('is empty without a position', () => {
        expect(formatPlaybackPosition(null)).toBe('');
    });
});
