import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import type {
    EpgQueueResult,
    EpgQueueService,
} from '@iptvnator/portal/xtream/data-access';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import {
    XTREAM_PANEL_TIMELINE_WAIT_MS,
    createXtreamPanelTimeline,
} from './xtream-panel-timeline';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

const playlist = {
    id: 'pl-1',
    serverUrl: 'http://xtream.example.test',
    username: 'user',
    password: 'pass',
};

function item(id: number, title: string): XtreamLiveChannelItem {
    return { xtream_id: id, title, category_id: 1 };
}

function epg(title: string): EpgItem {
    return {
        id: '1',
        epg_id: '1',
        title,
        lang: 'en',
        start: '2026-12-10 18:00:00',
        end: '2026-12-10 19:00:00',
        stop: '2026-12-10 19:00:00',
        description: '',
        channel_id: 'ch',
        start_timestamp: '1797012000',
        stop_timestamp: '1797015600',
    } as EpgItem;
}

function fakeQueue() {
    const cache = new Map<number, EpgItem[]>();
    const epgResult$ = new Subject<EpgQueueResult>();
    const queue = {
        epgResult$,
        getCached: jest.fn((id: number) => cache.get(id) ?? null),
        isResultFor: jest.fn(() => true),
        enqueue: jest.fn(async () => undefined),
    };
    return { queue, cache, epgResult$ };
}

function setup(
    items: XtreamLiveChannelItem[],
    joinRefresh?: (participant: () => unknown) => () => void
) {
    const fake = fakeQueue();
    const tune = jest.fn();
    const timeline = createXtreamPanelTimeline({
        items: signal(items),
        sortMode: signal('name-asc'),
        activeItem: signal(items[1] ?? null),
        stripCountryPrefix: signal(false),
        playlist: signal(playlist),
        offsetMinutes: () => 0,
        supportsCatchUp: false,
        queue: () => fake.queue as unknown as EpgQueueService,
        joinRefresh: joinRefresh as never,
        tune,
        playArchive: jest.fn(),
    });
    return { ...fake, timeline, tune };
}

