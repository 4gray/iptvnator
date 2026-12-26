import {
    clearStalkerSeriesPosition,
    saveStalkerSeriesPosition,
} from './stalker-series-view/stalker-series-position-compatibility';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { type StalkerSelectedVodItem } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { StalkerCatalogVodPosition } from './stalker-catalog-detail/stalker-catalog-vod-position';
import { StalkerSeriesPositionsService } from './stalker-series-view/stalker-series-positions.service';
import { StalkerSeriesPositionQueue } from './stalker-series-view/stalker-series-position-queue';

const source = 'synthetic-source';
const profile = 'profile:11111111-1111-4111-8111-111111111111';
const row: PlaybackPositionData = {
    playlistId: source,
    contentType: 'episode',
    seriesXtreamId: 42,
    contentXtreamId: 7,
    positionSeconds: 60,
    durationSeconds: 100,
};
function held<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
afterEach(() => {
    TestBed.resetTestingModule();
    setActivePersonalScope('shared');
});

describe('Stalker profile positions', () => {
    it.each(['save', 'clear'] as const)(
        'does not continue legacy %s cleanup in another profile',
        async (operation) => {
            const hold = held<void>();
            const save = jest.fn().mockReturnValue(hold.promise);
            const clear = jest.fn().mockReturnValue(hold.promise);
            const options = {
                repository: {
                    savePlaybackPosition: save,
                    clearPlaybackPosition: clear,
                },
                playlistId: source,
                position: row,
                legacyPosition: { ...row, contentXtreamId: 99 },
            };
            const pending =
                operation === 'save'
                    ? saveStalkerSeriesPosition(options)
                    : clearStalkerSeriesPosition(options);
            const outcome = expect(pending).rejects.toThrow(
                'profile has changed'
            );
            setActivePersonalScope(profile);
            hold.resolve();
            await outcome;
            expect(clear).toHaveBeenCalledTimes(operation === 'clear' ? 1 : 0);
        }
    );

    it('never starts a queued edit in the destination profile', async () => {
        const queue = new StalkerSeriesPositionQueue({
            isShown: () => true,
            read: async () => [],
            publish: () => undefined,
        });
        const context = queue.activate(source, 42);
        const hold = held<void>();
        const write = jest.fn(async () => undefined);
        const first = queue.enqueue(context, () => hold.promise);
        const second = queue.enqueue(context, write);
        const outcome = second.catch(() => undefined);
        await tick();
        setActivePersonalScope(profile);
        hold.resolve();
        await first.catch(() => undefined);
        await outcome;
        expect(write).not.toHaveBeenCalled();
    });

    function series() {
        const read = jest.fn().mockResolvedValue([row]);
        const save = jest.fn().mockResolvedValue(undefined);
        const clear = jest.fn().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                StalkerSeriesPositionsService,
                {
                    provide: StalkerStore,
                    useValue: { currentPlaylist: signal({ _id: source }) },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getSeriesPlaybackPositions: read,
                        savePlaybackPositionOrThrow: save,
                        clearPlaybackPositionOrThrow: clear,
                    },
                },
            ],
        });
        const service = TestBed.inject(StalkerSeriesPositionsService);
        service.bind({
            displayItem: signal({ id: '42' } as StalkerSelectedVodItem),
            mappedSeasons: signal({}),
        });
        service.loadShownSeries();
        return { service, read, save, clear };
    }

    it('clears mounted series positions and rejects the previous profile read', async () => {
        const { service, read } = series();
        await tick();
        expect(service.rawSeriesPositions()).toEqual([row]);
        service.episodePlaybackPositions.set(
            new Map([[row.contentXtreamId, row]])
        );
        const old = held<PlaybackPositionData[]>();
        read.mockReturnValueOnce(old.promise);
        announceActivityChange();
        await tick();
        read.mockReturnValueOnce(new Promise(() => undefined));
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.episodePlaybackPositions().size).toBe(0);
        expect(service.rawSeriesPositions()).toEqual([]);
        expect(service.seriesPositionsLoadedKey()).toBeNull();
        old.resolve([row]);
        await tick();
        expect(service.rawSeriesPositions()).toEqual([]);
    });

    it('clears mounted movie resume data before the next profile read finishes', async () => {
        const read = jest
            .fn()
            .mockResolvedValue({ ...row, contentType: 'vod' });
        TestBed.configureTestingModule({});
        const positions = new StalkerCatalogVodPosition({
            playbackPositions: { getPlaybackPosition: read },
            playbackPositionBridge: {
                onPlaybackPositionUpdate: () => undefined,
            },
            playlistId: () => source,
            selectedItem: signal({ id: '7' } as StalkerSelectedVodItem),
            contentType: () => 'vod',
            isSeriesDetail: () => false,
        });
        TestBed.runInInjectionContext(() => positions.connect());
        TestBed.tick();
        await tick();
        expect(positions.position()?.positionSeconds).toBe(60);
        read.mockReturnValueOnce(new Promise(() => undefined));
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(positions.position()).toBeNull();
        expect(positions.loaded()).toBe(false);
        positions.disconnect();
    });
});
