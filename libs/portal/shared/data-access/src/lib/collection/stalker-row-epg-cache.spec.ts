import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import {
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    DataService,
    EpgSourceSettingsService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { type EpgProgram, type Playlist } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    STALKER_ROW_EPG_CACHE_KILL_SWITCH_KEY as KILL_SWITCH,
    StalkerRowEpgCache,
} from './stalker-row-epg-cache';
import { StreamResolverService } from './stream-resolver.service';

interface PortalRequest {
    url: string;
    params: { ch_id: string; size: string };
}

const START_MS = Date.parse('2026-05-23T10:00:00.000Z');
const MINUTE = 60_000;

function rows(count: number, playlistId = 'stalker-1') {
    return Array.from({ length: count }, (_, index): UnifiedCollectionItem => ({
        uid: `stalker::${playlistId}::${index + 1}`,
        name: `Channel ${index + 1}`,
        contentType: 'live',
        sourceType: 'stalker',
        playlistId,
        playlistName: 'Stalker',
        stalkerId: String(index + 1),
    }));
}

function portalEntry(
    { params }: PortalRequest,
    name: string,
    startMin: number,
    stopMin: number
) {
    const start = START_MS + startMin * MINUTE;
    const stop = START_MS + stopMin * MINUTE;
    return {
        id: name,
        name,
        ch_id: params.ch_id,
        time: new Date(start).toISOString(),
        time_to: new Date(stop).toISOString(),
        start_timestamp: String(start / 1000),
        stop_timestamp: String(stop / 1000),
    };
}

function titles(epgMap: Map<string, EpgProgram | null>) {
    return [...epgMap.values()].map((program) => program?.title ?? null);
}

