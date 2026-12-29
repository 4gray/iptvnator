import {
    sourceRequestPayload,
    sourceRequestRoute,
} from './source-request-route';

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
    it('keeps transfer credentials and connection metadata outside the transfer body', () => {
        const request = { action: 'start' } as const;
        expect(
            sourceRequestPayload({
                operation: 'tmdb-transfer',
                tmdbTransfer: {
                    connection: {
                        instanceId: 'nas',
                        apiUrl: 'https://example.test/api',
                    },
                    request,
                },
            })
        ).toBe(request);
    });

    it('keeps the category patch envelope exact, and sends no patch for read', () => {
        const patch = {
            sourceIncarnation: 'incarnation-1',
            changes: [{ categoryId: 'A+B', enabled: false }],
        };
        expect(
            sourceRequestPayload({
                operation: 'category-selection-update',
                id: 's',
                scope: 'shared',
                revision: '"category-1"',
                categorySelection: { section: 'live', patch },
            })
        ).toBe(patch);
        expect(
            sourceRequestPayload({
                operation: 'category-selection-read',
                id: 's',
                scope: 'shared',
                categorySelection: { section: 'live' },
            })
        ).toBeUndefined();
    });

    it('binds category-selection routes to exact source, section and profile', () => {
        expect(
            sourceRequestRoute({
                operation: 'category-selection-read',
                id: 'family/news',
                scope: KIDS,
                categorySelection: { section: 'movie' },
            })
        ).toEqual({
            method: 'GET',
            path: `/v1/playlists/family%2Fnews/category-selection?section=movie&scope=${encoded}`,
        });
        expect(
            sourceRequestRoute({
                operation: 'category-selection-update',
                id: 'family/news',
                scope: 'shared',
                revision: '"category-1"',
                categorySelection: {
                    section: 'live',
                    patch: {
                        sourceIncarnation: 'incarnation-1',
                        changes: [{ categoryId: 'A + B', enabled: false }],
                    },
                },
            })
        ).toEqual({
            method: 'PATCH',
            path: '/v1/playlists/family%2Fnews/category-selection?section=live&scope=shared',
        });
    });

    it('rejects missing scope, injected path and unconditioned category writes', () => {
        expect(() =>
            sourceRequestRoute({
                operation: 'category-selection-read',
                id: 's',
                categorySelection: { section: 'live' },
            })
        ).toThrow();
        expect(() =>
            sourceRequestRoute({
                operation: 'category-selection-read',
                id: 's',
                scope: 'shared',
                categorySelection: {
                    section: 'live&scope=profile:other' as never,
                },
            })
        ).toThrow();
        expect(() =>
            sourceRequestRoute({
                operation: 'category-selection-update',
                id: 's',
                scope: 'shared',
                categorySelection: {
                    section: 'series',
                    patch: { sourceIncarnation: 'incarnation-1', changes: [] },
                },
            })
        ).toThrow();
        expect(() =>
            sourceRequestRoute({
                operation: 'category-selection-update',
                id: 's',
                scope: KIDS,
                revision: '"category-1"',
                categorySelection: {
                    section: 'series',
                    patch: {
                        sourceIncarnation: 'incarnation-1',
                        changes: [],
                        defaultEnabled: false,
                    },
                },
            })
        ).toThrow();
    });
    it.each([
        '""',
        'W/"category-1"',
        '"a b"',
        '"a"b"',
        '"a\0b"',
        '"a\tb"',
        '"a\rb"',
        '"a\nb"',
        '"a\x7fb"',
        '"valid"\n',
        '"' + 'a'.repeat(241) + '"',
    ])('rejects invalid strong category revision %j', (revision) => {
        expect(() =>
            sourceRequestRoute({
                operation: 'category-selection-update',
                id: 's',
                scope: 'shared',
                revision,
                categorySelection: {
                    section: 'live',
                    patch: { sourceIncarnation: 'incarnation-1', changes: [] },
                },
            })
        ).toThrow('Invalid category selection request');
    });
    it('refuses an operation named like an Object method', () => {
        expect(() =>
            sourceRequestRoute({ operation: 'toString' as never })
        ).toThrow('Invalid source operation');
    });
});
