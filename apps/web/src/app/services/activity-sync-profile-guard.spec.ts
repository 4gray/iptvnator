import { TestBed } from '@angular/core/testing';
import { EnvironmentInjector } from '@angular/core';
import {
    PwaXtreamDataSource,
    type IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { personalPositionsUnavailable } from './activity-personal-positions';
import { ActivitySyncRuntime } from './activity-sync-runtime';
import type {
    PlayerContentInfo,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    activityDataSourceFactory,
    activityEventsFactory,
    loadActivityRuntime,
} from './activity-sync.providers';

const KIDS = 'profile:11111111-1111-4111-8111-111111111111';

/** No sync has ever been turned on here: the raw stores are the household's. */
describe('the data source for a profile without any sync consent', () => {
    let raw: Record<string, jest.Mock>;
    let source: IXtreamDataSource;

    beforeEach(() => {
        localStorage.clear();
        raw = {
            getFavorites: jest.fn(async () => ['household']),
            addFavorite: jest.fn(async () => undefined),
            getRecentItems: jest.fn(async () => ['household']),
            addRecentItem: jest.fn(async () => undefined),
            getPlaybackPosition: jest.fn(async () => ({ household: true })),
            savePlaybackPosition: jest.fn(async () => undefined),
        };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: false },
                },
                {
                    provide: PwaXtreamDataSource,
                    useValue: raw,
                },
            ],
        });
        source = TestBed.runInInjectionContext(() => {
            const factory = activityDataSourceFactory();
            return factory;
        });
    });
    afterEach(() => setActivePersonalScope('shared'));

    it('keeps the Default profile on the household stores', async () => {
        await source.getFavorites?.('s' as never);
        expect(raw['getFavorites']).toHaveBeenCalled();
    });

    it('gives another profile empty reads and refuses its writes', async () => {
        setActivePersonalScope(KIDS);
        await expect(
            Promise.resolve(source.getFavorites('s'))
        ).resolves.toEqual([]);
        await expect(
            Promise.resolve(source.getRecentItems('s'))
        ).resolves.toEqual([]);
        await expect(
            Promise.resolve(source.getPlaybackPosition('s', 1, 'vod'))
        ).resolves.toBe(null);
        await expect(
            Promise.resolve().then(() => source.addFavorite(1, 's'))
        ).rejects.toThrow('sync turned on');
        await expect(
            Promise.resolve().then(() =>
                source.savePlaybackPosition('s', {} as never)
            )
        ).rejects.toThrow('sync turned on');
        expect(raw['getFavorites']).not.toHaveBeenCalled();
        expect(raw['getRecentItems']).not.toHaveBeenCalled();
        expect(raw['getPlaybackPosition']).not.toHaveBeenCalled();
        expect(raw['addFavorite']).not.toHaveBeenCalled();
        expect(raw['savePlaybackPosition']).not.toHaveBeenCalled();
    });
});

/**
 * Activity sync is off and its runtime was never loaded through the data
 * source (a profile switch injects it directly): the raw positions are the
 * household's, so another profile is handed to the runtime, whose guard
 * gives it empty reads and refuses its writes.
 */
