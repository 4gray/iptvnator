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
