import { TestBed } from '@angular/core/testing';
import { WorkspacePortalStoresService } from './workspace-portal-stores.service';

/**
 * Loads the store mocks a spec provides, as opening a portal route would.
 * Pass only the stores the spec provides: an unprovided one resolves to the
 * real root store.
 */
export async function loadProvidedPortalStores(stores: {
    xtream?: boolean;
    stalker?: boolean;
}): Promise<void> {
    const portalStores = TestBed.inject(WorkspacePortalStoresService);
    await Promise.all([
        stores.xtream ? portalStores.loadXtream() : undefined,
        stores.stalker ? portalStores.loadStalker() : undefined,
    ]);
}
