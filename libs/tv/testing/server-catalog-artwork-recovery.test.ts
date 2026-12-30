import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import {
    catalogueArtwork,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import { identity, type Media } from '@iptvnator/tv/util';
import { fixture, library, source } from './server-catalog-fixture';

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

test('cold artwork does not launch metadata after the kill switch changes during capability discovery', async (t) => {
    const { requests } = fixture(t);
    const dom = new JSDOM('', { url: 'https://tv.test' });
    const previous = globalThis.window;
    Object.assign(globalThis, { window: dom.window });
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const key = 'iptvnator.tv.disableCatalogueArtwork';
    t.mock.method(client, 'supportsWarmArtwork', async () => true);
    t.mock.method(client, 'catalogue', async () => ({
        items: [],
        total: 0,
        page: 0,
        limit: 40,
        categories: [],
        revision: 0,
        sourceEtag: '"generation-1"',
        lookup: true,
        uncached: true,
    }));
    t.mock.method(client, 'supportsProviderMetadata', async () => {
        window.localStorage.setItem(key, '1');
        return true;
    });
    const metadata = t.mock.method(client, 'providerMetadata', async () =>
        assert.fail('Disabled metadata request')
    );
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        kind: 'movie',
        providerId: '1',
        title: 'Synthetic',
        raw: {},
    };
    try {
        await catalogueArtwork(
            client,
            source,
            [item],
            new AbortController().signal,
            () => assert.fail('Disabled publication')
        );
        assert.equal(metadata.mock.callCount(), 0);
        assert.ok(
            !requests.some((r) => r.url.pathname.endsWith('/provider-meta'))
        );
    } finally {
        Object.assign(globalThis, { window: previous });
        dom.window.close();
    }
});
