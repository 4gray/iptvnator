import {
    getXtreamRecentlyAddedMaxEpochSeconds,
    toXtreamRecentlyAddedTimestamp,
} from './xtream-recently-added.utils';
import { xtreamCatalogTimestamp } from './xtream-catalog-timestamp';

describe('Xtream recently-added timestamp helpers', () => {
    const now = Date.parse('2026-05-19T00:00:00.000Z');

    it('treats far-future provider timestamps as invalid for recent ranking', () => {
        expect(toXtreamRecentlyAddedTimestamp('1893456000', now)).toBe(0);
    });

    it('normalizes valid epoch seconds to milliseconds', () => {
        expect(toXtreamRecentlyAddedTimestamp('1779062400', now)).toBe(
            Date.parse('2026-05-18T00:00:00.000Z')
        );
    });

    it('treats the epoch unit threshold itself as milliseconds', () => {
        expect(toXtreamRecentlyAddedTimestamp('10000000000', now)).toBe(
            10_000_000_000
        );
    });

    it.each([
        ['2026-05-17', '2026-05-17T00:00:00Z'],
        ['2026-05-17 10:30:00', '2026-05-17T10:30:00'],
        ['2026-05-17T10:30:00Z', '2026-05-17T10:30:00Z'],
    ])('reads the calendar date %p some panels send', (value, iso) => {
        expect(toXtreamRecentlyAddedTimestamp(value, now)).toBe(
            Date.parse(iso)
        );
    });

    it('rejects a calendar date in the future like an epoch', () => {
        expect(toXtreamRecentlyAddedTimestamp('2099-01-01', now)).toBe(0);
    });

    const expected = Date.parse('2025-10-02T00:00:00Z');

    it.each([
        expected,
        String(expected),
        expected / 1000,
        String(expected / 1000),
        '2025-10-02',
        '2025-10-02T00:00:00Z',
    ])('normalizes the provider date %p', (added) => {
        expect(xtreamCatalogTimestamp({ added }, false, now)).toBe(expected);
    });

    it.each(['N/A', -1, Infinity, '2099-01-01'])(
        'ignores invalid or future catalog dates: %p',
        (added) => {
            expect(xtreamCatalogTimestamp({ added }, false, now)).toBe(0);
        }
    );

    it('ignores release metadata for catalog dates', () => {
        const title: Record<string, unknown> = {
            year: '2025',
            releaseDate: '2025-10-02',
        };
        expect(xtreamCatalogTimestamp(title, false, now)).toBe(0);
    });

    it('uses an addition date ahead of a later update', () => {
        expect(
            xtreamCatalogTimestamp(
                { added: '2026-05-17', last_modified: '1779062400' },
                true,
                now
            )
        ).toBe(Date.parse('2026-05-17T00:00:00.000Z'));
    });

    it('falls back to the update date only for a series without a valid addition date', () => {
        const item = { added: '1893456000', last_modified: '1779062400' };

        expect(xtreamCatalogTimestamp(item, true, now)).toBe(1779062400000);
        expect(xtreamCatalogTimestamp(item, false, now)).toBe(0);
    });

    it('returns zero for a series with neither an addition nor an update date', () => {
        expect(xtreamCatalogTimestamp({}, true, now)).toBe(0);
    });

    it('validates against the current time by default', () => {
        expect(xtreamCatalogTimestamp({ added: '1000000000' }, false)).toBe(
            1_000_000_000_000
        );
        expect(
            xtreamCatalogTimestamp(
                { added: String(Math.floor(Date.now() / 1000) + 172800) },
                false
            )
        ).toBe(0);
    });

    it('builds the query upper-bound with the same future grace window', () => {
        expect(getXtreamRecentlyAddedMaxEpochSeconds(now)).toBe('1779235200');
    });
});
