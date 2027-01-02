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

describe('createStalkerCatalogFastSync', () => {
    it('ends after two known pages when the copy plus the new titles is the catalog', () => {
        const fast = createStalkerCatalogFastSync(
            refresh(),
            NOW,
            storage(null)
        );

        expect(fast.pacing).toEqual({});
        // 4 new titles, then a page that mixes new and known ones
        expect(fast.afterPage(14, 10, { total: 104 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 104 })).toBeUndefined();
        expect(fast.caughtUp).toBe(false);
        expect(fast.afterPage(14, 14, { total: 104 })).toBe('stop');
        expect(fast.caughtUp).toBe(true);
    });

    it('ends early on a portal that counts titles its list never delivers', () => {
        // The last pass stored 4,996 of the 5,000 titles the portal counts
        const state = refresh({ stored: 4_996, total: 5_000 });
        const fast = createStalkerCatalogFastSync(state, NOW, storage(null));

        expect(fast.afterPage(14, 11, { total: 5_003 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 5_003 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 5_003 })).toBe('stop');
        expect(fast.caughtUp).toBe(true);
    });

    it('ends early when the portal has removed titles, and keeps them for the full pass', () => {
        // 4 new titles and 5 removed ones since the last pass
        const state = refresh({ stored: 4_996, total: 5_000 });
        const fast = createStalkerCatalogFastSync(state, NOW, storage(null));

        expect(fast.afterPage(14, 10, { total: 4_999 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 4_999 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 4_999 })).toBe('stop');
        expect(fast.caughtUp).toBe(true);
    });

    it('ends early over a copy that still holds removed titles', () => {
        const state = refresh({ stored: 5_004, total: 4_999 });
        const fast = createStalkerCatalogFastSync(state, NOW, storage(null));

        fast.afterPage(14, 12, { total: 5_001 });
        fast.afterPage(14, 14, { total: 5_001 });
        expect(fast.afterPage(14, 14, { total: 5_001 })).toBe('stop');
    });

    it.each([
        ['a new title further down', { stored: 4_996, total: 5_000 }, 5_001],
        ['a copy far short of its count', { stored: 90, total: 120 }, 120],
        ['too many removed titles', { stored: 5_000, total: 5_000 }, 4_900],
    ])('reads %s to its end', (_name, overrides, total) => {
        const fast = createStalkerCatalogFastSync(
            refresh(overrides),
            NOW,
            storage(null)
        );

        fast.afterPage(14, 14, { total });
        expect(fast.afterPage(14, 14, { total })).toBeUndefined();
        expect(fast.caughtUp).toBe(false);
    });

    it('needs the known pages in a row', () => {
        const fast = createStalkerCatalogFastSync(
            refresh(),
            NOW,
            storage(null)
        );

        expect(fast.afterPage(14, 14, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(14, 13, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 101 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 101 })).toBe('stop');
    });

    it.each([
        ['a new title further down', 101],
        ['an unknown total', null],
    ])('decides for a full pass once on %s', (_name, total) => {
        const fast = createStalkerCatalogFastSync(
            refresh(),
            NOW,
            storage(null)
        );

        fast.afterPage(14, 14, { total });
        expect(fast.afterPage(14, 14, { total })).toBeUndefined();
        // A count that fits later does not reopen the question
        expect(fast.afterPage(14, 14, { total: 100 })).toBeUndefined();
        expect(fast.afterPage(14, 14, { total: 100 })).toBeUndefined();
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
        const fast = createStalkerCatalogFastSync(
            refresh(overrides),
            NOW,
            storage(null)
        );

        fast.afterPage(14, 14, { total: 100 });
        expect(fast.afterPage(14, 14, { total: 100 })).toBeUndefined();
    });

    it('goes back to the fixed pause and the full pass with the kill switch off', () => {
        const getItem = jest.fn(() => 'off');
        const fast = createStalkerCatalogFastSync(refresh(), NOW, { getItem });

        expect(getItem).toHaveBeenCalledWith(
            STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY
        );
        expect(fast.pacing).toEqual({ minDelayMs: Number.POSITIVE_INFINITY });
        fast.afterPage(14, 14, { total: 100 });
        expect(fast.afterPage(14, 14, { total: 100 })).toBeUndefined();
    });
});
