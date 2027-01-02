import express, { Router, type Request } from 'express';
import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    parseActivityAddress,
    parseActivityOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ServerStorage } from './server-storage';
import { ServerActivityService } from './activity-service';
import { StorageRequestError } from './storage-route-errors';
import { scopeQuery } from './profile-scope-guard';
import { resumePrefetch } from './activity-resume-prefetch';

export function createActivityRouter(
    storage: ServerStorage,
    prefetchAuthorize?: (req: Request) => Promise<boolean>
): Router {
    const router = Router();
    const service = new ServerActivityService(storage);
    router.use('/activity', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (
            req.get('x-iptvnator-instance-id') !== storage.database.instanceId
        ) {
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before syncing activity.'
            );
        }
        next();
    });
    router.get('/activity/sources/:id', (req, res) =>
        res.json(service.context(req.params.id))
    );
    router.get('/activity/sources/:id/items', (req, res) => {
        const cursor = req.query.cursor;
        if (
            cursor !== undefined &&
            (typeof cursor !== 'string' || cursor.length > 65536)
        ) {
            throw new StorageRequestError(
                400,
                'invalid_cursor',
                'Invalid activity cursor.'
            );
        }
        const context = service.context(req.params.id);
        res.json(
            service.states.list(
                storage.database.instanceId,
                context,
                cursor as string | undefined,
                scopeQuery(storage, req)
            )
        );
    });
    router.get('/activity/sources/:id/resume-preview', (req, res) => {
        const { scope: requestedScope, limit, cursor } = req.query;
        if (
            typeof requestedScope !== 'string' ||
            typeof limit !== 'string' ||
            !/^[1-9][0-9]?$/.test(limit) ||
            Number(limit) > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT ||
            (cursor !== undefined &&
                (typeof cursor !== 'string' ||
                    cursor.length > 512 ||
                    !/^[A-Za-z0-9_-]+$/.test(cursor))) ||
            Object.keys(req.query).some(
                (key) => !['scope', 'limit', 'cursor'].includes(key)
            )
        ) {
            throw new StorageRequestError(
                400,
                'invalid_resume_preview',
                'Invalid resume preview request.'
            );
        }
        const scope = scopeQuery(storage, req);
        const sourceEtag = req.get('if-match');
        if (
            !sourceEtag ||
            sourceEtag !== storage.revisions.etag(req.params.id)
        ) {
            throw new StorageRequestError(
                412,
                'catalogue_source_changed',
                'Source changed. Refresh and retry.'
            );
        }
        // Only a verified source may initialize an activity incarnation.
        const context = service.context(req.params.id);
        try {
            res.json(
                service.states.resumePreview(
                    storage.database.instanceId,
                    context,
                    sourceEtag,
                    scope,
                    Number(limit),
                    cursor as string | undefined
                )
            );
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === 'Stale resume cursor'
            )
                throw new StorageRequestError(
                    409,
                    'resume_preview_changed',
                    'Resume preview changed. Refresh and retry.'
                );
            if (
                error instanceof Error &&
                error.message === 'Invalid resume cursor'
            )
                throw new StorageRequestError(
                    400,
                    'invalid_cursor',
                    'Invalid resume cursor.'
                );
            throw error;
        }
    });
    mountResumePrefetch(router, storage, service, prefetchAuthorize);
    router.use('/activity', express.json({ limit: 64 * 1024 }));
    router.post('/activity/read', (req, res) => {
        const address = parse(() => parseActivityAddress(req.body?.address));
        res.json(service.states.read(address));
    });
    router.post('/activity/operations', (req, res) => {
        const address = parse(() => parseActivityAddress(req.body?.address));
        const operation = parse(() =>
            parseActivityOperation(req.body?.operation)
        );
        try {
            res.json(service.states.apply(address, operation));
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === 'Activity operation ID reused'
            ) {
                throw new StorageRequestError(
                    409,
                    'operation_reused',
                    'Activity operation ID was already used.'
                );
            }
            throw error;
        }
    });
    return router;
}

function mountResumePrefetch(
    router: Router,
    storage: ServerStorage,
    service: ServerActivityService,
    prefetchAuthorize?: (req: Request) => Promise<boolean>
) {
    if (prefetchAuthorize) {
        router.get(
            '/activity/sources/:id/resume-prefetch',
            async (req, res) => {
                if (!(await prefetchAuthorize(req)))
                    throw new StorageRequestError(
                        403,
                        'prefetch_forbidden',
                        'Profile prefetch requires paired access.'
                    );
                res.json(resumePrefetch(storage, service, req));
            }
        );
    }
}

function parse<T>(read: () => T): T {
    try {
        return read();
    } catch {
        throw new StorageRequestError(
            400,
            'invalid_activity',
            'Invalid activity request.'
        );
    }
}
