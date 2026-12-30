import { EPG_RUNTIME_BACKEND } from '@iptvnator/services';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import { ExploreAiringsService } from './explore-airings.service';
import type { ExploreNode } from './explore-graph';

describe('ExploreAiringsService', () => {
    const node: ExploreNode = {
        key: 'movie:900101',
        kind: 'movie',
        tmdbId: 900101,
        title: 'Glass Harbour',
    } as ExploreNode;

    const lock = {
        version: signal(0),
        withholdsEverything: signal(false),
    };
    const answer = {
        'movie:900101': [
            {
                title: 'Glass Harbour',
                start: '2031-04-02T18:00:00Z',
                stop: '2031-04-02T19:00:00Z',
                channelId: 'harbour-one',
                channelName: 'Harbour One',
                channelIcon: null,
                stream: null,
            },
        ],
    };

    function setup(offsetMinutes: number, reply: () => unknown) {
        const findEpgAirings = vi
            .fn<(request: { fromMs: number }) => Promise<unknown>>()
            .mockImplementation(async () => reply());
        (window as { electron?: unknown }).electron = { findEpgAirings };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: signal(offsetMinutes),
                    },
                },
                { provide: ParentalLockService, useValue: lock },
            ],
        });
        return {
            findEpgAirings,
            service: TestBed.inject(ExploreAiringsService),
        };
    }

    afterEach(() => {
        lock.version.set(0);
        lock.withholdsEverything.set(false);
        delete (window as { electron?: unknown }).electron;
    });

    it('keeps desktop airings inaccessible with a guide-only backend', async () => {
        TestBed.overrideProvider(EPG_RUNTIME_BACKEND, { useValue: () => ({}) });
        const { service, findEpgAirings } = setup(0, () => answer);
        expect(service.isAvailable).toBe(false);
        expect(await service.find([node])).toEqual(new Map());
        expect(findEpgAirings).not.toHaveBeenCalled();
    });

    it('applies the saved EPG time correction to the window and times', async () => {
        const hour = 3_600_000;
        const { findEpgAirings, service } = setup(60, () => answer);
        const nowMs = Date.parse('2031-04-02T19:30:00Z');

        const airings = await service.find([node], nowMs);

        expect(findEpgAirings.mock.calls[0][0]).toMatchObject({
            fromMs: nowMs - hour,
        });
        // A raw 18:00–19:00 listing airs 19:00–20:00 once corrected.
        expect(airings.get('movie:900101')?.[0]).toMatchObject({
            startMs: Date.parse('2031-04-02T19:00:00Z'),
            stopMs: Date.parse('2031-04-02T20:00:00Z'),
        });
    });

    it('shows nothing while the lock withholds everything', async () => {
        lock.withholdsEverything.set(true);
        const { findEpgAirings, service } = setup(0, () => answer);

        expect((await service.find([node])).size).toBe(0);
        expect(findEpgAirings).not.toHaveBeenCalled();
    });

    it('drops a reply that arrives after the lock changed', async () => {
        const { service } = setup(0, () => {
            lock.version.set(1);
            return answer;
        });

        expect((await service.find([node])).size).toBe(0);
    });
});
