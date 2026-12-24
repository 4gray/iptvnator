import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFavorites, favoriteContextKey } from '@iptvnator/tv/data-access';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';
import { address } from './favorites-fixture';

const scope = profileScope('11111111-2222-4333-8444-555555555555');
const other = profileScope('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
const own = { ...address, scope };
const operation = {
    operationId: 'synthetic-op',
    deviceId: 'synthetic-tv',
    expectedRevision: 0,
    member: true,
};
const signal = () => new AbortController().signal;

test('named favorites list sends explicit scope on every page, applies exact scope, and retains old Default query', async (t) => {
    const original = globalThis.fetch;
    const requests: Array<{ url: URL; init?: RequestInit }> = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        requests.push({ url, init });
        if (url.pathname.endsWith('/operations'))
            return Response.json({
                status: 'applied',
                state: { revision: 1, member: true },
            });
        const requested = url.searchParams.get('scope') || 'shared';
        return Response.json({
            entries: [
                {
                    address: { ...address, scope: requested },
                    state: { revision: 1, member: true },
                },
            ],
            ...(!url.searchParams.has('cursor') && requested === scope
                ? { cursor: 'synthetic-next' }
                : {}),
        });
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    const client = new ServerFavorites(
        'https://library.test/api',
        'synthetic-token',
        address.instanceId,
        scope
    );
    const rows = await client.listAll(address.sourceId, signal());
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.address.scope === scope));
    assert.deepEqual(
        requests.map((r) => r.url.searchParams.get('scope')),
        [scope, scope]
    );
    assert.equal(requests[1].url.searchParams.get('cursor'), 'synthetic-next');
    await client.apply(own, operation, signal());
    assert.deepEqual(JSON.parse(String(requests[2].init?.body)).address, own);
    await assert.rejects(client.apply(address, operation, signal()));
    await assert.rejects(
        client.apply({ ...own, instanceId: 'wrong' }, operation, signal())
    );
    assert.equal(requests.length, 3);
    await new ServerFavorites(
        'https://library.test/api',
        'synthetic-token',
        address.instanceId
    ).list(address.sourceId, signal());
    assert.equal(requests[3].url.searchParams.has('scope'), false);
    assert.notEqual(
        favoriteContextKey(address.instanceId, address.sourceId, scope),
        favoriteContextKey(address.instanceId, address.sourceId, other)
    );
    assert.equal(
        favoriteContextKey(address.instanceId, address.sourceId),
        JSON.stringify([address.instanceId, address.sourceId])
    );
});

test('named list rejects foreign, Default, missing, wrong source or wrong instance addresses without retrying Default', async (t) => {
    const original = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = original;
    });
    const { scope: _scope, ...missing } = own;
    for (const returned of [
        address,
        { ...own, scope: other },
        missing,
        { ...own, instanceId: 'wrong' },
        { ...own, sourceId: 'wrong' },
    ]) {
        let requests = 0;
        let requested: string | null = null;
        globalThis.fetch = async (input) => {
            requests++;
            requested = new URL(String(input)).searchParams.get('scope');
            return Response.json({
                entries: [
                    { address: returned, state: { revision: 1, member: true } },
                ],
            });
        };
        const client = new ServerFavorites(
            'https://library.test/api',
            'synthetic-token',
            address.instanceId,
            scope
        );
        await assert.rejects(client.listAll(address.sourceId, signal()));
        assert.equal(requests, 1);
        assert.equal(requested, scope);
    }
});
