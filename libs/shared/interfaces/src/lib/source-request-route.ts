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

const ROUTES: Record<Operation, RouteOf> = {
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
