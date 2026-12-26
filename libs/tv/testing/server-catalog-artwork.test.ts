import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    catalogueArtwork,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import { identity, type Media } from '@iptvnator/tv/util';
import { fixture, library, source } from './server-catalog-fixture';

test('saved artwork requests exact IDs in bounded batches and rejects unsafe or foreign data', async (t) => {
    const { requests } = fixture(t);
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const items: Media[] = Array.from({ length: 42 }, (_, i) => ({
        id: identity(source, 'movie', String(i + 1)),
        sourceId: source.id,
        providerId: String(i + 1),
        kind: 'movie',
        title: 'Saved name',
        raw: {},
    }));
    items.push({ ...items[0], id: 'foreign', sourceId: 'other' });
    const posters = new Map<string, string>();
    await catalogueArtwork(
        client,
        source,
        items,
        new AbortController().signal,
        (batch) => batch.forEach((value, key) => posters.set(key, value))
    );
    assert.equal(posters.size, 41);
    assert.equal(posters.get(items[0].id), 'https://art.test/1.jpg');
    assert.equal(posters.has(items[1].id), false);
    assert.equal(posters.has('foreign'), false);
    const queries = requests.filter((row) =>
        row.url.pathname.endsWith('/catalog')
    );
    assert.deepEqual(
        queries.map(
            (row) => JSON.parse(row.url.searchParams.get('ids')!).length
        ),
        [40, 2]
    );
    assert.ok(queries.every((row) => row.url.searchParams.get('q') === ''));
    await catalogueArtwork(
        client,
        { ...source, searchBrowsing: 'tv' },
        items,
        new AbortController().signal,
        () => assert.fail('Direct mode lookup')
    );
    assert.equal(
        requests.filter((row) => row.url.pathname.endsWith('/catalog')).length,
        2
    );
});

test('saved artwork never publishes a late result after account generation changes', async (t) => {
    const controls = fixture(t);
    const fetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        const result = await fetch(input, init);
        if (new URL(String(input)).pathname.endsWith('/catalog'))
            controls.setAccount('rotated');
        return result;
    };
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        providerId: '1',
        kind: 'movie',
        title: 'Saved',
        raw: {},
    };
    await assert.rejects(
        catalogueArtwork(
            client,
            source,
            [item],
            new AbortController().signal,
            () => assert.fail('Late account artwork')
        )
    );
});

