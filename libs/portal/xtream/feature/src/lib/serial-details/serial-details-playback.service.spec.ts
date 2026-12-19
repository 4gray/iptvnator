import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import { type XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import type {
    ExternalPlayerSession,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    SerialDetailsPlaybackService,
    type XtreamSerieDetailsView,
} from './serial-details-playback.service';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details-resume-target.token';
import { SerialDetailsSeasonWatchService } from './serial-details-season-watch.service';

function episode(id: number): XtreamSerieEpisode {
    return {
        id: String(id),
        season: 1,
        episode_num: id - 1000,
        title: `Episode ${id - 1000}`,
    } as XtreamSerieEpisode;
}

function seriesView(seriesId: number): XtreamSerieDetailsView {
    return {
        series_id: seriesId,
        info: {},
        episodes: { '1': [episode(1001), episode(1002)] },
    } as unknown as XtreamSerieDetailsView;
}

const opened = {
    id: 'mpv-1',
    player: 'mpv',
    status: 'opened',
} as ExternalPlayerSession;

/** The series on screen; the component feeds it from the store. */
const selectedItem = signal<XtreamSerieDetailsView | null>(null);
const isEmbeddedPlayer = jest.fn();
const openResolvedPlayback = jest.fn();
const openExternalPlayback = jest.fn();
const savePlaybackPosition = jest.fn();
const getSeriesPlaybackPositions = jest.fn().mockResolvedValue([]);

beforeEach(() => {
    jest.resetAllMocks();
    selectedItem.set(seriesView(103));
    isEmbeddedPlayer.mockReturnValue(false);
    openResolvedPlayback.mockResolvedValue(undefined);
    openExternalPlayback.mockResolvedValue(undefined);
    savePlaybackPosition.mockResolvedValue(undefined);
    getSeriesPlaybackPositions.mockReset().mockResolvedValue([]);
});

/** A fresh page: the component provides the service, so each visit gets its own instance. */
function createPage(
    playlist: Pick<
        XtreamPlaylistData,
        'id' | 'userAgent' | 'referrer' | 'origin'
    > = {
        id: 'xtream-1',
    }
): SerialDetailsPlaybackService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            SerialDetailsPlaybackService,
            {
                provide: ActivatedRoute,
                useValue: { snapshot: { params: { serialId: '103' } } },
            },
            {
                provide: XtreamStore,
                useValue: {
                    currentPlaylist: signal(playlist),
                    constructEpisodeStreamUrl: (item: XtreamSerieEpisode) =>
                        `http://xtream.example/series/${item.id}.mp4`,
                },
            },
            {
                provide: PORTAL_PLAYBACK_POSITIONS,
                useValue: { savePlaybackPosition, getSeriesPlaybackPositions },
            },
            {
                provide: PORTAL_PLAYER,
                useValue: {
                    isEmbeddedPlayer,
                    openResolvedPlayback,
                    openExternalPlayback,
                },
            },
            {
                provide: PORTAL_EXTERNAL_PLAYBACK,
                useValue: { activeSession: signal(null) },
            },
            {
                provide: PlaybackPositionRuntimeBridgeService,
                useValue: { onPlaybackPositionUpdate: () => undefined },
            },
            { provide: PlaybackHistoryGate, useValue: { defer: jest.fn() } },
            { provide: XTREAM_SERIES_RESUME_TARGET, useValue: signal(null) },
            {
                provide: SerialDetailsSeasonWatchService,
                useValue: { batchRunning: signal(false) },
            },
        ],
    });
    const service = TestBed.inject(SerialDetailsPlaybackService);
    service.bind({ selectedItem });
    return service;
}

/** Lets the launch chain and the launch bookkeeping run their microtasks. */
const flush = () => new Promise((resolve) => setTimeout(resolve));

/** Launches a test may have left open; see the `afterEach`. */
const heldLaunches: Array<() => void> = [];

/** Keeps the next launch through `open` unsettled until the returned function is called. */
function holdLaunch(
    open: jest.Mock
): (session?: ExternalPlayerSession) => void {
    let settle!: (session?: ExternalPlayerSession) => void;
    open.mockReturnValueOnce(
        new Promise<ExternalPlayerSession | void>(
            (resolve) => (settle = resolve)
        )
    );
    heldLaunches.push(() => settle());
    return settle;
}

// The launch chain is module state: a launch a failed test left open would
// keep the owner pending and hold up every later test's launch.
afterEach(async () => {
    heldLaunches.splice(0).forEach((release) => release());
    await flush();
});

