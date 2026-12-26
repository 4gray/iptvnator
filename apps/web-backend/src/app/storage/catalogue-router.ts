import { Router, type Request } from 'express';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { ServerCatalogue } from './server-catalogue';
import { catalogueQuery } from './catalogue-query';
import type { StoredCatalogueFetcher } from './catalogue-fetch';
export const XTREAM_CATALOGUE_FENCED_CAPABILITY = 'xtream-catalogue-fenced-v1';
export function createCatalogueRouter(
    storage: ServerStorage,
    fetch: StoredCatalogueFetcher,
    authorize?: (req: Request) => Promise<boolean>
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
            if (res.destroyed) return;
            if (authorize && !(await authorize(req)))
                throw new StorageRequestError(
                    403,
                    'unauthorized',
                    'Device authorization ended.'
                );
            if (res.destroyed) return;
            // The final asynchronous authorization check can itself race with a source edit.
            if (
                req.get('x-iptvnator-instance-id') !==
                storage.database.instanceId
            )
                throw new StorageRequestError(
                    409,
                    'instance_changed',
                    'Verify server identity before querying catalogue.'
                );
            if (
                !storage.playlists.exists(req.params.id) ||
                page.sourceEtag !== storage.revisions.etag(req.params.id)
            )
                throw new StorageRequestError(
                    412,
                    'catalogue_source_changed',
                    'Verify the current stored source before querying catalogue.'
                );
            if (!res.destroyed) res.json(page);
        } catch (error) {
            if (!res.destroyed) next(error);
        }
    });
    return router;
}
