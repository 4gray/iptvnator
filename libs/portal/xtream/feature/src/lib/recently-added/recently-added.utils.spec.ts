import {
    isFreshlyAdded,
    recentlyAddedDayLabel,
    selectRecentlyAdded,
    seriesChangeKind,
} from './recently-added.utils';

const seconds = (iso: string) => String(Math.floor(Date.parse(iso) / 1000));

describe('recently-added utils', () => {
    // Local noon keeps calendar-day maths away from the test runner's zone.
    const now = new Date(2026, 4, 19, 12, 0, 0).getTime();
    const daysAgo = (days: number) =>
        new Date(2026, 4, 19 - days, 9, 0, 0).getTime();

    it.each([
        [0, 'Today'],
        [1, 'Yesterday'],
        [3, '3 days ago'],
    ])('labels an item %p days old as %p', (days, label) => {
        expect(recentlyAddedDayLabel(daysAgo(days), now, 'en')).toBe(label);
    });

    it('switches to the date after a week', () => {
        expect(recentlyAddedDayLabel(daysAgo(10), now, 'en')).toBe('May 9');
    });

    it('keeps the label lower-case after other words', () => {
        expect(recentlyAddedDayLabel(daysAgo(1), now, 'en', false)).toBe(
            'yesterday'
        );
    });

    it('treats the relative-label week as fresh', () => {
        expect(isFreshlyAdded(daysAgo(3), now)).toBe(true);
        expect(isFreshlyAdded(daysAgo(10), now)).toBe(false);
        expect(isFreshlyAdded(0, now)).toBe(false);
    });

    it('has no label without a date', () => {
        expect(recentlyAddedDayLabel(0, now, 'en')).toBe('');
    });

    it('orders series by their last change', () => {
        const older = {
            category_id: 1,
            xtream_id: 1,
            added: seconds('2026-05-18T00:00:00Z'),
        };
        const updated = {
            category_id: 1,
            xtream_id: 2,
            added: seconds('2026-01-01T00:00:00Z'),
            last_modified: seconds('2026-05-19T00:00:00Z'),
        };
        const nowMs = Date.parse('2026-05-19T12:00:00Z');

        expect(
            selectRecentlyAdded([older, updated], true, nowMs).items
        ).toEqual([updated, older]);
        expect(
            selectRecentlyAdded([older, updated], false, nowMs).items
        ).toEqual([older, updated]);
    });

    it('reads a series updated weeks after it was added as new episodes', () => {
        const nowMs = Date.parse('2026-05-19T12:00:00Z');
        expect(
            seriesChangeKind(
                {
                    category_id: 1,
                    added: seconds('2026-04-01T00:00:00Z'),
                    last_modified: seconds('2026-05-18T00:00:00Z'),
                },
                nowMs
            )
        ).toBe('new-episodes');
        expect(
            seriesChangeKind(
                { category_id: 1, added: seconds('2026-05-18T00:00:00Z') },
                nowMs
            )
        ).toBe('new-series');
    });
});
