import express, { Router, type Request, type Response } from 'express';
import type {
    CategorySelectionSection,
    CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import { parsePersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { ServerCategorySelection } from './category-selection-service';

const invalid = () =>
    new StorageRequestError(
        400,
        'invalid_category_selection',
        'Invalid category selection request.'
    );

function selectionQuery(req: Request) {
    const { section, scope } = req.query;
    if (
        Object.keys(req.query).some(
            (key) => key !== 'scope' && key !== 'section'
        ) ||
        typeof section !== 'string' ||
        !['live', 'radio', 'movie', 'series'].includes(section)
    )
        throw invalid();
    try {
        return {
            section: section as CategorySelectionSection,
            scope: parsePersonalScope(scope),
        };
    } catch {
        throw invalid();
    }
}

function send(res: Response, snapshot: CategorySelectionSnapshot) {
    res.set({
        ETag: snapshot.etag,
        'Cache-Control': 'no-store',
        'Access-Control-Expose-Headers': 'ETag',
    }).json(snapshot);
}

export function createCategorySelectionRouter(
    storage: ServerStorage,
    service: ServerCategorySelection
) {
    const router = Router();
    const path = '/playlists/:id/category-selection';
    router.use(path, (req, _res, next) => {
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before editing categories.'
            );
        next();
    });
    router.get(path, (req, res) => {
        const { section, scope } = selectionQuery(req);
        send(res, service.snapshot(req.params.id, section, scope));
    });
    router.patch(path, express.json({ limit: '1mb' }), (req, res) => {
        const { section, scope } = selectionQuery(req);
        send(
            res,
            service.patch(
                req.params.id,
                section,
                scope,
                req.body,
                req.get('if-match')
            )
        );
    });
    return router;
}
