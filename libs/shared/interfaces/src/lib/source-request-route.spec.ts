import { sourceRequestRoute } from './source-request-route';

const KIDS = 'profile:11111111-1111-4111-8111-111111111111' as const;
const encoded = encodeURIComponent(KIDS);

describe('sourceRequestRoute', () => {
    it('adds a valid scope with the cursor', () => {
        expect(
            sourceRequestRoute({
                operation: 'activity-list',
                id: 's',
                cursor: 'c',
                scope: KIDS,
            }).path
        ).toBe(`/v1/activity/sources/s/items?cursor=c&scope=${encoded}`);
        expect(
            sourceRequestRoute({
                operation: 'history-read',
                id: 's',
                scope: KIDS,
            }).path
        ).toBe(`/v1/history/sources/s?scope=${encoded}`);
        expect(
            sourceRequestRoute({
                operation: 'favorites-list',
                id: 's',
                scope: KIDS,
            }).path
        ).toBe(`/v1/favorites/sources/s/items?scope=${encoded}`);
    });

    it('rejects a scope that is not shared or a profile id', () => {
        for (const scope of ['profile:x', '../x', 'shared&scope=x', ''])
            expect(() =>
                sourceRequestRoute({
                    operation: 'favorites-list',
                    id: 's',
                    scope: scope as never,
                })
            ).toThrow('Invalid personal scope');
    });

    it('keeps a Default-profile request unchanged', () => {
        expect(
            sourceRequestRoute({
                operation: 'favorites-list',
                id: 's',
                cursor: 'c',
            }).path
        ).toBe('/v1/favorites/sources/s/items?cursor=c');
        expect(
            sourceRequestRoute({ operation: 'history-read', id: 's' }).path
        ).toBe('/v1/history/sources/s');
    });

    it('adds the scope to an activity list without a cursor', () => {
        expect(
            sourceRequestRoute({ operation: 'activity-list', id: 's' }).path
        ).toBe('/v1/activity/sources/s/items');
        expect(
            sourceRequestRoute({
                operation: 'activity-list',
                id: 's',
                scope: KIDS,
            }).path
        ).toBe(`/v1/activity/sources/s/items?scope=${encoded}`);
    });

    it('throws on an unknown operation', () => {
        expect(() =>
            sourceRequestRoute({ operation: 'nope' as never })
        ).toThrow('Invalid source operation');
    });

    it.each([
        ['tmdb-transfer', '/v1/tmdb-transfer', 'POST'],
        ['instance', '/v1/instance', 'GET'],
        ['list', '/v1/sources', 'GET'],
        ['get', '/v1/sources/a%2Fb', 'GET'],
        ['create', '/v1/sources/a%2Fb', 'PUT'],
        ['update', '/v1/sources/a%2Fb', 'PATCH'],
        ['delete', '/v1/sources/a%2Fb', 'DELETE'],
        ['clear', '/v1/sources', 'DELETE'],
        ['history-read', '/v1/history/sources/a%2Fb', 'GET'],
        ['history-apply', '/v1/history/operations', 'POST'],
        ['favorites-context', '/v1/favorites/sources/a%2Fb', 'GET'],
        ['favorites-list', '/v1/favorites/sources/a%2Fb/items', 'GET'],
        ['favorites-read', '/v1/favorites/read', 'POST'],
        ['favorites-apply', '/v1/favorites/operations', 'POST'],
        ['activity-context', '/v1/activity/sources/a%2Fb', 'GET'],
        ['activity-list', '/v1/activity/sources/a%2Fb/items', 'GET'],
        ['activity-read', '/v1/activity/read', 'POST'],
        ['activity-apply', '/v1/activity/operations', 'POST'],
        ['profiles-list', '/v1/profiles', 'GET'],
        ['profiles-set-enabled', '/v1/profiles', 'PATCH'],
        ['profiles-order', '/v1/profiles/order', 'PUT'],
        ['profile-create', '/v1/profiles', 'POST'],
        ['profile-update', '/v1/profiles/a%2Fb', 'PATCH'],
        ['profile-delete', '/v1/profiles/a%2Fb', 'DELETE'],
        ['profile-unlock', '/v1/profiles/a%2Fb/unlock', 'POST'],
    ] as const)('routes %s', (operation, path, method) => {
        expect(sourceRequestRoute({ operation, id: 'a/b' })).toEqual({
            path,
            method,
        });
    });

    it('refuses an operation named like an Object method', () => {
        expect(() =>
            sourceRequestRoute({ operation: 'toString' as never })
        ).toThrow('Invalid source operation');
    });
});
