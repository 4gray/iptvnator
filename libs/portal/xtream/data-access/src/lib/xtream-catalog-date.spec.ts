import { xtreamCatalogTimestamp } from './xtream-catalog-date';

describe('xtreamCatalogTimestamp', () => {
    const expected = Date.parse('2025-10-02T00:00:00Z');

    it.each([
        expected,
        String(expected),
        expected / 1000,
        String(expected / 1000),
        '2025-10-02',
        '2025-10-02T00:00:00Z',
    ])('normalizes the provider date %p', (added) => {
        expect(xtreamCatalogTimestamp({ added }, false)).toBe(expected);
    });

    it('reads a series date from added first, then last_modified', () => {
        expect(
            xtreamCatalogTimestamp(
                { added: '', last_modified: '2025-10-02' },
                true
            )
        ).toBe(expected);
        expect(
            xtreamCatalogTimestamp(
                { added: '2025-10-02', last_modified: '2025-10-03' },
                true
            )
        ).toBe(expected);
    });

    it.each([
        { added: 'N/A' },
        { added: -1 },
        { added: Infinity },
        { added: '2099-01-01' },
        { year: '2026', releaseDate: '2025-10-02' },
    ])('ignores release years and invalid or future dates: %p', (raw) => {
        expect(xtreamCatalogTimestamp(raw, false)).toBe(0);
    });
});
