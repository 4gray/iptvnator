import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
    createProvider,
    ProviderTransport,
    ResidentLists,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';
import { MemoryStore, NOW } from './catalog-fixtures';

const source: Source = {
    id: 'xtream',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
// 150 synthetic movies in two categories, added one day apart, titles out of order.
const rows = Array.from({ length: 150 }, (_, i) => ({
    stream_id: i + 1,
    name: `Movie ${String((i * 37) % 150).padStart(3, '0')}`,
    category_id: i % 2 ? '2' : '1',
    added: String(1700000000 + i * 86400),
}));
const categories = [
    { category_id: '1', category_name: 'One' },
    { category_id: '2', category_name: 'Two' },
];

function provider(
    initialCategories = categories,
    sourceRows = rows,
    onRead = () => undefined
) {
    const actions: string[] = [];
    const reads = { title: 0, artwork: 0 };
    let currentCategories = initialCategories;
    const movies = sourceRows.map((row) => ({
        ...row,
        get name() {
            reads.title++;
            onRead();
            return row.name;
        },
        get stream_icon() {
            reads.artwork++;
            return undefined;
        },
    }));
    // A list read from the TV is used as stored, so the counters see every
    // read a page makes; a downloaded list is copied once to fit on the TV.
    const store = new MemoryStore();
    store.save('vod', { rows: movies, savedAt: NOW }, source);
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ) {
            actions.push(String(params.action));
            if (params.action === 'get_vod_streams') return movies;
            if (params.action === 'get_vod_categories')
                return currentCategories;
            return [];
        }
    }
    return {
        client: createProvider(
            source,
            new Transport('https://backend.invalid'),
            async () => undefined,
            { store, resident: new ResidentLists(), now: () => NOW }
        ),
        actions,
        reads,
        store,
        setCategories(next: typeof categories) {
            currentCategories = next;
        },
    };
}

async function allPages(
    client: ReturnType<typeof provider>['client'],
    category: string,
    query: string,
    sort: 'title' | 'recent'
) {
    const signal = new AbortController().signal;
    const titles: string[] = [];
    for (let page = 0; ; page++) {
        const result = await client.catalog(
            'movie',
            category,
            page,
            query,
            signal,
            sort
        );
        titles.push(...result.items.map((m) => m.title));
        assert.equal(result.pageSize, 40);
        if ((page + 1) * 40 >= result.total)
            return { titles, total: result.total };
    }
}

test('Xtream catalog pages together give the whole sorted, filtered list', async () => {
    const { client } = provider();
    const byTitle = await allPages(client, '', '', 'title');
    assert.equal(byTitle.total, 150);
    assert.deepEqual(byTitle.titles, [...byTitle.titles].sort());
    assert.equal(new Set(byTitle.titles).size, 150);

    const recent = await allPages(client, '', '', 'recent');
    assert.deepEqual(
        recent.titles,
        rows.map((r) => r.name).reverse(),
        'newest first'
    );

    const two = await allPages(client, '2', '', 'title');
    assert.equal(two.total, 75);
    const query = await allPages(client, '', 'Movie 01', 'title');
    assert.deepEqual(
        query.titles,
        rows
            .map((r) => r.name)
            .filter((t) => t.startsWith('Movie 01'))
            .sort()
    );
});

test('Xtream catalog pages reuse the row order and expand only the requested page', async () => {
    const { client, store, reads } = provider();
    const signal = new AbortController().signal;
    const first = await client.catalog('movie', '', 0, '', signal, 'title');
    assert.equal(reads.artwork, 40, 'only page one reads artwork');
    reads.title = 0;
    const second = await client.catalog('movie', '', 1, '', signal, 'title');
    assert.equal(reads.artwork, 80);
    assert.equal(reads.title, 40, 'page two reads titles only for its items');
    assert.notEqual(second.items[0].id, first.items[0].id);
    assert.equal(store.reads, 1, 'the list is loaded once');
    const resorted = await client.catalog('movie', '', 0, '', signal, 'recent');
    assert.equal(resorted.items[0].title, rows[rows.length - 1].name);
});

test('a rapid query change interrupts the large Xtream filter and the new query works', async () => {
    const controller = new AbortController();
    let started = false;
    const large = Array.from({ length: 10000 }, (_, i) => ({
        ...rows[i % rows.length],
        stream_id: i + 1,
        name: i === 9999 ? 'Unique final title' : 'Movie ' + i,
    }));
    const { client, reads } = provider(categories, large, () => {
        if (!started) {
            started = true;
            setTimeout(() => controller.abort(), 0);
        }
    });
    await assert.rejects(
        client.catalog('movie', '', 0, 'Movie', controller.signal, 'title'),
        { name: 'AbortError' }
    );
    assert.equal(
        reads.title,
        1024,
        'the abandoned scan stops after its first chunk'
    );
    const latest = await client.catalog(
        'movie',
        '',
        0,
        'Unique final',
        new AbortController().signal,
        'title'
    );
    assert.equal(latest.total, 1);
    assert.equal(latest.items[0].title, 'Unique final title');
});

