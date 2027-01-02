import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import {
    STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY,
    createStalkerCatalogFastSync,
} from './stalker-catalog-quick-refresh';

const NOW = Date.parse('2026-01-05T00:00:00.000Z');

const refresh = (
    overrides: Partial<StalkerCatalogTypeState> = {}
): StalkerCatalogTypeState => ({
    type: 'vod',
    status: 'queued',
    run: 2,
    nextPage: 1,
    total: null,
    loaded: 0,
    stored: 100,
    completedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
});

const storage = (value: string | null) => ({ getItem: () => value });

/** A page of titles that all carry one date; later pages use older ones. */
const page = (date = '2026-01-04 10:00:00', count = 14) =>
    Array.from({ length: count }, () => ({ added: date }));

const fastSync = (overrides: Partial<StalkerCatalogTypeState> = {}) =>
    createStalkerCatalogFastSync(refresh(overrides), NOW, storage(null));

describe('createStalkerCatalogFastSync', () => {
    it('ends after two known pages when the copy plus the new titles is the catalog', () => {
        const fast = fastSync();

        expect(fast.pacing).toEqual({});
        // 4 new titles, then a page that mixes new and known ones
        expect(fast.afterPage(page(), 10, { total: 104 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 104 })).toBeUndefined();
        expect(fast.caughtUp).toBe(false);
        expect(fast.afterPage(page(), 14, { total: 104 })).toBe('stop');
        expect(fast.caughtUp).toBe(true);
    });

    it('needs the known pages in a row', () => {
        const fast = fastSync();

        expect(fast.afterPage(page(), 14, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(page(), 13, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 101 })).toBe('stop');
    });

    it('ends early when the portal has removed titles, and keeps them for the full pass', () => {
        // 4 new titles and 5 removed ones since the last pass
        const fast = fastSync({ stored: 5_000 });

        expect(fast.afterPage(page(), 10, { total: 4_999 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 4_999 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 4_999 })).toBe('stop');
        expect(fast.caughtUp).toBe(true);
    });

    it('ends early on a portal that counts titles before its list delivers them', () => {
        const fast = fastSync({ stored: 5_000 });

        fast.afterPage(page('2026-01-04 10:00:00'), 14, { total: 5_004 });
        expect(
            fast.afterPage(page('2026-01-03 10:00:00'), 14, { total: 5_004 })
        ).toBe('stop');
    });

    it.each([
        ['goes back in time', [page('2026-01-03 10:00:00'), page()]],
        ['carries one date on every title', [page(), page()]],
        [
            'carries no dates',
            [
                [{}, {}],
                [{}, {}],
            ],
        ],
    ])(
        'reads a portal with a higher count to its end when its list %s',
        (_name, pages) => {
            const fast = fastSync({ stored: 5_000 });

            fast.afterPage(pages[0], pages[0].length, { total: 5_004 });
            expect(
                fast.afterPage(pages[1], pages[1].length, { total: 5_004 })
            ).toBeUndefined();
            expect(fast.caughtUp).toBe(false);
        }
    );

    it('still ends early over removed titles when the list is not newest first', () => {
        const fast = fastSync({ stored: 5_000 });

        fast.afterPage(page('2026-01-03 10:00:00'), 14, { total: 4_998 });
        expect(fast.afterPage(page(), 14, { total: 4_998 })).toBe('stop');
    });

    it('reads to the end when removed titles in the copy hide a count that has grown', () => {
        // An earlier quick refresh kept 10 removed titles; now one more is counted
        const fast = fastSync({ stored: 5_000, total: 4_990 });

        fast.afterPage(page('2026-01-03 10:00:00'), 14, { total: 4_991 });
        expect(fast.afterPage(page(), 14, { total: 4_991 })).toBeUndefined();
        expect(fast.caughtUp).toBe(false);
    });

    it.each([
        ['too many removed titles', 4_900],
        ['far more titles than the copy holds', 5_100],
        ['an unknown total', null],
    ])('decides for a full pass once on %s', (_name, total) => {
        const fast = fastSync({ stored: 5_000 });

        fast.afterPage(page(), 14, { total });
        expect(fast.afterPage(page(), 14, { total })).toBeUndefined();
        // A count that fits later does not reopen the question
        expect(fast.afterPage(page(), 14, { total: 5_000 })).toBeUndefined();
        expect(fast.afterPage(page(), 14, { total: 5_000 })).toBeUndefined();
        expect(fast.caughtUp).toBe(false);
    });

    it.each([
        ['a first copy', { completedAt: null, stored: 0 }],
        ['a refresh that is continued', { nextPage: 4, loaded: 42 }],
        [
            'a full pass older than a week',
            { completedAt: '2025-12-28T23:00:00.000Z' },
        ],
        ['an unreadable date', { completedAt: 'soon' }],
    ])('reads %s to its end', (_name, overrides) => {
        const fast = fastSync(overrides);

        fast.afterPage(page(), 14, { total: 100 });
        expect(fast.afterPage(page(), 14, { total: 100 })).toBeUndefined();
    });

    it('goes back to the fixed pause and the full pass with the kill switch off', () => {
        const getItem = jest.fn(() => 'off');
        const fast = createStalkerCatalogFastSync(refresh(), NOW, { getItem });

        expect(getItem).toHaveBeenCalledWith(
            STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY
        );
        expect(fast.pacing).toEqual({ minDelayMs: Number.POSITIVE_INFINITY });
        fast.afterPage(page(), 14, { total: 100 });
        expect(fast.afterPage(page(), 14, { total: 100 })).toBeUndefined();
    });
});
