import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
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

function coldFixture(t: TestContext, metadata: (id: string) => unknown) {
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
        if (
            url.pathname.endsWith('/catalog') &&
            !warm &&
            url.searchParams.get('cacheOnly') === '1'
        ) {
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
            assert.equal(
                new Headers(init?.headers).get('if-match'),
                '"generation-1"'
            );
            return Response.json({
                action: url.searchParams.get('action'),
                payload: await metadata(url.searchParams.get('mediaId')!),
            });
        }
        return original(input, init);
    };
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    return {
        client,
        controls,
        urls,
        warmUp: () => {
            warm = true;
        },
    };
}

function saved(id: string, kind: 'movie' | 'series' = 'movie'): Media {
    return {
        id: identity(source, kind, id),
        sourceId: source.id,
        providerId: id,
        kind,
        title: 'Synthetic',
        raw: {},
    };
}

test('library rollback keeps the original exact ID catalogue query even on capable servers', async (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
            localStorage: {
                getItem: (key: string) =>
                    key === 'iptvnator.tv.disableLibraryReadOptimizations'
                        ? '1'
                        : null,
            },
        },
    });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    });
    const { client, urls } = coldFixture(t, () => undefined);
    const item = saved('1');
    const posters = new Map<string, string>();
    await catalogueArtwork(
        client,
        source,
        [item],
        new AbortController().signal,
        (batch) => batch.forEach((value, key) => posters.set(key, value))
    );
    assert.equal(posters.get(item.id), 'https://art.test/1.jpg');
    assert.ok(
        urls.every(
            (url) =>
                !url.searchParams.has('cacheOnly') &&
                !url.pathname.endsWith('/provider-meta')
        )
    );
});

test('cold artwork rejects explicit foreign movie and series IDs', async (t) => {
    const { client, urls } = coldFixture(t, (id) => ({
        info: {
            cover: 'https://art.test/' + id + '.jpg',
            ...(id === '3' ? { series_id: 99 } : {}),
        },
        ...(id === '1'
            ? { movie_data: { stream_id: 99 } }
            : id === '2'
              ? { stream_id: '99' }
              : id === '4'
                ? { series_id: '4' }
                : {}),
    }));
    const good = saved('4', 'series');
    const posters = new Map<string, string>();
    await catalogueArtwork(
        client,
        source,
        [saved('1'), saved('2'), saved('3', 'series'), good],
        new AbortController().signal,
        (batch) => batch.forEach((value, key) => posters.set(key, value))
    );
    assert.equal(
        urls.filter((url) => url.pathname.endsWith('/provider-meta')).length,
        4
    );
    assert.deepEqual([...posters], [[good.id, 'https://art.test/4.jpg']]);
});

test('replacement during a cold metadata lookup blocks even the authenticated account recheck', async (t) => {
    const { client, controls, urls } = coldFixture(t, () => {
        controls.setInstance('replacement');
        return { info: { cover: 'https://art.test/1.jpg' } };
    });
    await assert.rejects(
        catalogueArtwork(
            client,
            source,
            [saved('1'), saved('2')],
            new AbortController().signal,
            () => assert.fail('stale poster published')
        ),
        /library has changed/
    );
    const first = urls.findIndex((url) =>
        url.pathname.endsWith('/provider-meta')
    );
    assert.ok(first > 0);
    assert.deepEqual(
        urls.slice(first + 1).map((url) => url.pathname),
        ['/api/v1/instance']
    );
    assert.equal(controls.requests.at(-1)?.headers.has('authorization'), false);
});

test('cold saved artwork uses bounded exact metadata, then warm cache on later refresh', async (t) => {
    const { client, controls, urls, warmUp } = coldFixture(
        t,
        async (mediaId) => {
            await new Promise((resolve) => setTimeout(resolve, 120));
            return { info: { cover: 'https://art.test/' + mediaId + '.jpg' } };
        }
    );
    const items: Media[] = Array.from({ length: 42 }, (_, i) =>
        saved(String(i + 1))
    );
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
    assert.ok(
        urls
            .filter((url) => url.pathname.endsWith('/catalog'))
            .every((url) => url.searchParams.get('cacheOnly') === '1')
    );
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
    warmUp();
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
        '42 saved entries, 120ms exact-metadata delay' +
            ' ' +
            JSON.stringify({
                first,
                cold,
                warm: performance.now() - retry,
                requests: urls.length,
            })
    );
});