test('Xtream keeps each list order while Home loads the other lists', async () => {
    const { client, reads } = provider();
    const signal = new AbortController().signal;
    await client.catalog('movie', '', 0, '', signal, 'title');
    await client.catalog('series', '', 0, '', signal, 'title');
    await client.catalog('live', '', 0, '', signal);
    reads.title = 0;
    const second = await client.catalog('movie', '', 1, '', signal, 'title');
    assert.equal(
        reads.title,
        second.items.length,
        'the movie order survives the series and live pages'
    );
});

test('Xtream catalog pages use the latest category names on cached rows', async () => {
    const { client, reads, setCategories } = provider([
        { category_id: '1', category_name: 'A,2B' },
        { category_id: '2', category_name: 'C' },
    ]);
    const signal = new AbortController().signal;
    const first = await client.catalog('movie', '1', 0, '', signal);
    assert.equal(first.items[0].categoryName, 'A,2B');

    setCategories([
        { category_id: '1', category_name: 'A' },
        { category_id: '2', category_name: 'B,2C' },
    ]);
    reads.title = 0;
    const second = await client.catalog('movie', '1', 1, '', signal);
    assert.equal(second.items[0].categoryName, 'A');
    assert.equal(reads.title, second.items.length);
});

test('Xtream catalog order reuse can be turned off', async () => {
    const previousWindow = globalThis.window;
    Object.assign(globalThis, {
        window: {
            localStorage: {
                getItem: (key: string) =>
                    key === 'iptvnator.tv.disableXtreamCatalogOrderCache'
                        ? '1'
                        : null,
            },
        },
    });
    try {
        const { client, reads } = provider();
        const signal = new AbortController().signal;
        await client.catalog('movie', '', 0, '', signal);
        reads.title = 0;
        await client.catalog('movie', '', 1, '', signal);
        assert.ok(
            reads.title >= rows.length,
            'page two rebuilds the row order'
        );
    } finally {
        Object.assign(globalThis, { window: previousWindow });
    }
});

test('Xtream keeps the last categories when the provider answers them with a page', async () => {
    const { client, setCategories } = provider();
    const signal = new AbortController().signal;
    const names = async () =>
        (await client.catalog('movie', '', 0, '', signal)).categories.map(
            (c) => c.name
        );
    assert.deepEqual(await names(), ['One', 'Two']);
    setCategories('<html>Maintenance</html>' as unknown as typeof categories);
    assert.deepEqual(
        await names(),
        ['One', 'Two'],
        'a page is no list of categories'
    );
    setCategories([]);
    assert.deepEqual(await names(), [], 'an empty list is an answer');
});

test('an updated Xtream list lets the replaced one go', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    let version = 0;
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ) {
            if (params.action !== 'get_vod_streams') return [];
            version++;
            return rows.map((row) => ({
                ...row,
                name: `${row.name} v${version}`,
            }));
        }
    }
    const client = createProvider(
        source,
        new Transport('https://backend.invalid'),
        async () => undefined
    );
    const signal = new AbortController().signal;
    // Only a weak reference to a row of the first list stays here.
    const shown = async () =>
        new WeakRef(
            (await client.catalog('movie', '', 0, '', signal, 'title')).items[0]
                .raw as object
        );
    const first = await shown();
    assert.equal(await client.update?.('movie'), true);
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    assert.equal(first.deref(), undefined, 'the replaced list is not kept');
});

test('60-title rollback remains consistent across the provider lifetime', async () => {
    const previousWindow = globalThis.window;
    let rollback = '1';
    Object.assign(globalThis, {
        window: {
            localStorage: {
                getItem: (key: string) =>
                    key === 'iptvnator.tv.useSixtyTitlePages' ? rollback : null,
            },
        },
    });
    try {
        const { client } = provider();
        const signal = new AbortController().signal;
        const first = await client.catalog('movie', '', 0, '', signal, 'title');
        rollback = '0';
        const second = await client.catalog(
            'movie',
            '',
            1,
            '',
            signal,
            'title'
        );
        assert.equal(first.pageSize, 60);
        assert.equal(second.pageSize, 60);
        assert.equal(
            new Set([...first.items, ...second.items].map((item) => item.id))
                .size,
            120
        );
        const fresh = await provider().client.catalog(
            'movie',
            '',
            0,
            '',
            signal,
            'title'
        );
        assert.equal(fresh.pageSize, 40);
    } finally {
        Object.assign(globalThis, { window: previousWindow });
    }
});
