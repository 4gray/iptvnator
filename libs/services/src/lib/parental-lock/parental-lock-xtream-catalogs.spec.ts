import { signal } from '@angular/core';
import {
    ParentalLockXtreamCatalog,
    ParentalLockXtreamCatalogs,
} from './parental-lock-xtream-catalogs';

function catalog(playlistId: string | null): ParentalLockXtreamCatalog {
    const id = signal(playlistId);
    return {
        playlistId: id,
        selectedItem: () => null,
        getCategoriesBySelectedType: () => [],
        setSelectedItem: jest.fn(),
        withholdCatalog: jest.fn(),
        clearSearchResults: jest.fn(),
    };
}

describe('ParentalLockXtreamCatalogs', () => {
    it('lists only the registered catalogs that hold a portal', () => {
        const catalogs = new ParentalLockXtreamCatalogs();
        const portal = catalog('xtream-1');
        catalogs.register(portal);
        catalogs.register(catalog(null));

        expect(catalogs.withPlaylist()).toEqual([portal]);
    });

    it('forgets a catalog once it unregisters', () => {
        const catalogs = new ParentalLockXtreamCatalogs();
        const unregister = catalogs.register(catalog('xtream-1'));

        unregister();

        expect(catalogs.withPlaylist()).toEqual([]);
    });
});