describe('playback positions for a profile without activity sync', () => {
    let raw: Record<string, jest.Mock>;
    let invoke: jest.Mock;
    let source: IXtreamDataSource;

    beforeEach(() => {
        localStorage.clear();
        raw = {
            getFavorites: jest.fn(async () => ['household']),
            isFavorite: jest.fn(async () => true),
            getRecentItems: jest.fn(async () => ['household']),
            clearRecentItems: jest.fn(async () => undefined),
            addFavorite: jest.fn(async () => undefined),
            getPlaybackPosition: jest.fn(async () => ({ household: true })),
            getAllPlaybackPositions: jest.fn(async () => [{ household: true }]),
            savePlaybackPosition: jest.fn(async () => undefined),
            clearPlaybackPosition: jest.fn(async () => undefined),
        };
        invoke = jest.fn(async (_raw: unknown, method: string) =>
            personalPositionsUnavailable(method)
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: false },
                },
                { provide: PwaXtreamDataSource, useValue: raw },
                { provide: ActivitySyncRuntime, useValue: { invoke } },
            ],
        });
        source = TestBed.runInInjectionContext(activityDataSourceFactory);
    });
    afterEach(() => setActivePersonalScope('shared'));

    it('rejects foreign native saves on the unsynced raw fast path', async () => {
        await expect(
            source.savePlaybackPosition('synthetic-source', {
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 30,
                personalScope: KIDS,
            })
        ).rejects.toThrow('profile has changed');
        expect(raw['savePlaybackPosition']).not.toHaveBeenCalled();
    });

    it('keeps the Default profile on the household positions', async () => {
        await expect(
            source.getPlaybackPosition('s', 1, 'vod')
        ).resolves.toEqual({ household: true });
        expect(raw['getPlaybackPosition']).toHaveBeenCalled();
        expect(invoke).not.toHaveBeenCalled();
    });

    it.each(['raw', 'loaded'])(
        'discards a delayed %s playback read after a switch, even on returning to Default',
        async (path) => {
            const method = 'getAllPlaybackPositions';
            const read = path === 'raw' ? raw[method] : invoke;
            if (path === 'loaded')
                await loadActivityRuntime(TestBed.inject(EnvironmentInjector));
            let finish!: () => void;
            const entered = new Promise<void>((started) =>
                read.mockImplementationOnce(() => {
                    started();
                    return new Promise((resolve) => {
                        finish = () => resolve([{ household: true }]);
                    });
                })
            );
            const pending = source.getAllPlaybackPositions('s');
            await entered;
            setActivePersonalScope(KIDS);
            setActivePersonalScope('shared');
            finish();
            await expect(pending).rejects.toThrow('profile has changed');
        }
    );

    it('discards pending household favorites and recents after a switch', async () => {
        const reads = [
            source.getFavorites('s'),
            source.isFavorite(1, 's'),
            source.getRecentItems('s'),
        ];
        setActivePersonalScope(KIDS);
        for (const read of reads)
            await expect(read).rejects.toThrow('profile has changed');
    });

    it('keeps unsynced favorites and recents in the Default profile', async () => {
        await expect(source.getFavorites('s')).resolves.toEqual(['household']);
        await expect(source.getRecentItems('s')).resolves.toEqual([
            'household',
        ]);
        setActivePersonalScope(KIDS);
        await expect(source.getFavorites('s')).resolves.toEqual([]);
        await expect(source.getRecentItems('s')).resolves.toEqual([]);
        await expect(source.isFavorite(1, 's')).resolves.toBe(false);
        await expect(source.addFavorite(1, 's')).rejects.toThrow(
            'sync turned on'
        );
        await expect(source.clearRecentItems('s')).rejects.toThrow(
            'sync turned on'
        );
        expect(raw['getFavorites']).toHaveBeenCalledTimes(1);
        expect(raw['getRecentItems']).toHaveBeenCalledTimes(1);
        expect(raw['addFavorite']).not.toHaveBeenCalled();
        expect(raw['clearRecentItems']).not.toHaveBeenCalled();
    });

    it('captures an unsynced launch before loading the runtime and routes its late update through that runtime', async () => {
        const events = TestBed.runInInjectionContext(activityEventsFactory);
        const begin = jest.fn(async () => undefined);
        Object.assign(TestBed.inject(ActivitySyncRuntime), { begin });
        const info: PlayerContentInfo = {
            playlistId: 's',
            contentXtreamId: 1,
            contentType: 'vod',
        };
        setActivePersonalScope(KIDS);
        const launch = events.begin(info);
        expect(info.activitySessionId).toBeTruthy();
        setActivePersonalScope('shared');
        const late = source.savePlaybackPosition('s', {
            ...info,
            positionSeconds: 1,
        } as PlaybackPositionData);
        await launch;
        await expect(late).rejects.toThrow();
        expect(begin).toHaveBeenCalledWith(info, undefined, KIDS);
        expect(begin.mock.invocationCallOrder[0]).toBeLessThan(
            invoke.mock.invocationCallOrder[0]
        );
        expect(raw['savePlaybackPosition']).not.toHaveBeenCalled();
    });

    it('sends another profile to the runtime guard, never to the raw store', async () => {
        setActivePersonalScope(KIDS);
        await expect(source.getPlaybackPosition('s', 1, 'vod')).resolves.toBe(
            null
        );
        await expect(
            source.savePlaybackPosition('s', {} as never)
        ).rejects.toThrow('sync turned on');
        await expect(
            source.clearPlaybackPosition('s', 1, 'vod')
        ).rejects.toThrow('sync turned on');
        expect(invoke).toHaveBeenCalledTimes(3);
        for (const method of Object.values(raw))
            expect(method).not.toHaveBeenCalled();
    });
});
