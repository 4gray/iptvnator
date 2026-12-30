import { Router, type Request } from 'express';
import type { Playlist, SourceDefinition } from '@iptvnator/shared/interfaces';
import { sourceFromPlaylist } from '@iptvnator/shared/interfaces/source-definition';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

export const LINKED_PROVIDER_META_CAPABILITY = 'xtream-linked-provider-meta-v1';
const actions: Record<string, string> = {
    get_series_info: 'series_id',
    get_vod_info: 'vod_id',
    get_short_epg: 'stream_id',
    get_live_categories: '',
    get_vod_categories: '',
    get_series_categories: '',
};

function metadataQuery(query: Record<string, unknown>) {
    const action = query.action;
    if (
        typeof action !== 'string' ||
        !Object.hasOwn(actions, action) ||
        Object.keys(query).some((key) => !['action', 'mediaId'].includes(key))
    )
        throw new StorageRequestError(
            400,
            'invalid_metadata_query',
            'Unsupported metadata request.'
        );
    const key = actions[action];
    const id = query.mediaId;
    if (
        key
            ? typeof id !== 'string' ||
              !/^\d{1,15}$/.test(id) ||
              Number(id) <= 0
            : id !== undefined
    )
        throw new StorageRequestError(
            400,
            'invalid_metadata_query',
            'Invalid metadata media identity.'
        );
    return {
        action,
        ...(key ? { [key]: String(id) } : {}),
        ...(action === 'get_short_epg' ? { limit: '12' } : {}),
    };
}

function capture(storage: ServerStorage, id: string, tag: string | undefined) {
    if (!storage.playlists.exists(id))
        throw new StorageRequestError(
            404,
            'playlist_missing',
            'Source no longer exists.'
        );
    if (!tag || tag !== storage.revisions.etag(id))
        throw new StorageRequestError(
            412,
            'catalogue_source_changed',
            'Source changed. Refresh and retry.'
        );
    const document = storage.playlists.getMeta(id);
    const source = sourceFromPlaylist(document as unknown as Playlist, false);
    if (
        source.kind !== 'xtream' ||
        !source.serverUrl ||
        !source.username ||
        typeof source.username !== 'string' ||
        typeof source.serverUrl !== 'string' ||
        (source.password !== undefined && typeof source.password !== 'string')
    )
        throw new StorageRequestError(
            400,
            'unsupported_catalogue',
            'Source does not support provider metadata.'
        );
    try {
        const target = new URL(source.serverUrl);
        if (
            !['http:', 'https:'].includes(target.protocol) ||
            target.username ||
            target.password
        )
            throw new Error('invalid');
    } catch {
        throw new StorageRequestError(
            400,
            'unsupported_catalogue',
            'Invalid source URL.'
        );
    }
    return {
        ...source,
        username: source.username.trim(),
        password: source.password?.trim(),
        userAgent: source.userAgent?.trim(),
    };
}

