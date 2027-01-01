import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createBrowsingProvider,
    findParentSeries,
} from '@iptvnator/tv/data-access';
import { fixture, library, source as linked } from './server-catalog-fixture';
import {
    identity,
    Media,
    ProviderClient,
    Source,
    withSeriesContext,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'source',
    name: 'Fixture',
    provider: 'stalker',
    url: 'https://fixture.invalid',
};
const parent: Media = {
    id: identity(source, 'series', 'movie:7'),
    sourceId: source.id,
    providerId: '7',
    kind: 'series',
    title: 'The show s04',
    poster: 'https://fixture.invalid/series.jpg',
    raw: { origin: 'vod', is_series: true },
};
const episode: Media = {
    ...parent,
    id: 'episode',
    parentId: parent.id,
    kind: 'episode',
    title: 'An episode',
    seriesTitle: parent.title,
    poster: 'https://fixture.invalid/still.jpg',
    raw: { cmd: 'keep-episode-command' },
};
const client = (catalog: ProviderClient['catalog']) =>
    ({
        catalog,
        capabilities: {
            live: false,
            movies: true,
            series: true,
            epg: false,
            vodSeries: true,
        },
    }) as ProviderClient;
const signal = () => new AbortController().signal;

test('historical series details find their exact VOD parent across pages instead of a same-title series', async () => {
    const calls: unknown[] = [];
    const provider = client(async (kind, _category, page, query) => {
        calls.push([kind, page, query]);
        return {
            items: page ? [parent] : [{ ...parent, id: 'different-parent' }],
            total: 2,
            page,
            categories: [],
        };
    });
    assert.equal(
        await findParentSeries(provider, source, episode, signal()),
        parent
    );
    assert.deepEqual(calls, [
        ['movie', 0, parent.title],
        ['movie', 1, parent.title],
    ]);
    assert.equal(episode.raw.cmd, 'keep-episode-command');
    assert.equal(episode.poster, 'https://fixture.invalid/still.jpg');
});
test('saved parents reopen without a network request, but cannot cross sources or publish after cancellation', async () => {
    const provider = client(async () => {
        throw new Error('Must not request');
    });
    const saved = withSeriesContext(episode, parent);
    assert.equal(
        await findParentSeries(provider, source, saved, signal()),
        saved.parentSeries
    );
    assert.equal(
        await findParentSeries(
            provider,
            { ...source, id: 'other' },
            saved,
            signal()
        ),
        undefined
    );
    const abort = new AbortController();
    const late = client(async (_kind, _category, page) => {
        abort.abort();
        return { items: [parent], total: 1, page, categories: [] };
    });
    await assert.rejects(
        findParentSeries(late, source, episode, abort.signal),
        { name: 'AbortError' }
    );
});
test('unavailable or incomplete parent lookups never synthesize an episode-only series', async () => {
    const empty = client(async (_kind, _category, page) => ({
        items: [],
        total: 0,
        page,
        categories: [],
    }));
    assert.equal(
        await findParentSeries(empty, source, episode, signal()),
        undefined
    );
    const repeating = client(async (_kind, _category, page) => ({
        items: [{ ...parent, id: 'other' }],
        total: 99,
        page,
        categories: [],
    }));
    await assert.rejects(
        findParentSeries(repeating, source, episode, signal()),
        /incomplete/
    );
});

for (const [pageSize, row, expectedPages] of [
    [40, 801, 21],
    [40, 1200, 30],
    [60, 1200, 20],
    [50, 1000, 20],
    [15, 300, 20],
] as const) {
    test(`parent lookup reaches row ${row} with ${pageSize}-item pages`, async () => {
        const items = Array.from({ length: row }, (_, i) =>
            i === row - 1 ? parent : { ...parent, id: 'other-' + i }
        );
        let requests = 0;
        const provider = client(async (_kind, _category, page) => {
            requests++;
            return {
                items: items.slice(page * pageSize, (page + 1) * pageSize),
                total: items.length,
                page,
                pageSize,
                categories: [],
            };
        });
        assert.equal(
            await findParentSeries(provider, source, episode, signal()),
            parent
        );
        assert.equal(requests, expectedPages);
    });
}

for (const [pageSize, limit] of [
    [40, 30],
    [60, 20],
    [50, 20],
    [15, 20],
] as const) {
    test(`parent lookup with ${pageSize}-item pages stops at ${limit} requests`, async () => {
        const items = Array.from({ length: pageSize * limit + 1 }, (_, i) =>
            i === pageSize * limit ? parent : { ...parent, id: 'other-' + i }
        );
        let requests = 0;
        const provider = client(async (_kind, _category, page) => {
            requests++;
            return {
                items: items.slice(page * pageSize, (page + 1) * pageSize),
                total: items.length,
                page,
                pageSize,
                categories: [],
            };
        });
        await assert.rejects(
            findParentSeries(provider, source, episode, signal()),
            /incomplete/
        );
        assert.equal(requests, limit);
    });
}

test('saved Xtream episodes recover a parent outside the Default catalogue by exact ID', async (t) => {
    const f = fixture(t);
    f.setSelectionResponse('"default-hidden"');
    const provider = createBrowsingProvider(
        linked,
        {
            clear: () => undefined,
            async request() {
                throw new Error('No local catalogue');
            },
        },
        { library },
        async () => undefined
    );
    t.after(() => provider.dispose());
    const saved: Media = {
        sourceId: linked.id,
        kind: 'episode',
        id: identity(linked, 'episode', '900:1:10'),
        parentId: identity(linked, 'series', '900'),
        providerId: '10',
        title: 'Synthetic episode',
        seriesTitle: 'Synthetic previous title '.repeat(12),
        raw: {},
    };
    const recover = () => findParentSeries(provider, linked, saved, signal());
    const found = await recover();
    assert.equal(found?.id, saved.parentId);
    assert.equal(found?.title, 'Different provider title');
    assert.equal(found?.poster, undefined);
    const calls = f.requests.filter(({ url }) =>
        url.pathname.endsWith('/catalog')
    );
    assert.equal(calls.length, 1);
    const query = calls[0].url.searchParams;
    assert.equal(query.get('kind'), 'series');
    assert.equal(query.get('ids'), '["900"]');
    assert.equal(query.get('q'), '');
    assert.equal(query.has('scope'), false);
    assert.deepEqual(found?.raw, { series_id: '900', name: found?.title });
    f.setSelectionResponse(undefined);
    const legacy = await findParentSeries(
        provider,
        linked,
        {
            ...saved,
            parentId: identity(linked, 'series', '1'),
            seriesTitle: 'Synthetic title 0',
        },
        signal()
    );
    assert.equal(legacy?.providerId, '1');
    const oldPage = f.requests
        .filter(({ url }) => url.pathname.endsWith('/catalog'))
        .at(-1)!;
    assert.equal(oldPage.url.searchParams.has('ids'), false);
    assert.equal(oldPage.url.searchParams.get('q'), 'Synthetic title 0');
    f.setSelectionResponse('"default-hidden"');
    f.setAccount('synthetic-replacement');
    await assert.rejects(recover(), /incomplete/);
});
