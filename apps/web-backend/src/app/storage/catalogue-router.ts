import { Router, type Request } from 'express';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { ServerCatalogue } from './server-catalogue';
import { catalogueQuery } from './catalogue-query';
import type { StoredCatalogueFetcher } from './catalogue-fetch';
import type { XtreamCatalogueQuery } from '@iptvnator/shared/interfaces';
import type { ServerCategorySelection } from './category-selection-service';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
export const XTREAM_CATALOGUE_FENCED_CAPABILITY = 'xtream-catalogue-fenced-v1';
export function createCatalogueRouter(
    storage: ServerStorage,
    fetch: StoredCatalogueFetcher,
    selection?: ServerCategorySelection,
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
            const preferences = readSelection(selection, req.params.id, query);
            const page = await catalogue.page(
                req.params.id,
                query,
                req.get('if-match'),
                preferences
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
            // A profile/default edit during an async index build cannot publish stale pages.
            if (
                preferences &&
                selection &&
                selection.snapshot(
                    req.params.id,
                    query.kind,
                    query.scope ?? DEFAULT_PERSONAL_SCOPE
                ).etag !== preferences.etag
            )
                throw selectionConflict();
            if (!res.destroyed) res.json(page);
        } catch (error) {
            if (!res.destroyed) next(error);
        }
    });
    return router;
}

function selectionConflict() {
    return new StorageRequestError(
        412,
        'category_selection_conflict',
        'Category selections changed. Refresh and retry.'
    );
}

function readSelection(
    service: ServerCategorySelection | undefined,
    sourceId: string,
    query: XtreamCatalogueQuery
) {
    // Saved artwork never uses the Default browsing filter. Only an explicit
    // scope should tie an exact-ID lookup to a selection revision.
    if (query.ids && !query.scope) return undefined;
    if (!service) {
        if (query.scope || query.categorySelectionEtag)
            throw new StorageRequestError(
                404,
                'category_selection_unavailable',
                'Authenticated category selection is not available.'
            );
        return undefined;
    }
    if (query.scope && !query.categorySelectionEtag)
        throw new StorageRequestError(
            428,
            'revision_required',
            'A category-selection revision is required.'
        );
    const snapshot = service.snapshot(
        sourceId,
        query.kind,
        query.scope ?? DEFAULT_PERSONAL_SCOPE
    );
    if (
        query.categorySelectionEtag &&
        query.categorySelectionEtag !== snapshot.etag
    )
        throw selectionConflict();
    return snapshot;
}
