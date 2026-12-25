import {
    STALKER_CATALOG_NEW_CATEGORY_ID,
    stalkerCatalogNewSince,
} from './stalker-catalog.interface';

describe('stalker catalog new titles', () => {
    it('counts the last seven days as new', () => {
        expect(STALKER_CATALOG_NEW_CATEGORY_ID).toBe('@new');
        expect(stalkerCatalogNewSince(Date.UTC(2026, 11, 25, 12))).toBe(
            '2026-12-18T12:00:00.000Z'
        );
    });
});
