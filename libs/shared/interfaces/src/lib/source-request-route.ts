import { parseCategorySelectionPatch } from './category-selection/category-selection.parse';
import { parsePersonalScope } from './profiles/profile-scope';
import type { SourceServerRequest } from './source-sync.interface';

/**
 * `?cursor=` and a validated `?scope=`; a Default-profile request sends
 * neither extra. A scope that is present but not `shared` or a profile id
 * throws instead of reaching the server, in Electron and in the PWA alike.
 */
function scopeSuffix(request: SourceServerRequest, cursor?: string): string {
    const query = [
        ...(cursor ? [`cursor=${encodeURIComponent(cursor)}`] : []),
        ...(request.scope === undefined
            ? []
            : [
                  `scope=${encodeURIComponent(parsePersonalScope(request.scope))}`,
              ]),
    ].join('&');
    return query ? `?${query}` : '';
}

type Operation = SourceServerRequest['operation'];
type Route = { path: string; method: string };
type RouteOf = (id: string, request: SourceServerRequest) => Route;

const fixed =
    (path: string, method: string): RouteOf =>
    () => ({ path, method });
const byId =
    (method: string, prefix: string, suffix = ''): RouteOf =>
    (id) => ({ path: `${prefix}/${id}${suffix}`, method });
const scopedList =
    (prefix: string): RouteOf =>
    (id, request) => ({
        path: `${prefix}/${id}/items${scopeSuffix(request, request.cursor)}`,
        method: 'GET',
    });

function validCategoryRevision(value?: string): boolean {
    if (
        typeof value !== 'string' ||
        value.length < 3 ||
        value.length > 242 ||
        value[0] !== '"' ||
        value[value.length - 1] !== '"'
    )
        return false;
    for (let index = 1; index < value.length - 1; index++) {
        const code = value.charCodeAt(index);
        if (code <= 0x20 || code === 0x22 || code === 0x7f) return false;
    }
    return true;
}

/** The non-profile request body follows the same operation-specific contract
 * in hosted and Electron callers. Profile bodies are validated separately. */
export function sourceRequestPayload(request: SourceServerRequest) {
    if (request.operation === 'tmdb-transfer')
        return request.tmdbTransfer?.request;
    if (request.operation === 'category-selection-update')
        return request.categorySelection?.patch;
    return (
        request.history ??
        request.favorite ??
        request.activity ??
        request.source
    );
}

/** Category selection uses the same fixed-path, verified source transport as
 * the rest of the library. A caller cannot supply a path or arbitrary headers. */
function categorySelectionRoute(
    id: string,
    request: SourceServerRequest
): Route {
    const data = request.categorySelection;
    const update = request.operation === 'category-selection-update';
    if (
        !id ||
        !data ||
        !['live', 'movie', 'series', 'radio'].includes(data.section) ||
        request.scope === undefined ||
        request.cursor !== undefined ||
        request.source !== undefined ||
        request.favorite !== undefined ||
        request.activity !== undefined ||
        request.history !== undefined ||
        request.profile !== undefined ||
        request.tmdbTransfer !== undefined ||
        (update
            ? !data.patch || !validCategoryRevision(request.revision)
            : data.patch !== undefined || request.revision !== undefined)
    ) {
        throw new Error('Invalid category selection request');
    }
    const owner = parsePersonalScope(request.scope);
    if (update) parseCategorySelectionPatch(data.patch, owner);
    const scope = encodeURIComponent(owner);
    return {
        path: `/v1/playlists/${id}/category-selection?section=${data.section}&scope=${scope}`,
        method: update ? 'PATCH' : 'GET',
    };
}
const ROUTES: Record<Operation, RouteOf> = {
    'category-selection-read': categorySelectionRoute,
    'category-selection-update': categorySelectionRoute,
    'tmdb-transfer': fixed('/v1/tmdb-transfer', 'POST'),
    instance: fixed('/v1/instance', 'GET'),
    list: fixed('/v1/sources', 'GET'),
    get: byId('GET', '/v1/sources'),
    create: byId('PUT', '/v1/sources'),
    update: byId('PATCH', '/v1/sources'),
    delete: byId('DELETE', '/v1/sources'),
    clear: fixed('/v1/sources', 'DELETE'),
    'history-read': (id, request) => ({
        path: `/v1/history/sources/${id}${scopeSuffix(request)}`,
        method: 'GET',
    }),
    'history-apply': fixed('/v1/history/operations', 'POST'),
    'favorites-context': byId('GET', '/v1/favorites/sources'),
    'favorites-list': scopedList('/v1/favorites/sources'),
    'favorites-read': fixed('/v1/favorites/read', 'POST'),
    'favorites-apply': fixed('/v1/favorites/operations', 'POST'),
    'activity-context': byId('GET', '/v1/activity/sources'),
    'activity-list': scopedList('/v1/activity/sources'),
    'activity-read': fixed('/v1/activity/read', 'POST'),
    'activity-apply': fixed('/v1/activity/operations', 'POST'),
    'profiles-list': fixed('/v1/profiles', 'GET'),
    'profiles-set-enabled': fixed('/v1/profiles', 'PATCH'),
    'profiles-order': fixed('/v1/profiles/order', 'PUT'),
    'profile-create': fixed('/v1/profiles', 'POST'),
    'profile-update': byId('PATCH', '/v1/profiles'),
    'profile-delete': byId('DELETE', '/v1/profiles'),
    'profile-unlock': byId('POST', '/v1/profiles', '/unlock'),
};

/** Path and method of a source-server request, shared by Electron and the PWA. */
export function sourceRequestRoute(request: SourceServerRequest): Route {
    // Own keys only, so an operation named like an Object method is refused.
    if (!Object.prototype.hasOwnProperty.call(ROUTES, request.operation)) {
        throw new Error('Invalid source operation');
    }
    return ROUTES[request.operation](
        encodeURIComponent(request.id ?? ''),
        request
    );
}