/** Portal requests of the "now playing" Stalker rows, counted at the transport. */
describe('Stalker row EPG cache', () => {
    let service: StreamResolverService;
    let playlists: Record<string, Partial<Playlist>>;
    let request: jest.Mock;
    let offsetMinutes: number;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START_MS);
        localStorage.removeItem(KILL_SWITCH);
        offsetMinutes = 0;
        playlists = {
            'stalker-1': {
                _id: 'stalker-1',
                portalUrl: 'https://one.example.com/portal.php',
                macAddress: '00:11:22:33:44:55',
                isFullStalkerPortal: false,
            },
            'stalker-2': {
                _id: 'stalker-2',
                portalUrl: 'https://two.example.com/portal.php',
                macAddress: '00:11:22:33:44:55',
                isFullStalkerPortal: false,
            },
        };
        request = jest.fn(async (_type: string, payload: PortalRequest) => ({
            js: [portalEntry(payload, `On ${payload.url}`, -10, 30)],
        }));

        TestBed.configureTestingModule({
            providers: [
                StreamResolverService,
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: (id: string) => of(playlists[id]),
                    },
                },
                { provide: XtreamApiService, useValue: {} },
                { provide: XtreamUrlService, useValue: {} },
                { provide: DataService, useValue: { sendIpcEvent: request } },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => offsetMinutes,
                    },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { supportsProgramLookup: false },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        ensureToken: async () => ({ token: null }),
                    },
                },
            ],
        });
        service = TestBed.inject(StreamResolverService);
    });

    afterEach(() => {
        jest.useRealTimers();
        localStorage.removeItem(KILL_SWITCH);
    });

    it('asks once per channel for three loads of 50 rows', async () => {
        await service.loadEpgForItems(rows(50));
        await service.loadEpgForItems(rows(50));
        const last = await service.loadEpgForItems(rows(50));

        expect(request).toHaveBeenCalledTimes(50);
        expect(last.size).toBe(50);
        expect(titles(last)).not.toContain(null);
    });

    it('asks only for the row that a list change added', async () => {
        await service.loadEpgForItems(rows(50));
        await service.loadEpgForItems(rows(51));

        expect(request).toHaveBeenCalledTimes(51);
    });

    it('shares the requests in flight between overlapping loads', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        request.mockImplementation(async (_type, payload: PortalRequest) => {
            maxInFlight = Math.max(maxInFlight, ++inFlight);
            await new Promise((resolve) => setTimeout(resolve, 500));
            inFlight--;
            return { js: [portalEntry(payload, 'Now', -10, 30)] };
        });

        const loads = Promise.all([
            service.loadEpgForItems(rows(50)),
            service.loadEpgForItems(rows(50)),
        ]);
        await jest.advanceTimersByTimeAsync(1000);
        const [first, second] = await loads;

        expect(maxInFlight).toBe(50);
        expect(request).toHaveBeenCalledTimes(50);
        expect(titles(first)).toEqual(titles(second));
    });

    it('does not wait on a request that hangs for a whole minute', async () => {
        request.mockImplementationOnce(() => new Promise(() => undefined));
        void service.loadEpgForItems(rows(1));
        await jest.advanceTimersByTimeAsync(MINUTE);

        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'On https://one.example.com/portal.php',
        ]);
    });

    it('asks again after 60 seconds', async () => {
        await service.loadEpgForItems(rows(2));
        jest.setSystemTime(START_MS + MINUTE - 1);
        await service.loadEpgForItems(rows(2));
        expect(request).toHaveBeenCalledTimes(2);

        jest.setSystemTime(START_MS + MINUTE);
        await service.loadEpgForItems(rows(2));
        expect(request).toHaveBeenCalledTimes(4);
    });

    it('forgets answers that are too old to be used again', async () => {
        const cache = new StalkerRowEpgCache();
        const load = (channelId: string) =>
            cache.load({
                playlist: playlists['stalker-1'] as Playlist,
                channelId,
                size: 1,
                offsetMinutes: 0,
                revision: 0,
                fetch: async () => [],
            });
        const kept = (cache as unknown as { entries: Map<string, unknown> })
            .entries;

        await Promise.all([load('1'), load('2'), load('3')]);
        jest.setSystemTime(START_MS + MINUTE - 1);
        await load('4');
        expect(kept.size).toBe(4);

        jest.setSystemTime(START_MS + MINUTE);
        await load('5');
        expect(kept.size).toBe(2);
    });

    it('asks again as soon as the kept programme has ended', async () => {
        request.mockImplementation(async (_type, payload: PortalRequest) => ({
            js: [
                Date.now() < START_MS + MINUTE / 2
                    ? portalEntry(payload, 'Ending', -30, 0.5)
                    : portalEntry(payload, 'Next', 0.5, 30),
            ],
        }));

        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'Ending',
        ]);
        jest.setSystemTime(START_MS + MINUTE / 2);
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'Next',
        ]);
        expect(request).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['a failed', () => Promise.reject(new Error('portal down'))],
        ['an empty', () => Promise.resolve({ js: [] })],
    ])('holds off for 30 seconds after %s answer', async (_name, answer) => {
        request.mockImplementationOnce(answer);

        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([null]);
        jest.setSystemTime(START_MS + MINUTE / 2 - 1);
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([null]);
        expect(request).toHaveBeenCalledTimes(1);

        jest.setSystemTime(START_MS + MINUTE / 2);
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'On https://one.example.com/portal.php',
        ]);
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('drops the answers when the guide sources change', async () => {
        const sources = TestBed.inject(EpgSourceSettingsService);
        await service.loadEpgForItems(rows(3));

        sources.changed$.next();
        await service.loadEpgForItems(rows(3));

        expect(request).toHaveBeenCalledTimes(6);
    });

    it('never reuses an answer requested under an older source revision', async () => {
        const sources = TestBed.inject(EpgSourceSettingsService);
        let answer!: (response: unknown) => void;
        request.mockImplementationOnce(
            () => new Promise((resolve) => (answer = resolve))
        );
        const retired = service.loadEpgForItems(rows(1));
        await jest.advanceTimersByTimeAsync(0);

        // The revision moves before `changed$` fires, and the load that is
        // still on the wire answers after both.
        sources.revision.update((revision) => revision + 1);
        await service.loadEpgForItems(rows(1));
        expect(request).toHaveBeenCalledTimes(2);

        answer({ js: [] });
        await retired;
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'On https://one.example.com/portal.php',
        ]);
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('applies a changed display offset to the kept items', async () => {
        request.mockImplementation(async (_type, payload: PortalRequest) => ({
            js: [
                portalEntry(payload, 'An hour ago', -70, -40),
                portalEntry(payload, 'Now', -10, 30),
            ],
        }));

        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual(['Now']);
        offsetMinutes = 60;
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'An hour ago',
        ]);
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('asks again when the display offset needs a wider window', async () => {
        await service.loadEpgForItems(rows(1));
        offsetMinutes = -60;
        await service.loadEpgForItems(rows(1));

        expect(request.mock.calls.map(([, { params }]) => params.size)).toEqual(
            ['1', '5']
        );
    });

    it('never shares an answer between portals', async () => {
        const both = [...rows(1), ...rows(1, 'stalker-2')];
        await service.loadEpgForItems(both);
        expect(titles(await service.loadEpgForItems(both))).toEqual([
            'On https://one.example.com/portal.php',
            'On https://two.example.com/portal.php',
        ]);
        expect(request).toHaveBeenCalledTimes(2);

        // Same playlist, pointed at another portal by an edit.
        playlists['stalker-1'] = {
            ...playlists['stalker-1'],
            portalUrl: 'https://three.example.com/portal.php',
        };
        expect(titles(await service.loadEpgForItems(rows(1)))).toEqual([
            'On https://three.example.com/portal.php',
        ]);
    });

    it('asks on every load while the kill switch is off', async () => {
        localStorage.setItem(KILL_SWITCH, 'off');

        await service.loadEpgForItems(rows(5));
        await service.loadEpgForItems(rows(5));

        expect(request).toHaveBeenCalledTimes(10);
    });
});
