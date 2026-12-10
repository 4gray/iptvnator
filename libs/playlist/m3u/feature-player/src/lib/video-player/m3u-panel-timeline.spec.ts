import { signal } from '@angular/core';
import type { Store } from '@ngrx/store';
import { ChannelActions } from '@iptvnator/m3u-state';
import type { Channel } from '@iptvnator/shared/interfaces';
import type { M3uEpgGuideSourceService } from '../epg-guide/m3u-epg-guide-source.service';
import { createM3uPanelTimeline } from './m3u-panel-timeline';

function channel(
    id: string,
    name: string,
    extra: Partial<Channel> = {}
): Channel {
    return {
        id,
        name,
        url: `http://localhost/${id}.m3u8`,
        tvg: { id: `${id}.tv`, name: '', logo: '', url: '', rec: '' },
        group: { title: 'News' },
        ...extra,
    } as Channel;
}

function setup(channels: Channel[], active: Channel | null) {
    const loadPrograms = jest.fn(async () => new Map());
    const createCatchUp = jest.fn(() => ({
        canWatch: () => false,
        watch: () => undefined,
    }));
    const store = { dispatch: jest.fn() };
    const timeline = createM3uPanelTimeline({
        channels: signal(channels),
        activeChannel: signal(active),
        stripCountryPrefix: signal(true),
        guideSource: {
            loadPrograms,
            createCatchUp,
        } as unknown as M3uEpgGuideSourceService,
        store: store as unknown as Store,
    });
    return { timeline, loadPrograms, createCatchUp, store };
}

describe('createM3uPanelTimeline', () => {
    const first = channel('one', 'UK: One', {
        tvg: {
            id: '',
            name: 'One',
            logo: ' http://localhost/one.png ',
            url: '',
            rec: '',
        },
    });
    const twin = channel('dup', 'Twin A');
    const twinB = channel('dup', 'Twin B', { url: 'http://localhost/b.m3u8' });

    it('numbers rows by position and keeps duplicate playlist ids apart', () => {
        const { timeline } = setup([first, twin, twinB], twinB);
        const rows = timeline.rows();

        expect(rows.map((row) => row.id)).toEqual(['0:one', '1:dup', '2:dup']);
        expect(rows.map((row) => row.number)).toEqual([1, 2, 3]);
        expect(rows[0].name).toBe('One');
        expect(rows[0].logoUrl).toBe('http://localhost/one.png');
        expect(rows[0].epgKey).toBe('One');
        expect(rows[1].logoUrl).toBeNull();
        expect(timeline.activeRowId()).toBe('2:dup');
    });

    it('marks no row without a playing channel', () => {
        const { timeline } = setup([first], null);
        expect(timeline.activeRowId()).toBeNull();
    });

    it('reads programmes through the guide source and tunes through the store', async () => {
        const { timeline, loadPrograms, createCatchUp, store } = setup(
            [first, twin],
            first
        );
        const window = { channels: timeline.rows(), fromMs: 0, toMs: 1 };
        await timeline.loadPrograms(window);
        expect(loadPrograms).toHaveBeenCalledWith(window);

        const resolve = (
            createCatchUp.mock.calls[0] as unknown as [
                (row: { id: string }) => Channel | undefined,
            ]
        )[0];
        expect(resolve({ id: '1:dup' })).toBe(twin);

        timeline.activate(timeline.rows()[1]);
        expect(store.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: twin,
                startPlayback: true,
            })
        );
        timeline.activate({ ...timeline.rows()[1], id: 'missing' });
        expect(store.dispatch).toHaveBeenCalledTimes(1);
    });
});
