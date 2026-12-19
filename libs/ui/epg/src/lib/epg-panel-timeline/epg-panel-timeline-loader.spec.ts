import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgGuideChannel, EpgGuideWindow } from '../epg-guide/epg-guide-source';
import { EpgPanelTimelineLoader } from './epg-panel-timeline-loader';

function row(id: string, epgKey: string | null = id): EpgGuideChannel {
    return { id, number: 1, name: id, logoUrl: null, epgKey };
}

function program(title: string): EpgProgram {
    return {
        start: '2026-12-10T18:00:00Z',
        stop: '2026-12-10T19:00:00Z',
        channel: 'x',
        title,
        desc: null,
        category: null,
    };
}

const range = { fromMs: 0, toMs: 1 };

describe('EpgPanelTimelineLoader', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const flush = async () => {
        jest.advanceTimersByTime(200);
        await Promise.resolve();
        await Promise.resolve();
    };

    it('asks only for the visible rows with an EPG key, once per window', async () => {
        const load = jest.fn(async (window: EpgGuideWindow) => {
            return new Map(
                window.channels.map((c) => [c.id, [program(`p-${c.id}`)]])
            );
        });
        const loader = new EpgPanelTimelineLoader();
        const visible = [row('a'), row('b'), row('none', null)];

        loader.ensure(visible, range, load, 'w1');
        await flush();

        expect(load).toHaveBeenCalledTimes(1);
        expect(load.mock.calls[0][0].channels.map((c) => c.id)).toEqual([
            'a',
            'b',
        ]);
        expect(loader.statusFor('a')).toBe('loaded');
        expect(loader.programsFor('b')[0].title).toBe('p-b');
        expect(loader.statusFor('none')).toBe('none');

        // Scrolling back over loaded rows asks nothing.
        loader.ensure([row('b'), row('a')], range, load, 'w1');
        await flush();
        expect(load).toHaveBeenCalledTimes(1);

        // A new row asks for that row alone.
        loader.ensure([row('b'), row('c')], range, load, 'w1');
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
        expect(load.mock.calls[1][0].channels.map((c) => c.id)).toEqual(['c']);
    });

    it('asks again for rows the source could not answer yet', async () => {
        let answered = false;
        const load = jest.fn(
            async (window: EpgGuideWindow) =>
                new Map(
                    window.channels.map((c) => [
                        c.id,
                        answered ? [program('late')] : null,
                    ])
                )
        );
        const loader = new EpgPanelTimelineLoader();

        loader.ensure([row('a')], range, load, 'w1');
        await flush();
        expect(loader.statusFor('a')).toBe('idle');

        answered = true;
        loader.ensure([row('a')], range, load, 'w1');
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
        expect(loader.programsFor('a')[0].title).toBe('late');
    });

    it('drops a cached answer when its row id comes to name another channel', async () => {
        const load = jest.fn(
            async (window: EpgGuideWindow) =>
                new Map(
                    window.channels.map((c) => [
                        c.id,
                        [program(`for ${c.epgKey}`)],
                    ])
                )
        );
        const loader = new EpgPanelTimelineLoader();

        loader.ensure([row('1', 'first')], range, load, 'w1');
        await flush();
        expect(loader.programsFor('1')[0].title).toBe('for first');

        // A filter removed the row before it; the same id now names another.
        loader.ensure([row('1', 'second')], range, load, 'w1');
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
        expect(loader.programsFor('1')[0].title).toBe('for second');
    });

    it('waits for the scroll to settle before asking', async () => {
        const load = jest.fn<
            Promise<Map<string, EpgProgram[]>>,
            [EpgGuideWindow]
        >(async () => new Map());
        const loader = new EpgPanelTimelineLoader();
        loader.ensure([row('a')], range, load, 'w1');
        jest.advanceTimersByTime(100);
        loader.ensure([row('b')], range, load, 'w1');
        await flush();

        expect(load).toHaveBeenCalledTimes(1);
        expect(load.mock.calls[0][0].channels.map((c) => c.id)).toEqual(['b']);
    });

    it('starts over for a new window and aborts the old request', async () => {
        let signal: AbortSignal | undefined;
        const load = jest.fn((window: EpgGuideWindow) => {
            signal = window.signal;
            return new Promise<Map<string, EpgProgram[]>>(() => undefined);
        });
        const loader = new EpgPanelTimelineLoader();
        loader.ensure([row('a')], range, load, 'w1');
        await flush();
        expect(loader.statusFor('a')).toBe('loading');

        loader.ensure([row('a')], range, load, 'w2');
        expect(signal?.aborted).toBe(true);
        expect(loader.statusFor('a')).toBe('idle');
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('marks a failed read as an error and a missing row as empty', async () => {
        const loader = new EpgPanelTimelineLoader();
        loader.ensure(
            [row('a')],
            range,
            async () => {
                throw new Error('offline');
            },
            'w1'
        );
        await flush();
        expect(loader.statusFor('a')).toBe('error');

        loader.ensure([row('b')], range, async () => new Map(), 'w1');
        await flush();
        expect(loader.statusFor('b')).toBe('none');
    });
});
