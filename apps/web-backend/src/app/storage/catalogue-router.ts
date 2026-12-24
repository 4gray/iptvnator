import { Router } from 'express';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { ServerCatalogue } from './server-catalogue';
import { catalogueQuery } from './catalogue-query';
import type { StoredCatalogueFetcher } from './catalogue-fetch';
export function createCatalogueRouter(
    storage: ServerStorage,
    fetch: StoredCatalogueFetcher
) {
    const router = Router(),
        catalogue = new ServerCatalogue(storage, fetch);
    router.get('/playlists/:id/catalog', async (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        try {
            if (
                req.get('x-iptvnator-instance-id') !==
                storage.database.instanceId
            )
                throw new StorageRequestError(
                    409,
                    'instance_changed',
                    'Verify server identity before querying catalogue.'
                );
            const query = catalogueQuery(req.query);
            const page = await catalogue.page(
                req.params.id,
                query,
                req.get('if-match')
            );
            if (!res.destroyed) res.json(page);
        } catch (error) {
            if (!res.destroyed) next(error);
        }
    });
    return router;
}