const sensitive = new Set([
    'username',
    'password',
    'token',
    'access_token',
    'authorization',
    'auth',
    'api_key',
    'apikey',
    'secret',
]);
function safeMetadata(
    query: Record<string, string>,
    payload: unknown,
    source: SourceDefinition
) {
    const credentials = [source.username, source.password].filter(
        (part): part is string => !!part
    );
    // Only the exact requested VOD's direct playback field may carry the
    // provider's signed token. It remains a client playback address, never
    // another server-side fetch or a general exemption for metadata URLs.
    const movieData =
        payload && typeof payload === 'object'
            ? (payload as { movie_data?: unknown }).movie_data
            : undefined;
    const isRequestedMovie = (candidate: unknown) => {
        if (
            query.action !== 'get_vod_info' ||
            !candidate ||
            typeof candidate !== 'object' ||
            Array.isArray(candidate)
        )
            return false;
        const id = (candidate as { stream_id?: unknown }).stream_id;
        return (
            (typeof id === 'number' || typeof id === 'string') &&
            /^\d{1,15}$/.test(String(id)) &&
            Number(id) === Number(query.vod_id)
        );
    };
    const body = JSON.stringify(
        { action: query.action, payload },
        function (key, value) {
            if (sensitive.has(key.toLowerCase())) return undefined;
            if (typeof value !== 'string') return value;
            if (credentials.includes(value.trim())) return undefined;
            if (!/^https?:\/\//i.test(value.trim())) return value;
            try {
                const url = new URL(value);
                const playback =
                    key === 'direct_source' &&
                    (this === payload || this === movieData) &&
                    isRequestedMovie(this);
                const tokenOnly =
                    playback &&
                    !url.hash &&
                    [...url.searchParams].some(
                        ([k]) => k.toLowerCase() === 'token'
                    ) &&
                    [...url.searchParams].every(
                        ([k]) =>
                            !sensitive.has(k.toLowerCase()) ||
                            k.toLowerCase() === 'token'
                    );
                // The exception is deliberately stricter than normal metadata
                // filtering: reject embedded or nested encoded account credentials.
                const decoded = tokenOnly ? decodeURIComponent(value) : '';
                const signedPlayback =
                    tokenOnly &&
                    !/%[0-9a-f]{2}/i.test(decoded) &&
                    !credentials.some(
                        (part) =>
                            value.includes(part) ||
                            decoded.includes(part) ||
                            [...url.searchParams].some(
                                ([k, v]) => k.includes(part) || v.includes(part)
                            )
                    );
                if (
                    url.username ||
                    url.password ||
                    [...url.searchParams].some(
                        ([k, v]) =>
                            (sensitive.has(k.toLowerCase()) &&
                                !signedPlayback) ||
                            credentials.includes(v)
                    ) ||
                    url.pathname
                        .split('/')
                        .some((part) =>
                            credentials.includes(decodeURIComponent(part))
                        )
                )
                    return undefined;
            } catch {
                return undefined;
            }
            return value;
        }
    );
    if (Buffer.byteLength(body) > 16 * 1024 * 1024)
        throw new StorageRequestError(
            502,
            'metadata_too_large',
            'Server metadata exceeds the reply budget.'
        );
    return body;
}

export type StoredMetaFetcher = (
    source: SourceDefinition,
    query: Record<string, string>,
    signal: AbortSignal
) => Promise<unknown>;

export function createLinkedProviderMetaRouter(
    storage: ServerStorage,
    fetch: StoredMetaFetcher,
    authorize: (req: Request) => Promise<boolean>
) {
    const router = Router();
    router.get('/playlists/:id/provider-meta', async (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        const abort = new AbortController();
        const cancel = () => abort.abort();
        res.once('close', cancel);
        try {
            if (
                req.get('x-iptvnator-instance-id') !==
                storage.database.instanceId
            )
                throw new StorageRequestError(
                    409,
                    'instance_changed',
                    'Verify server identity before requesting metadata.'
                );
            const query = metadataQuery(req.query);
            const id = req.params.id;
            const tag = req.get('if-match');
            const source = capture(storage, id, tag);
            const payload = await fetch(source, query, abort.signal);
            if (abort.signal.aborted) return;
            if (!(await authorize(req)))
                throw new StorageRequestError(
                    403,
                    'unauthorized',
                    'Device authorization ended.'
                );
            if (abort.signal.aborted) return;
            const current = capture(storage, id, tag);
            // Recheck the selected account after an asynchronous provider reply.
            if (JSON.stringify(current) !== JSON.stringify(source))
                throw new StorageRequestError(
                    412,
                    'catalogue_source_changed',
                    'Source changed. Refresh and retry.'
                );
            res.type('application/json').send(
                safeMetadata(query, payload, source)
            );
        } catch (error) {
            if (!res.destroyed) next(error);
        } finally {
            res.off('close', cancel);
        }
    });
    return router;
}
