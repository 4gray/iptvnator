import {
    getXtreamRecentlyAddedMaxEpochSeconds,
    toXtreamRecentlyAddedTimestamp,
    xtreamCatalogTimestamp,
} from './xtream-recently-added.utils';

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

    it('builds the query upper-bound with the same future grace window', () => {
        expect(getXtreamRecentlyAddedMaxEpochSeconds(now)).toBe('1779235200');
    });
});
