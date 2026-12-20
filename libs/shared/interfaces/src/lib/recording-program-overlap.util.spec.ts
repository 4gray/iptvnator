import {
    filterRecordingProgramsOverlap,
    recordingStopPrograms,
    toRecordingProgramSnapshot,
} from './recording-program-overlap.util';

const program = (title: string, start: string, stop: string) => ({
    title,
    start,
    stop,
});

describe('filterRecordingProgramsOverlap', () => {
    const programs = [
        program('Late show', '2026-08-15T22:10:00Z', '2026-08-15T23:00:00Z'),
        program('News', '2026-08-15T21:00:00Z', '2026-08-15T21:45:00Z'),
        program('Weather', '2026-08-15T21:45:00Z', '2026-08-15T22:10:00Z'),
        program('Morning', '2026-08-15T08:00:00Z', '2026-08-15T09:00:00Z'),
    ];

    it('fails closed without a recording start', () => {
        expect(
            filterRecordingProgramsOverlap(
                programs,
                null,
                '2026-08-15T22:00:00Z'
            )
        ).toEqual([]);
    });

    it('fails closed on unparseable or inverted windows', () => {
        expect(
            filterRecordingProgramsOverlap(
                programs,
                'garbage',
                '2026-08-15T22:00:00Z'
            )
        ).toEqual([]);
        expect(
            filterRecordingProgramsOverlap(
                programs,
                '2026-08-15T22:00:00Z',
                '2026-08-15T21:00:00Z'
            )
        ).toEqual([]);
    });

    it('moves the recorded window into the provider clock by the display offset', () => {
        // Recorded 22:00–22:30 wall-clock. With the guide running an hour
        // ahead (+60), that window is 21:00–21:30 in the provider's clock and
        // covers "News" instead of "Weather" / "Late show".
        expect(
            filterRecordingProgramsOverlap(
                programs,
                '2026-08-15T22:00:00Z',
                '2026-08-15T22:30:00Z'
            ).map((program) => program.title)
        ).toEqual(['Weather', 'Late show']);
        const shifted = filterRecordingProgramsOverlap(
            programs,
            '2026-08-15T22:00:00Z',
            '2026-08-15T22:30:00Z',
            60
        );
        expect(shifted.map((program) => program.title)).toEqual(['News']);
        // The snapshots themselves keep the provider's raw times.
        expect(shifted[0].start).toBe('2026-08-15T21:00:00Z');
    });

    it('keeps every overlapping program sorted by start (boundary case)', () => {
        const result = filterRecordingProgramsOverlap(
            programs,
            '2026-08-15T21:30:00Z',
            '2026-08-15T21:58:00Z'
        );
        expect(result.map(({ title }) => title)).toEqual(['News', 'Weather']);
    });

    it('excludes programs that only touch the window edges', () => {
        // Weather starts exactly at window end; News stops exactly at start.
        const result = filterRecordingProgramsOverlap(
            programs,
            '2026-08-15T21:45:00Z',
            '2026-08-15T21:45:00Z'
        );
        expect(result).toEqual([]);
    });

    it('drops programs with unparseable times', () => {
        const result = filterRecordingProgramsOverlap(
            [program('Broken', 'nope', 'also nope'), programs[1]],
            '2026-08-15T21:10:00Z',
            '2026-08-15T21:20:00Z'
        );
        expect(result.map(({ title }) => title)).toEqual(['News']);
    });
});

describe('toRecordingProgramSnapshot', () => {
    it('prefers description over desc and trims it', () => {
        expect(
            toRecordingProgramSnapshot({
                title: 'News',
                description: '  Daily  ',
                desc: 'legacy',
                start: 'a',
                stop: 'b',
            })
        ).toEqual({
            title: 'News',
            description: 'Daily',
            start: 'a',
            stop: 'b',
        });
    });

    it('falls back to the XMLTV desc field', () => {
        expect(
            toRecordingProgramSnapshot({
                title: 'News',
                desc: 'From XMLTV',
                start: 'a',
                stop: 'b',
            })
        ).toEqual({
            title: 'News',
            description: 'From XMLTV',
            start: 'a',
            stop: 'b',
        });
    });

    it('omits description entirely when both sources are empty', () => {
        expect(
            toRecordingProgramSnapshot({
                title: 'News',
                desc: null,
                start: 'a',
                stop: 'b',
            })
        ).toEqual({ title: 'News', start: 'a', stop: 'b' });
    });
});

describe('recordingStopPrograms', () => {
    const programs = [
        {
            ...program('News', '2026-08-15T21:00:00Z', '2026-08-15T21:45:00Z'),
            desc: ' Headlines ',
        },
        program('Morning', '2026-08-15T08:00:00Z', '2026-08-15T09:00:00Z'),
    ];
    const stopped = {
        targetPath: '/rec/news.ts',
        startedAt: '2026-08-15T21:10:00Z',
        endedAt: '2026-08-15T21:30:00Z',
    };
    const current = {
        channelName: 'Channel 1',
        epgChannelId: 'xtream:p1:101',
        sourceItemKey: 'item-1',
    };

    it('returns the overlapping programs as snapshots for the same selection', () => {
        expect(
            recordingStopPrograms(
                {
                    ...stopped,
                    epgChannelId: 'xtream:p1:101',
                    sourceItemKey: 'item-1',
                },
                current,
                programs
            )
        ).toEqual([
            {
                title: 'News',
                description: 'Headlines',
                start: '2026-08-15T21:00:00Z',
                stop: '2026-08-15T21:45:00Z',
            },
        ]);
    });

    it('accepts a recording that carries no channel or item key', () => {
        expect(recordingStopPrograms(stopped, null, programs)).toHaveLength(1);
    });

    it('returns nothing once the host shows another channel', () => {
        expect(
            recordingStopPrograms(
                { ...stopped, epgChannelId: 'xtream:p1:202' },
                current,
                programs
            )
        ).toEqual([]);
    });

    it('returns nothing for another item under the same EPG key', () => {
        expect(
            recordingStopPrograms(
                {
                    ...stopped,
                    epgChannelId: 'xtream:p1:101',
                    sourceItemKey: 'item-2',
                },
                current,
                programs
            )
        ).toEqual([]);
    });

    it('returns nothing for a keyed recording when the host shows nothing', () => {
        expect(
            recordingStopPrograms(
                { ...stopped, epgChannelId: 'xtream:p1:101' },
                null,
                programs
            )
        ).toEqual([]);
        expect(
            recordingStopPrograms(
                { ...stopped, sourceItemKey: 'item-1' },
                undefined,
                programs
            )
        ).toEqual([]);
    });

    it('moves the recorded window by the EPG display offset', () => {
        // Recorded 22:10-22:30 wall clock is 21:10-21:30 in a provider
        // clock running an hour behind.
        expect(
            recordingStopPrograms(
                {
                    ...stopped,
                    startedAt: '2026-08-15T22:10:00Z',
                    endedAt: '2026-08-15T22:30:00Z',
                },
                null,
                programs,
                60
            ).map(({ title }) => title)
        ).toEqual(['News']);
    });
});
