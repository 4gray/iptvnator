import { TestBed } from '@angular/core/testing';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import {
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { StreamResolverService } from './stream-resolver.service';

const NOW_MS = Date.parse('2026-06-21T12:00:00.000Z');
const HOUR_MS = 3_600_000;

function item(
    name: string,
    overrides: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    return {
        uid: `m3u::playlist::${name}`,
        name,
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'playlist',
        playlistName: 'Playlist',
        tvgId: `${name}.id`,
        ...overrides,
    };
}

function program(
    channel: string,
    startMs = NOW_MS - HOUR_MS,
    stopMs = NOW_MS + HOUR_MS
): EpgProgram {
    return {
        channel,
        title: `On ${channel}`,
        desc: null,
        category: null,
        start: new Date(startMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
    };
}

describe('"On now" for M3U collection rows', () => {
    let service: StreamResolverService;
    let bridge: {
        supportsProgramLookup: boolean;
        supportsCurrentProgramBatch: boolean;
        getChannelPrograms: jest.Mock;
        getCurrentProgramsBatch: jest.Mock;
    };

    beforeEach(() => {
        jest.useFakeTimers({ now: NOW_MS });
        bridge = {
            supportsProgramLookup: true,
            supportsCurrentProgramBatch: true,
            getChannelPrograms: jest.fn(async (key: string) => [
                program(key, NOW_MS - 2 * HOUR_MS, NOW_MS),
                program(key, NOW_MS, NOW_MS + HOUR_MS),
            ]),
            getCurrentProgramsBatch: jest.fn(async (keys: string[]) =>
                Object.fromEntries(keys.map((key) => [key, program(key)]))
            ),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: PlaylistsService, useValue: {} },
                { provide: XtreamApiService, useValue: {} },
                { provide: XtreamUrlService, useValue: {} },
                { provide: DataService, useValue: {} },
                { provide: StalkerSessionService, useValue: {} },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => 0 },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                { provide: EpgRuntimeBridgeService, useValue: bridge },
            ],
        });
        service = TestBed.inject(StreamResolverService);
    });

    afterEach(() => {
        localStorage.removeItem('iptvnator.collectionEpgBatch');
        jest.useRealTimers();
    });

    it('reads all rows with one unscoped call and no schedule', async () => {
        const items = Array.from({ length: 50 }, (_, i) => item(`ch${i}`));

        const epgMap = await service.loadEpgForItems(items);

        expect(bridge.getCurrentProgramsBatch.mock.calls).toEqual([
            [items.map((row) => row.tvgId), { nowMs: NOW_MS }],
        ]);
        expect(bridge.getChannelPrograms).not.toHaveBeenCalled();
        expect(epgMap.size).toBe(50);
        expect(epgMap.get('ch49.id')?.title).toBe('On ch49.id');
    });

    it('asks once for rows that share a key and skips rows without one', async () => {
        const epgMap = await service.loadEpgForItems([
            item('a', { tvgId: ' shared ' }),
            item('b', { tvgId: 'shared', playlistId: 'other' }),
            item('Named', { tvgId: '' }),
            item(' ', { tvgId: '' }),
            item('film', { contentType: 'movie' }),
        ]);

        expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        expect(bridge.getCurrentProgramsBatch.mock.calls[0][0]).toEqual([
            'shared',
            'Named',
        ]);
        expect([...epgMap.keys()]).toEqual(['shared', 'Named']);
    });

    it('does not call the guide without M3U live rows', async () => {
        await service.loadEpgForItems([item('film', { contentType: 'movie' })]);

        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('keeps a manually mapped programme on the row that asked for it', async () => {
        // The desktop side resolves mappings and answers under the asked key.
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'news.id': program('mapped.channel'),
        });

        const epgMap = await service.loadEpgForItems([item('news')]);

        expect(epgMap.get('news.id')?.channel).toBe('mapped.channel');
    });

    it('does not show a programme at the instant it stops', async () => {
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'ended.id': program('ended', NOW_MS - HOUR_MS, NOW_MS),
            'last.id': program('last', NOW_MS - HOUR_MS, NOW_MS + 1),
        });

        const epgMap = await service.loadEpgForItems([
            item('ended'),
            item('last'),
        ]);

        expect(epgMap.get('ended.id')).toBeNull();
        expect(epgMap.get('last.id')?.title).toBe('On last');
    });

    it('reads schedules per row on a preload without the batch', async () => {
        bridge.supportsCurrentProgramBatch = false;

        const epgMap = await service.loadEpgForItems([item('a'), item('b')]);

        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
        expect(bridge.getChannelPrograms).toHaveBeenCalledTimes(2);
        expect(epgMap.get('b.id')?.start).toBe(new Date(NOW_MS).toISOString());
    });

    it('reads schedules per row with the kill switch on', async () => {
        localStorage.setItem('iptvnator.collectionEpgBatch', 'off');

        await service.loadEpgForItems([item('a'), item('b')]);

        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
        expect(bridge.getChannelPrograms).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['rejects', () => Promise.reject(new Error('guide unavailable'))],
        ['never answers', () => new Promise(() => undefined)],
        ['answers null', () => Promise.resolve(null)],
    ])('leaves the rows without a programme when it %s', async (_, read) => {
        bridge.getCurrentProgramsBatch.mockImplementation(read);

        const load = service.loadEpgForItems([item('a'), item('b')]);
        await jest.advanceTimersByTimeAsync(3000);

        expect([...(await load)]).toEqual([
            ['a.id', null],
            ['b.id', null],
        ]);
    });
});