describe('createXtreamPanelTimeline', () => {
    it('lists the category in the panel order and marks the playing copy', () => {
        const { timeline } = setup([item(2, 'Zeta'), item(1, 'Alpha')]);
        expect(timeline.rows().map((row) => row.name)).toEqual([
            'Alpha',
            'Zeta',
        ]);
        expect(timeline.activeRowId()).toBe('1');
    });

    it('answers from the short-EPG cache without asking the provider', async () => {
        const { timeline, cache, queue } = setup([item(1, 'Alpha')]);
        cache.set(1, [epg('Morning News')]);

        const result = await timeline.loadPrograms({
            channels: timeline.rows(),
            fromMs: 0,
            toMs: 1,
        });

        expect(result.get('1')?.[0].title).toBe('Morning News');
        expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('queues only the missing rows and waits for their results', async () => {
        const { timeline, cache, queue, epgResult$ } = setup([
            item(1, 'Alpha'),
            item(2, 'Beta'),
        ]);
        cache.set(1, [epg('Cached')]);

        const pending = timeline.loadPrograms({
            channels: timeline.rows(),
            fromMs: 0,
            toMs: 1,
        });
        expect(queue.enqueue).toHaveBeenCalledTimes(1);
        const [entries, visible] = queue.enqueue.mock.calls[0] as unknown as [
            { streamId: number }[],
            Set<number>,
        ];
        expect(entries.map((entry) => entry.streamId)).toEqual([2]);
        expect([...visible].sort()).toEqual([1, 2]);

        cache.set(2, [epg('Fresh')]);
        epgResult$.next({ streamId: 2, items: [], ownerKey: null });
        const result = await pending;

        expect(result.get('1')?.[0].title).toBe('Cached');
        expect(result.get('2')?.[0].title).toBe('Fresh');
    });

    it('keeps earlier waiting rows queued when a scroll asks for more', async () => {
        const { timeline, cache, queue, epgResult$ } = setup([
            item(1, 'Alpha'),
            item(2, 'Beta'),
            item(3, 'Gamma'),
        ]);
        const [alpha, beta, gamma] = timeline.rows();

        const first = timeline.loadPrograms({
            channels: [alpha, beta],
            fromMs: 0,
            toMs: 1,
        });
        const second = timeline.loadPrograms({
            channels: [gamma],
            fromMs: 0,
            toMs: 1,
        });
        const [entries] = queue.enqueue.mock.calls[1] as unknown as [
            { streamId: number }[],
        ];
        expect(entries.map((entry) => entry.streamId).sort()).toEqual([
            1, 2, 3,
        ]);

        for (const id of [1, 2, 3]) {
            cache.set(id, [epg(`Show ${id}`)]);
            epgResult$.next({ streamId: id, items: [], ownerKey: null });
        }
        expect((await first).get('2')?.[0].title).toBe('Show 2');
        expect((await second).get('3')?.[0].title).toBe('Show 3');

        await timeline.loadPrograms({ channels: [gamma], fromMs: 2, toMs: 3 });
        cache.delete(3);
        const third = timeline.loadPrograms({
            channels: [gamma],
            fromMs: 2,
            toMs: 3,
        });
        const [later] = queue.enqueue.mock.calls[2] as unknown as [
            { streamId: number }[],
        ];
        expect(later.map((entry) => entry.streamId)).toEqual([3]);
        epgResult$.next({ streamId: 3, items: [], ownerKey: null });
        await third;
    });

    it('leaves rows without an answer open for a later pass', async () => {
        jest.useFakeTimers();
        try {
            const { timeline, epgResult$ } = setup([
                item(1, 'Alpha'),
                item(2, 'Beta'),
            ]);
            const pending = timeline.loadPrograms({
                channels: timeline.rows(),
                fromMs: 0,
                toMs: 1,
            });
            // Stream 1 answered with nothing; stream 2 never answered.
            epgResult$.next({ streamId: 1, items: [], ownerKey: null });
            jest.advanceTimersByTime(XTREAM_PANEL_TIMELINE_WAIT_MS);
            const result = await pending;

            expect(result.has('1')).toBe(false);
            expect(result.get('2')).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });

    it('joins the shared refresh tick only while rows are outstanding', async () => {
        const leave = jest.fn();
        let participant: (() => unknown) | null = null;
        const joinRefresh = jest.fn((next: () => unknown) => {
            participant = next;
            return leave;
        });
        const { timeline, cache, epgResult$ } = setup(
            [item(1, 'Alpha'), item(2, 'Beta')],
            joinRefresh
        );

        const pending = timeline.loadPrograms({
            channels: timeline.rows(),
            fromMs: 0,
            toMs: 1,
        });
        expect(joinRefresh).toHaveBeenCalledTimes(1);
        const contribution = (
            participant as unknown as () => {
                visibleStreamIds: number[];
                staleEntries: { streamId: number }[];
            }
        )();
        expect(contribution.visibleStreamIds.sort()).toEqual([1, 2]);
        expect(contribution.staleEntries.map((e) => e.streamId).sort()).toEqual(
            [1, 2]
        );

        for (const id of [1, 2]) {
            cache.set(id, [epg(`Show ${id}`)]);
            epgResult$.next({ streamId: id, items: [], ownerKey: null });
        }
        await pending;
        expect(leave).toHaveBeenCalledTimes(1);
    });

    it('tunes through the host with the panel order as the queue', () => {
        const { timeline, tune } = setup([item(2, 'Zeta'), item(1, 'Alpha')]);
        timeline.activate(timeline.rows()[1]);
        expect(tune).toHaveBeenCalledWith(
            expect.objectContaining({ xtream_id: 2 }),
            [
                expect.objectContaining({ xtream_id: 1 }),
                expect.objectContaining({ xtream_id: 2 }),
            ]
        );
    });
});