describe('episode playback headers', () => {
    it.each(['inline', 'mpv', 'vlc'] as const)(
        'carries the playlist headers into %s playback and the next episode',
        async (target) => {
            const service = createPage({
                id: 'xtream-1',
                userAgent: 'SyntheticPlayer/1.0',
                referrer: 'https://portal.example/player',
                origin: 'https://portal.example',
            });
            isEmbeddedPlayer.mockReturnValue(target === 'inline');
            const player = target === 'inline' ? undefined : target;
            const headers = {
                userAgent: 'SyntheticPlayer/1.0',
                referer: 'https://portal.example/player',
                origin: 'https://portal.example',
            };

            await service.playEpisode(episode(1001), player);
            if (target === 'inline') {
                expect(service.inlinePlayback()).toEqual(
                    expect.objectContaining(headers)
                );
                service.playNextEpisode();
                expect(service.inlinePlayback()).toEqual(
                    expect.objectContaining({
                        ...headers,
                        contentInfo: expect.objectContaining({
                            contentXtreamId: 1002,
                        }),
                    })
                );
            } else {
                expect(openExternalPlayback).toHaveBeenCalledWith(
                    expect.objectContaining(headers),
                    target
                );
            }
        }
    );
});

describe('SerialDetailsPlaybackService page token', () => {
    it('gives a recreated page of the same series a token of its own', () => {
        const first = createPage();
        const firstOwner = first.launchOwner();
        const firstToken = first.pageToken();

        const reopened = createPage();

        expect(reopened.launchOwner()).toBe(firstOwner);
        expect(reopened.pageToken()).not.toBe(firstToken);
    });

    it('changes the token when the page moves on to another series', () => {
        const page = createPage();
        const token = page.pageToken();

        page.resetForNewSeries();

        expect(page.launchOwner()).toBe('xtream-1:103');
        expect(page.pageToken()).not.toBe(token);
    });
});

describe('SerialDetailsPlaybackService start during a forced launch', () => {
    it('queues a regular start until the forced launch settled', async () => {
        isEmbeddedPlayer.mockReturnValue(true);
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const forced = page.playEpisode(episode(1001), 'mpv');
        expect(page.forcedLaunchPending()).toBe(true);

        // Play pressed while MPV still opens: the inline player must not
        // start beside it.
        page.playEpisode(episode(1002));
        await flush();
        expect(page.inlinePlayback()).toBeNull();

        settleLaunch(opened);
        await forced;
        await flush();
        expect(page.forcedLaunchPending()).toBe(false);
        expect(page.inlinePlayback()?.contentInfo?.contentXtreamId).toBe(1002);
    });

    it('sends a forced start down the launch chain, not into the queue', async () => {
        isEmbeddedPlayer.mockReturnValue(true);
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const first = page.playEpisode(episode(1001), 'mpv');
        const second = page.playEpisode(episode(1002), 'vlc');
        await flush();
        expect(openExternalPlayback).toHaveBeenCalledTimes(1);

        settleLaunch(opened);
        await first;
        await second;
        await flush();
        // A queued choice replays as a regular start: it would lose its
        // player and open inline.
        expect(openExternalPlayback).toHaveBeenLastCalledWith(
            expect.objectContaining({
                contentInfo: expect.objectContaining({ contentXtreamId: 1002 }),
            }),
            'vlc'
        );
        expect(page.inlinePlayback()).toBeNull();
    });
});

describe('SerialDetailsPlaybackService launch position', () => {
    it('records the launch position once a forced launch settles on the same visit', async () => {
        const page = createPage();
        openExternalPlayback.mockResolvedValue(opened);

        await page.playEpisode(episode(1002), 'mpv');
        await flush();

        expect(savePlaybackPosition).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1002,
                contentType: 'episode',
                seriesXtreamId: 103,
                positionSeconds: 0,
            })
        );
        expect(page.episodePlaybackPositions().get(1002)?.positionSeconds).toBe(
            0
        );
    });

    it('skips the launch position once the page moved on to another series', async () => {
        const page = createPage();
        // The configured external player launches outside the forced
        // chain: nothing but the page token notices the move.
        const settleLaunch = holdLaunch(openResolvedPlayback);
        const launch = page.playEpisode(episode(1002));

        selectedItem.set(seriesView(104));
        page.resetForNewSeries();
        settleLaunch(opened);
        await launch;
        await flush();

        expect(savePlaybackPosition).not.toHaveBeenCalled();
        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });

    it('skips the launch position of a visit the viewer left and came back to', async () => {
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const launch = page.playEpisode(episode(1002), 'mpv');
        await flush();

        // Another series and back: the chain still launches for its owner,
        // only the visit differs.
        selectedItem.set(seriesView(104));
        page.resetForNewSeries();
        selectedItem.set(seriesView(103));
        page.resetForNewSeries();
        settleLaunch(opened);
        await expect(launch).resolves.toBe(opened);
        await flush();

        expect(savePlaybackPosition).not.toHaveBeenCalled();
        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });

    it('leaves the episode unmarked when the page moved on while the position saved', async () => {
        const page = createPage();
        openExternalPlayback.mockResolvedValue(opened);
        let settleSave: () => void = () => undefined;
        savePlaybackPosition.mockImplementation(
            () => new Promise<void>((resolve) => (settleSave = resolve))
        );

        await page.playEpisode(episode(1002), 'mpv');
        await flush();
        expect(savePlaybackPosition).toHaveBeenCalledTimes(1);

        page.resetForNewSeries();
        settleSave();
        await flush();

        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });
});

