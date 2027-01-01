import { Injectable } from '@angular/core';

/**
 * What the app-wide relock reads and resets on an Xtream catalog held in
 * memory. `XtreamStore` satisfies it; the enforcement service depends on
 * this shape instead of the store, so the store stays off the initial bundle.
 */
export interface ParentalLockXtreamCatalog {
    playlistId(): string | null;
    selectedItem(): unknown;
    getCategoriesBySelectedType(): readonly unknown[];
    setSelectedItem(item: null): void;
    withholdCatalog(): void;
    clearSearchResults(): void;
}

/**
 * The Xtream catalogs alive in memory. Each `XtreamStore` registers itself
 * when it is created and leaves when it is destroyed, so a relock reaches the
 * catalog wherever it was opened (a portal route, a global collection, a
 * backup restore) without the startup path importing the store.
 */
@Injectable({ providedIn: 'root' })
export class ParentalLockXtreamCatalogs {
    private readonly catalogs = new Set<ParentalLockXtreamCatalog>();

    /** Registers a catalog. Returns the unregister function. */
    register(catalog: ParentalLockXtreamCatalog): () => void {
        this.catalogs.add(catalog);
        return () => this.catalogs.delete(catalog);
    }

    /** The registered catalogs that hold a portal. */
    withPlaylist(): ParentalLockXtreamCatalog[] {
        return [...this.catalogs].filter((catalog) => !!catalog.playlistId());
    }
}