test('cold saved artwork uses bounded exact metadata, then warm cache on later refresh', async (t) => {
    const controls = fixture(t);
    const original = globalThis.fetch;
    const urls: URL[] = [];
    let warm = false;
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        urls.push(url);
        if (url.pathname.endsWith('/instance')) {
            const response = await original(input, init);
            const body = await response.json();
            return Response.json({
                ...body,
                capabilities: [
                    ...body.capabilities,
                    'xtream-catalogue-warm-artwork-v1',
                    'xtream-linked-provider-meta-v1',
                ],
            });
        }
        if (url.pathname.endsWith('/catalog') && !warm) {
            assert.equal(url.searchParams.get('cacheOnly'), '1');
            return Response.json({
                items: [],
                total: 0,
                page: 0,
                limit: 40,
                categories: [],
                revision: 0,
                sourceEtag: '"generation-1"',
                lookup: true,
                uncached: true,
            });
        }
        if (url.pathname.endsWith('/provider-meta')) {
            await new Promise((resolve) => setTimeout(resolve, 120));
            assert.equal(
                new Headers(init?.headers).get('if-match'),
                '"generation-1"'
            );
            const mediaId = url.searchParams.get('mediaId');
            return Response.json({
                action: url.searchParams.get('action'),
                payload: {
                    info: { cover: 'https://art.test/' + mediaId + '.jpg' },
                },
            });
        }
        return original(input, init);
    };
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const items: Media[] = Array.from({ length: 42 }, (_, i) => ({
        id: identity(source, 'movie', String(i + 1)),
        sourceId: source.id,
        providerId: String(i + 1),
        kind: 'movie',
        title: 'Synthetic',
        raw: {},
    }));
    const posters = new Map<string, string>();
    const started = performance.now();
    let first = 0;
    const publish = (batch: Map<string, string>) => {
        if (!first && batch.size) first = performance.now() - started;
        batch.forEach((value, key) => posters.set(key, value));
    };
    const attempted = new Set<string>();
    await catalogueArtwork(
        client,
        source,
        items,
        new AbortController().signal,
        publish,
        true,
        attempted
    );
    const cold = performance.now() - started;
    assert.equal(posters.size, 4);
    assert.equal(
        urls.filter((url) => url.pathname.endsWith('/provider-meta')).length,
        4
    );
    assert.equal(
        urls.filter((url) => url.pathname.endsWith('/catalog')).length,
        2
    );
    await catalogueArtwork(
        client,
        source,
        items,
        new AbortController().signal,
        publish,
        true,
        attempted
    );
    assert.equal(posters.size, 8);
    assert.equal(attempted.size, 8);
    warm = true;
    const retry = performance.now();
    await catalogueArtwork(
        client,
        source,
        items,
        new AbortController().signal,
        publish,
        false
    );
    assert.equal(posters.size, 42);
    assert.equal(
        urls.filter((url) => url.pathname.endsWith('/provider-meta')).length,
        8
    );
    assert.equal(
        controls.requests.filter((row) => row.url.pathname.endsWith('/catalog'))
            .length,
        2
    );
    t.diagnostic(
        '42 saved entries, 120ms exact-metadata delay: ' +
            JSON.stringify({
                first,
                cold,
                warm: performance.now() - retry,
                requests: urls.length,
            })
    );
});

test('warm catalogue missing covers recover by exact metadata without blocking siblings', async (t) => {
    fixture(t);
    const original = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const exactIds: string[] = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/instance')) {
            const response = await original(input, init);
            const body = await response.json();
            return Response.json({
                ...body,
                capabilities: [
                    ...body.capabilities,
                    'xtream-catalogue-warm-artwork-v1',
                    'xtream-linked-provider-meta-v1',
                ],
            });
        }
        if (url.pathname.endsWith('/catalog')) {
            const response = await original(input, init);
            const body = await response.json();
            return Response.json({
                ...body,
                items: body.items.map((row: Record<string, unknown>) => ({
                    ...row,
                    stream_icon: undefined,
                })),
            });
        }
        if (url.pathname.endsWith('/provider-meta')) {
            const id = url.searchParams.get('mediaId')!;
            exactIds.push(id);
            assert.equal(
                new Headers(init?.headers).get('if-match'),
                '"generation-1"'
            );
            if (id === '1') await held;
            return Response.json({
                action: url.searchParams.get('action'),
                payload: { info: { cover: 'https://art.test/' + id + '.jpg' } },
            });
        }
        return original(input, init);
    };
    const items: Media[] = Array.from({ length: 6 }, (_, i) => ({
        id: identity(source, 'movie', String(i + 1)),
        sourceId: source.id,
        kind: 'movie',
        providerId: String(i + 1),
        title: 'Fixture',
        raw: {},
    }));
    const found = new Map<string, string>();
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const start = performance.now();
    const work = catalogueArtwork(
        client,
        source,
        items,
        new AbortController().signal,
        (posters) => posters.forEach((url, id) => found.set(id, url))
    );
    try {
        for (let i = 0; i < 40 && !found.has(items[1].id); i++)
            await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(
            found.get(items[1].id),
            'https://art.test/2.jpg',
            'second title appears while first detail held'
        );
        assert.equal(found.has(items[0].id), false);
        assert.deepEqual(exactIds, ['1', '2', '3', '4']);
        t.diagnostic(
            'warm missing sibling first poster ms ' +
                (performance.now() - start)
        );
    } finally {
        release();
        await work;
    }
    assert.equal(found.size, 4);
});
