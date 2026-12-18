import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import {
    EpgQueueService,
    type EpgQueueResult,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import {
    EpgRefreshCoordinator,
    type EpgRefreshContribution,
} from '../portal-channels-list/epg-refresh-coordinator.service';
import { RecentlyAddedLiveEpg } from './recently-added-live-epg';
import type { RecentlyAddedItem } from './recently-added.utils';

const T0 = Date.parse('2026-05-19T12:00:00.000Z');
const MINUTE = 60_000;

function programme(title: string, startMs: number, stopMs: number): EpgItem {
    return {
        id: title,
        epg_id: '1',
        title,
        lang: 'en',
        start: new Date(startMs).toISOString(),
        end: new Date(stopMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
        description: '',
        channel_id: 'news.example',
        start_timestamp: String(startMs / 1000),
        stop_timestamp: String(stopMs / 1000),
    };
}

const channel = {
    xtream_id: 7,
    name: 'Example News',
    title: 'Example News',
    epg_channel_id: 'news.example',
} as unknown as RecentlyAddedItem;

describe('RecentlyAddedLiveEpg', () => {
    let now: number;
    let cache: Map<number, EpgItem[]>;
    let results: Subject<EpgQueueResult>;
    let queue: {
        epgResult$: Subject<EpgQueueResult>;
        getCached: jest.Mock;
        enqueue: jest.Mock;
        invalidate: jest.Mock;
        isResultFor: jest.Mock;
    };
    let tick: () => EpgRefreshContribution | null;
    let epg: RecentlyAddedLiveEpg;

    const answer = (items: EpgItem[]) => {
        cache.set(7, items);
        results.next({ streamId: 7, items } as unknown as EpgQueueResult);
    };

    beforeEach(() => {
        now = T0;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        cache = new Map();
        results = new Subject();
        queue = {
            epgResult$: results,
            getCached: jest.fn((id: number) => cache.get(id) ?? null),
            enqueue: jest.fn(() => Promise.resolve()),
            invalidate: jest.fn((id: number) => cache.delete(id)),
            isResultFor: jest.fn(() => true),
        };
        TestBed.configureTestingModule({
            providers: [
                RecentlyAddedLiveEpg,
                { provide: EpgQueueService, useValue: queue },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({
                            id: 'playlist-1',
                            serverUrl: 'http://xtream.test',
                            username: 'demo',
                            password: 'demo',
                        }),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => 0 },
                },
                {
                    provide: EpgPreferencesService,
                    useValue: { enabled: () => true },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                {
                    provide: EpgRefreshCoordinator,
                    useValue: {
                        register: (participant: typeof tick) => {
                            tick = participant;
                            return () => undefined;
                        },
                    },
                },
            ],
        });
        epg = TestBed.inject(RecentlyAddedLiveEpg);
    });

    afterEach(() => jest.restoreAllMocks());

    it('shows the programme on air with the LIVE row', () => {
        epg.setVisible([channel]);
        expect(epg.view(channel)).toMatchObject({ pending: true });
        answer([programme('Morning Desk', T0 - 30 * MINUTE, T0 + 30 * MINUTE)]);
        expect(epg.view(channel)).toMatchObject({
            nowTitle: 'Morning Desk',
            onAir: true,
            progress: 50,
        });
    });

    it('asks again once every cached programme has ended', () => {
        epg.setVisible([channel]);
        answer([programme('Morning Desk', T0 - 30 * MINUTE, T0 + 30 * MINUTE)]);
        queue.enqueue.mockClear();

        now = T0 + 31 * MINUTE;
        const contribution = tick();

        expect(queue.invalidate).toHaveBeenCalledWith(7);
        expect(contribution?.staleEntries.map((e) => e.streamId)).toEqual([7]);
        expect(epg.view(channel)).toMatchObject({ pending: true });

        answer([programme('Noon Report', now - MINUTE, now + 59 * MINUTE)]);
        expect(epg.view(channel)).toMatchObject({ nowTitle: 'Noon Report' });
    });

    it('keeps an empty guide quiet until its cache entry expires', () => {
        epg.setVisible([channel]);
        answer([]);
        expect(epg.view(channel)).toMatchObject({
            nowTitle: null,
            pending: false,
            onAir: false,
        });

        expect(tick()).toBeNull();
        expect(queue.invalidate).not.toHaveBeenCalled();

        cache.delete(7);
        expect(tick()?.staleEntries.map((e) => e.streamId)).toEqual([7]);
    });

    it('retries a channel whose first request never answered', () => {
        epg.setVisible([channel]);
        expect(tick()?.staleEntries.map((e) => e.streamId)).toEqual([7]);
    });

    it('ignores answers for another account or a channel off screen', () => {
        epg.setVisible([channel]);
        queue.isResultFor.mockReturnValueOnce(false);
        answer([programme('Elsewhere', T0 - MINUTE, T0 + MINUTE)]);
        expect(epg.view(channel)).toMatchObject({ pending: true });

        results.next({
            streamId: 99,
            items: [programme('Other', T0 - MINUTE, T0 + MINUTE)],
        } as unknown as EpgQueueResult);
        expect(epg.view(channel)).toMatchObject({ pending: true });
    });

    it('starts over when another source opens', () => {
        const store = TestBed.inject(XtreamStore) as unknown as {
            currentPlaylist: ReturnType<typeof signal<Record<string, string>>>;
        };
        epg.setVisible([channel]);
        answer([programme('Morning Desk', T0 - MINUTE, T0 + MINUTE)]);
        cache.clear();

        store.currentPlaylist.set({
            id: 'playlist-2',
            serverUrl: 'http://other.test',
            username: 'demo',
            password: 'demo',
        });
        epg.setVisible([channel]);

        expect(epg.view(channel)).toMatchObject({
            nowTitle: null,
            pending: true,
        });
    });

    it('shows nothing for a channel without a stream id', () => {
        const nameless = { name: 'No id' } as unknown as RecentlyAddedItem;
        epg.setVisible([nameless]);
        expect(epg.view(nameless)).toMatchObject({
            pending: false,
            onAir: false,
        });
        expect(tick()).toBeNull();
    });
});
