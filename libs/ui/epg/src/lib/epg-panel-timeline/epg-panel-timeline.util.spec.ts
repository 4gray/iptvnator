import { EpgGuideChannel } from '../epg-guide/epg-guide-source';
import {
    PANEL_TIMELINE_SPAN_MS,
    buildPanelTimelineAxis,
    buildPanelTimelineTicks,
    filterPanelTimelineChannels,
    panelTimelineHourWidth,
    panelTimelineRequestRange,
} from './epg-panel-timeline.util';

const MIN = 60_000;

function channel(id: string, name: string): EpgGuideChannel {
    return { id, number: 1, name, logoUrl: null, epgKey: id };
}

describe('panel timeline layout', () => {
    const base = Date.UTC(2026, 11, 10, 18, 0);

    it('spans half an hour back and 2.5 hours ahead, snapped to 5 minutes', () => {
        const axis = buildPanelTimelineAxis(base + 7 * MIN + 30_000);
        expect(axis.startMs).toBe(base + 5 * MIN - 30 * MIN);
        expect(axis.endMs - axis.startMs).toBe(PANEL_TIMELINE_SPAN_MS);
    });

    it('keeps the same axis for clock ticks inside one 5-minute step', () => {
        expect(buildPanelTimelineAxis(base + MIN)).toEqual(
            buildPanelTimelineAxis(base + 4 * MIN)
        );
        expect(buildPanelTimelineAxis(base + 5 * MIN).startMs).toBe(
            buildPanelTimelineAxis(base).startMs + 5 * MIN
        );
    });

    it('requests provider-clock instants with the display offset removed', () => {
        const axis = buildPanelTimelineAxis(base);
        expect(panelTimelineRequestRange(axis, 60)).toEqual({
            fromMs: axis.startMs - 60 * MIN,
            toMs: axis.endMs - 60 * MIN,
        });
    });

    it('labels every half hour on the lane', () => {
        const axis = buildPanelTimelineAxis(base + 10 * MIN);
        const ticks = buildPanelTimelineTicks(axis, 200);
        expect(ticks.map((tick) => tick.ms - base)).toEqual([
            0,
            30 * MIN,
            60 * MIN,
            90 * MIN,
            120 * MIN,
            150 * MIN,
        ]);
        expect(ticks[0].leftPx).toBeCloseTo((20 / 60) * 200);
    });

    it('fits the three hours into the lane, with a floor for tiny panels', () => {
        expect(panelTimelineHourWidth(600)).toBe(200);
        expect(panelTimelineHourWidth(0)).toBe(60);
    });

    it('filters channels by name like the guide, ignoring case', () => {
        const rows = [channel('1', 'Tele Nord'), channel('2', 'Sport One')];
        expect(filterPanelTimelineChannels(rows, '  TELE ')).toEqual([rows[0]]);
        expect(filterPanelTimelineChannels(rows, '')).toBe(rows);
    });
});