describe('SerialDetailsPlaybackService inline position', () => {
    /** One timeupdate per second, as the inline engine reports them. */
    function playUntil(
        service: SerialDetailsPlaybackService,
        from: number,
        to: number
    ): void {
        for (let second = from; second <= to; second++) {
            service.handleInlineTimeUpdate({
                currentTime: second,
                duration: 2700,
            });
        }
    }

    function savedSeconds(episodeId: number): number[] {
        return savePlaybackPosition.mock.calls
            .filter(([, position]) => position.contentXtreamId === episodeId)
            .map(([, position]) => position.positionSeconds);
    }

    it('saves the latest position when the inline player closes', async () => {
        const service = createPage();
        isEmbeddedPlayer.mockReturnValue(true);
        await service.playEpisode(episode(1001));
        playUntil(service, 600, 614);

        service.closeInlinePlayer();

        expect(savedSeconds(1001)).toEqual([600, 614]);
        await Promise.resolve();
        expect(service.episodePlaybackPositions().get(1001)).toEqual(
            expect.objectContaining({ positionSeconds: 614 })
        );
    });

    it('saves the superseded episode under its own key before the next one starts', async () => {
        const service = createPage();
        isEmbeddedPlayer.mockReturnValue(true);
        await service.playEpisode(episode(1001));
        playUntil(service, 600, 614);

        service.playNextEpisode();
        playUntil(service, 0, 3);

        expect(savedSeconds(1001)).toEqual([600, 614]);
        // The next episode writes its own first tick at once.
        expect(savedSeconds(1002)).toEqual([0]);
    });

    it('keeps the previous series out of the next one when the page moves on', async () => {
        const service = createPage();
        isEmbeddedPlayer.mockReturnValue(true);
        await service.playEpisode(episode(1001));
        playUntil(service, 600, 614);

        selectedItem.set(seriesView(104));
        service.resetForNewSeries();

        expect(savedSeconds(1001)).toEqual([600, 614]);
        expect(service.episodePlaybackPositions().size).toBe(0);
    });
});

describe('profile position ownership', () => {
    it('retires inline episode checkpoints and held progress on a profile switch', () => {
        const page = createPage();
        page.inlinePlayback.set({
            streamUrl: 'https://media.example.test/episode',
            title: 'Synthetic episode',
            contentInfo: {
                playlistId: 'xtream-1',
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
            },
        });
        page.handleInlineTimeUpdate({ currentTime: 10, duration: 100 });
        page.handleInlineTimeUpdate({ currentTime: 11, duration: 100 });
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        const saves = savePlaybackPosition.mock.calls.length;
        page.handleInlineTimeUpdate({
            currentTime: 12,
            duration: 100,
            checkpoint: true,
        });
        page.closeInlinePlayer();
        expect(page.episodePlaybackPositions().size).toBe(0);
        expect(savePlaybackPosition).toHaveBeenCalledTimes(saves);
        expect(page.inlinePlayback()).toBeNull();
    });

    it('clears series resume offsets immediately and rejects the previous profile read', async () => {
        const page = createPage();
        const row = {
            contentXtreamId: 1001,
            contentType: 'episode' as const,
            seriesXtreamId: 103,
            positionSeconds: 60,
        };
        getSeriesPlaybackPositions.mockResolvedValueOnce([row]);
        await page.loadSeriesPlaybackPositions('xtream-1', 103);
        let finish!: (rows: (typeof row)[]) => void;
        getSeriesPlaybackPositions.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const pending = page.loadSeriesPlaybackPositions('xtream-1', 103);
        getSeriesPlaybackPositions.mockReturnValueOnce(
            new Promise(() => undefined)
        );
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(page.episodePlaybackPositions().size).toBe(0);
        finish([row]);
        await pending;
        expect(page.episodePlaybackPositions().size).toBe(0);
    });
});
