import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    ResumePrefetch,
    type ResumePrefetchContext,
} from '../data-access/src/resume-prefetch-transport';
import { chooseProfileSync } from '../data-access/src/server-profile-sync';
import { markUserDataOwner } from '../data-access/src/profile-runtime-owner';
import {
    initialData,
    identity,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import type { ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';

const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic',
    password: 'synthetic',
    searchBrowsing: 'server',
};
const base = chooseProfileSync(
    {
        url: 'https://library.test/api',
        token: 'synthetic',
        instanceId: 'instance',
        lastSync: 0,
        originals: {},
    },
    'all',
    true
);
const grant = base.profileSync!;
const library = {
    ...base,
    resumePrefetch: {
        url: grant.url,
        instanceId: grant.instanceId,
        ownerBinding: grant.ownerBinding,
        grantGeneration: grant.generation,
        generation: 'prefetch-generation',
    },
};
const context: ResumePrefetchContext = {
    library,
    source,
    eligibility: {
        profileId: 'default',
        profilesRevision: 2,
        scope: 'shared',
        instanceId: library.instanceId,
        consentGeneration: 'consent-generation',
        grantGeneration: grant.generation,
        ownerBinding: grant.ownerBinding,
        libraryUrl: grant.url,
        prefetchGeneration: 'prefetch-generation',
    },
};
const etag = '"generation"';
const reply: ActivityResumePreviewResponse & {
    profileId: string;
    profilesRevision: number;
} = {
    instanceId: 'instance',
    scope: 'shared',
    sourceEtag: etag,
    context: {
        provider: 'xtream',
        sourceId: 'source',
        sourceIncarnation: 'incarnation',
    },
    revision: 'a'.repeat(64),
    profileId: 'default',
    profilesRevision: 2,
    entries: [],
};
function selection(owner = {}): UserData {
    return markUserDataOwner(
        {
            ...initialData(),
            library,
            sources: [source],
            activityReadConsent: {
                url: grant.url,
                instanceId: 'instance',
                scope: 'shared',
                generation: 'consent-generation',
            },
        },
        owner,
        'shared'
    );
}
const client = (value: unknown = reply) => ({
    supportsPrefetch: async () => true,
    catalogueSource: async () => ({ source, etag }),
    prefetch: async () => value,
});

test('prefetch page is one-use and only normally selected matching owner can claim', async () => {
    const selected = selection();
    const handle = new ResumePrefetch(context, () => context, 12, client());
    const page = await handle.take(
        () => selected,
        new AbortController().signal
    );
    assert.equal(page?.etag, etag);
    assert.equal(
        await handle.take(() => selected, new AbortController().signal),
        undefined
    );
    const noSelection = new ResumePrefetch(
        context,
        () => context,
        12,
        client()
    );
    assert.equal(
        await noSelection.take(() => undefined, new AbortController().signal),
        undefined
    );
});

test('no opt-in, stale profile, source or local consent do not allow a payload', async () => {
    let calls = 0;
    const observed = {
        ...client(),
        prefetch: async () => {
            calls++;
            return reply;
        },
    };
    const noGrant = { ...context, library: base };
    const denied = new ResumePrefetch(noGrant, () => noGrant, 12, observed);
    const selected = selection();
    assert.equal(
        await denied.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(calls, 0);
    let current: ResumePrefetchContext | undefined = context;
    const stale = new ResumePrefetch(context, () => current, 12, observed);
    current = {
        ...context,
        eligibility: { ...context.eligibility, profilesRevision: 3 },
    };
    assert.equal(
        await stale.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(calls, 0);
    current = context;
    const invalidConsent = new ResumePrefetch(
        context,
        () => current,
        12,
        observed
    );
    assert.equal(
        await invalidConsent.take(
            () => ({ ...selected, activityReadConsent: undefined }),
            new AbortController().signal
        ),
        undefined
    );
});

test('reject wrong reply binding and discard in-flight data on owner change or abort', async () => {
    for (const bad of [
        { ...reply, profileId: 'other' },
        { ...reply, profilesRevision: 3 },
        { ...reply, sourceEtag: '"other"' },
        { ...reply, scope: 'profile:other' },
    ]) {
        const selected = selection();
        const handle = new ResumePrefetch(
            context,
            () => context,
            12,
            client(bad)
        );
        assert.equal(
            await handle.take(() => selected, new AbortController().signal),
            undefined
        );
    }
    let release!: (v: unknown) => void;
    const deferred = {
        ...client(),
        prefetch: () =>
            new Promise<unknown>((resolve) => {
                release = resolve;
            }),
    };
    let selected = selection();
    const handle = new ResumePrefetch(context, () => context, 12, deferred);
    const result = handle.take(() => selected, new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    selected = selection();
    release(reply);
    assert.equal(await result, undefined);
    const signal = new AbortController();
    const cancelled = new ResumePrefetch(context, () => context, 12, deferred);
    const pending = cancelled.take(() => selected, signal.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal.abort();
    release(reply);
    assert.equal(await pending, undefined);
});

test('pre-profile capability denial never reads a credentialed source document', async () => {
    const selected = selection();
    let sourceReads = 0;
    const denied = new ResumePrefetch(context, () => context, 12, {
        ...client(),
        supportsPrefetch: async () => false,
        catalogueSource: async () => {
            sourceReads++;
            return { source, etag };
        },
    });
    assert.equal(
        await denied.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(sourceReads, 0);
});

import { ResumeArtworkMemory } from '../data-access/src/resume-prefetch-artwork';
import type { XtreamCatalogueQuery } from '@iptvnator/shared/interfaces';
import { browser } from './dom';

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
    for (const stale of [false, 'owner', 'source'] as const) {
        let requests = 0;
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
        const handle = new ResumePrefetch(context, () => live, 12, transport);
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
        if (stale === 'source')
            live = {
                ...context,
                source: { ...source, password: 'changed-fixture' },
            };
        release();
        await page.artworkContinuation.done;
        assert.equal(requests, 1);
        if (stale) assert.deepEqual(updates, [[0, 12]]);
        else assert.deepEqual(updates.at(-1), [12, 0]);
        handle.discard();
    }
});
