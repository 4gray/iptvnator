import assert from 'node:assert/strict';
import { test } from 'node:test';
import { warmResumePrefetchArtwork } from '@iptvnator/tv/data-access';
import type { ResumePreviewPage } from '@iptvnator/tv/data-access';
import type { ActivityEntry } from '@iptvnator/tv/data-access';
import { identity } from '@iptvnator/tv/util';
import { source } from './server-catalog-fixture';
import type { XtreamCatalogueQuery } from '@iptvnator/shared/interfaces';

const entry = (id: string, seriesId?: string): ActivityEntry => ({
    address: {
        instanceId: 'instance',
        scope: 'shared',
        sourceId: source.libraryId,
        sourceIncarnation: 'incarnation',
        content: seriesId
            ? { provider: 'xtream', kind: 'episode', id, seriesId }
            : { provider: 'xtream', kind: 'vod', id },
    },
    state: {
        revision: 1,
        generation: 1,
        owner: null,
        watched: false,
        watchedOrigin: null,
        resume: { positionSeconds: 12 },
        updatedAt: '2026-01-01T00:00:00.000Z',
    },
});
const page: ResumePreviewPage = {
    etag: '"revision"',
    revision: 'a'.repeat(64),
    incarnation: 'incarnation',
    entries: [
        entry('201', '101'),
        entry('202', '102'),
        entry('203', '101'),
        entry('99'),
    ],
};

function fixture() {
    const calls: XtreamCatalogueQuery[] = [];
    const published = new Map<string, string>();
    const client = {
        supportsWarmArtwork: async () => true,
        catalogue: async (
            id: string,
            query: XtreamCatalogueQuery,
            etag: string
        ) => {
            assert.equal(id, source.libraryId);
            assert.equal(etag, page.etag);
            calls.push(query);
            return {
                items: (query.ids ?? []).map((id) => ({
                    [query.kind === 'series' ? 'series_id' : 'stream_id']: id,
                    name: 'Synthetic',
                    cover:
                        id === '102'
                            ? 'https://art.test/invalid?token=secret'
                            : 'https://art.test/' + id + '.jpg',
                })),
                lookup: true,
                total: query.ids?.length ?? 0,
                page: 0,
                limit: 40,
                revision: 1,
                categories: [],
                sourceEtag: etag,
            };
        },
    };
    return {
        calls,
        published,
        client,
        publish: (map: ReadonlyMap<string, string>) => {
            for (const [id, url] of map) published.set(id, url);
        },
    };
}

test('prepare only verified references from fenced cache reads without contacting image hosts', async (t) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Image');
    let images = 0;
    Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        value: class {
            constructor() {
                images++;
                throw new Error('Image fetch before profile selection.');
            }
        },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'Image', original);
        else Reflect.deleteProperty(globalThis, 'Image');
    });
    const f = fixture();
    await warmResumePrefetchArtwork(
        page,
        source,
        f.client,
        new AbortController().signal,
        () => true,
        f.publish
    );
    assert.deepEqual(
        f.calls.map((q) => ({
            kind: q.kind,
            ids: q.ids,
            cacheOnly: q.cacheOnly,
        })),
        [
            { kind: 'series', ids: ['101', '102'], cacheOnly: true },
            { kind: 'movie', ids: ['99'], cacheOnly: true },
        ]
    );
    assert.deepEqual(
        [...f.published],
        [
            [identity(source, 'series', '101'), 'https://art.test/101.jpg'],
            [identity(source, 'movie', '99'), 'https://art.test/99.jpg'],
        ]
    );
    assert.equal(images, 0);
});

test('no cache request on unsupported/retired grant, or oversized/foreign source page', async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    for (const bad of [
        { ...page, entries: Array.from({ length: 33 }, () => entry('1')) },
        {
            ...page,
            entries: [
                {
                    ...entry('1'),
                    address: { ...entry('1').address, sourceId: 'other' },
                },
            ],
        },
    ]) {
        await warmResumePrefetchArtwork(
            bad,
            source,
            f.client,
            signal,
            () => true,
            f.publish
        );
    }
    await warmResumePrefetchArtwork(
        page,
        source,
        { ...f.client, supportsWarmArtwork: async () => false },
        signal,
        () => true,
        f.publish
    );
    let current = true;
    await warmResumePrefetchArtwork(
        page,
        source,
        {
            ...f.client,
            supportsWarmArtwork: async () => {
                current = false;
                return true;
            },
        },
        signal,
        () => current,
        f.publish
    );
    assert.equal(f.calls.length, 0);
    assert.equal(f.published.size, 0);
});

test('stale ETag, foreign rows or retired owner never publish or download art', async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    const client = {
        ...f.client,
        catalogue: async (
            id: string,
            q: XtreamCatalogueQuery,
            etag: string
        ) => ({
            ...(await f.client.catalogue(id, q, etag)),
            sourceEtag: '"other"',
        }),
    };
    await warmResumePrefetchArtwork(
        page,
        source,
        client,
        signal,
        () => true,
        f.publish
    );
    let current = true;
    await warmResumePrefetchArtwork(
        page,
        source,
        {
            ...f.client,
            catalogue: async (
                id: string,
                q: XtreamCatalogueQuery,
                etag: string
            ) => {
                const result = await f.client.catalogue(id, q, etag);
                current = false;
                return result;
            },
        },
        signal,
        () => current,
        f.publish
    );
    assert.equal(f.published.size, 0);
});
