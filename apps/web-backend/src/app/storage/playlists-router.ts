import express, { Router, type Response } from 'express';
import { SERVER_REPLACED_ETAG_HEADER as REPLACED_ETAG_HEADER } from '@iptvnator/shared/interfaces';
import { matchesEtag } from './etag-match';
import {
    deleteAllPlaylistsWithState,
    deletePlaylistWithState,
    type ServerStorage,
} from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { legacySourceDocument } from './legacy-source-document';

export function createPlaylistsRouter(
    storage: ServerStorage,
    maxDocumentBytes: number
): Router {
    const router = Router();
    const json = express.json({ limit: maxDocumentBytes });
    const { playlists, revisions } = storage;

    router.get('/playlists', (req, res) => {
        res.set('Cache-Control', 'no-store').json(
            req.query['view'] === 'meta'
                ? playlists.listMetas()
                : playlists.listAll().map(legacySourceDocument)
        );
    });

    router.get('/playlists/:id', (req, res) => {
        const id = requirePlaylistId(req.params.id);
        // A cheap existence check first: a tag must never confirm a
        // representation that does not exist.
        if (!playlists.exists(id)) {
            throw new StorageRequestError(
                404,
                'not_found',
                'Playlist not found.'
            );
        }
        const etag = revisions.etag(id);
        withEtag(res, etag);
        if (matchesEtag(req.get('if-none-match'), etag)) {
            res.status(304).end();
            return;
        }
        const meta = req.query['view'] === 'meta';
        const document = meta ? playlists.getMeta(id) : playlists.get(id);
        if (!document) {
            throw new StorageRequestError(
                404,
                'not_found',
                'Playlist not found.'
            );
        }
        res.json(meta ? document : legacySourceDocument(document));
    });

    router.put('/playlists/:id', json, (req, res) => {
        const id = requirePlaylistId(req.params.id);
        const replaced = revisions.etag(id);
        // An edit built on a version another device has replaced since.
        const ifMatch = req.get('if-match');
        if (ifMatch && !matchesEtag(ifMatch, replaced)) {
            throw new StorageRequestError(
                412,
                'conflict',
                'The playlist changed since it was read.'
            );
        }
        // A create-only upload (a move from browser storage) that another
        // tab or device made first. Checked and written in one handler.
        if (req.get('if-none-match')?.trim() === '*' && playlists.exists(id)) {
            throw new StorageRequestError(
                412,
                'conflict',
                'A playlist with this id exists already.'
            );
        }
        playlists.upsert(
            { ...requireDocument(req.body), _id: id },
            { keepPayload: req.query['keepPayload'] === '1' }
        );
        // With keepPayload a client caches its copy only if the payload it
        // holds is the one this write replaced.
        withEtag(res, revisions.bump(id))
            .set(REPLACED_ETAG_HEADER, replaced)
            .json({ success: true });
    });

    router.delete('/playlists/:id', (req, res) => {
        deletePlaylistWithState(storage, requirePlaylistId(req.params.id));
        res.json({ success: true });
    });

    router.delete('/playlists', (_req, res) => {
        deleteAllPlaylistsWithState(storage);
        res.json({ success: true });
    });

    return router;
}

function withEtag(res: Response, etag: string): Response {
    return res
        .set('ETag', etag)
        .set('Access-Control-Expose-Headers', `ETag, ${REPLACED_ETAG_HEADER}`)
        .set('Cache-Control', res.get('Cache-Control') ?? 'no-cache');
}

/**
 * The row codec trims ids, so an id with surrounding whitespace would be
 * stored under a different key than the one its ETag tracks.
 */
function requirePlaylistId(value: string): string {
    if (!value || value !== value.trim()) {
        throw new StorageRequestError(
            400,
            'invalid_id',
            'A playlist id cannot be empty or start or end with whitespace.'
        );
    }
    return value;
}

function requireDocument(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new StorageRequestError(
            400,
            'invalid_body',
            'Expected a playlist object.'
        );
    }
    return value as Record<string, unknown>;
}
