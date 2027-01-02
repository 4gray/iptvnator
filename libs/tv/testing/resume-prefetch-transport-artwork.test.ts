import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResumePrefetch, ResumeArtworkMemory } from '@iptvnator/tv/data-access';
import { identity } from '@iptvnator/tv/util';
import type { XtreamCatalogueQuery } from '@iptvnator/shared/interfaces';
import { browser } from './dom';
import {
    source,
    context,
    etag,
    reply,
    selection,
} from './resume-prefetch-transport-fixture';

test('12-title selected page has 2 initial artwork requests and 0 repeat requests after fresh verification', async (t) => {
    browser(t);
    const memory = new ResumeArtworkMemory();
    const requests: XtreamCatalogueQuery[] = [];
    const entries = Array.from({ length: 12 }, (_, i) => ({
        address: {
            instanceId: 'instance',
            scope: 'shared' as const,
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            content:
                i < 6
                    ? {
                          provider: 'xtream' as const,
                          kind: 'episode' as const,
                          id: String(i + 200),
                          seriesId: String(i + 100),
                      }
                    : {
                          provider: 'xtream' as const,
                          kind: 'vod' as const,
                          id: String(i + 100),
                      },
        },
        state: {
            revision: 1,
            generation: 1,
            owner: null,
            watched: false,
            watchedOrigin: null,
            resume: { positionSeconds: 42 },
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    }));
    const run = async (tag: string, revision: string) => {
        const transport = {
            supportsPrefetch: async () => true,
            catalogueSource: async () => ({ source, etag: tag }),
            prefetch: async () => ({
                ...reply,
                sourceEtag: tag,
                revision,
                entries,
            }),
            supportsWarmArtwork: async () => true,
            catalogue: async (_id: string, query: XtreamCatalogueQuery) => {
                requests.push(query);
                return {
                    items: (query.ids ?? []).map((id) => ({
                        [query.kind === 'series' ? 'series_id' : 'stream_id']:
                            id,
                        name: 'Synthetic',
                        cover: 'https://art.test/' + id + '.jpg',
                    })),
                    lookup: true,
                    total: query.ids?.length ?? 0,
                    page: 0,
                    limit: 40,
                    revision: 1,
                    categories: [],
                    sourceEtag: tag,
                };
            },
        };
        const handle = new ResumePrefetch(
            context,
            () => context,
            12,
            transport,
            memory
        );
        await handle.ready();
        const selected = selection();
        const page = await handle.take(
            () => selected,
            new AbortController().signal
        );
        handle.discard();
        return page;
    };
    const first = await run(etag, 'a'.repeat(64));
    assert.equal(first?.entries.length, 12);
    assert.equal(first?.artwork?.size, 12);
    assert.equal(requests.length, 2);
    const repeat = await run(etag, 'b'.repeat(64));
    assert.equal(repeat?.artwork?.size, 12);
    assert.equal(
        repeat?.artwork?.get(identity(source, 'series', '100')),
        'https://art.test/100.jpg'
    );
    assert.equal(
        requests.length,
        2,
        'repeat page makes zero duplicate artwork requests even though activity revision changed'
    );
    const changedSource = await run('"new-source"', 'b'.repeat(64));
    assert.equal(changedSource?.artwork?.size, 12);
    assert.equal(requests.length, 4, 'new source ETag cannot reuse prior art');
});

test('measured rapid claim: page12/art0 keeps one in-flight exact lookup later publishing art12, stale owner denied', async (t) => {
    browser(t);
    const entries = Array.from({ length: 12 }, (_, i) => ({
        address: {
            instanceId: 'instance',
            scope: 'shared',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            content: { provider: 'xtream', kind: 'vod', id: String(i + 100) },
        },
        state: {
            revision: 1,
            generation: 1,
            owner: null,
            watched: false,
            watchedOrigin: null,
            resume: { positionSeconds: 42 },
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    }));
    for (const stale of [false, 'owner', 'source', 'tv', 'opt-out'] as const) {
        let requests = 0;
        let writes = 0;
        const memory = new ResumeArtworkMemory();
        memory.rememberReferences = () => {
            writes++;
        };
        let release!: () => void;
        const transport = {
            supportsPrefetch: async () => true,
            catalogueSource: async () => ({ source, etag }),
            prefetch: async () => ({ ...reply, entries }),
            supportsWarmArtwork: async () => true,
            catalogue: async (_id: string, query: XtreamCatalogueQuery) => {
                requests++;
                await new Promise<void>((resolve) => {
                    release = resolve;
                });
                return {
                    items: (query.ids ?? []).map((id) => ({
                        stream_id: id,
                        name: 'Synthetic',
                        cover: 'https://art.test/' + id + '.jpg',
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
        let selected = selection();
        let live = context;
        const handle = new ResumePrefetch(
            context,
            () => live,
            12,
            transport,
            memory
        );
        const page = await handle.take(
            () => selected,
            new AbortController().signal
        );
        assert.equal(page?.entries.length, 12);
        assert.equal(page?.artwork?.size, 0);
        assert.ok(page?.artworkContinuation);
        const updates: number[][] = [];
        page.artworkContinuation.subscribe((art, pending) =>
            updates.push([art.size, pending.size])
        );
        assert.deepEqual(updates, [[0, 12]]);
        for (let i = 0; !release && i < 10; i++)
            await new Promise((resolve) => setImmediate(resolve));
        assert.equal(requests, 1);
        if (stale === 'owner') selected = selection();
        if (stale === 'tv')
            selected.sources = [{ ...source, searchBrowsing: 'tv' }];
        if (stale === 'opt-out')
            selected.library = {
                ...context.library,
                resumePrefetch: undefined,
            };
        if (stale === 'source')
            live = {
                ...context,
                source: { ...source, password: 'changed-fixture' },
            };
        release();
        await page.artworkContinuation.done;
        assert.equal(requests, 1);
        assert.equal(writes, stale ? 0 : 1);
        if (stale) assert.deepEqual(updates, [[0, 12]]);
        else assert.deepEqual(updates.at(-1), [12, 0]);
        handle.discard();
    }
});
