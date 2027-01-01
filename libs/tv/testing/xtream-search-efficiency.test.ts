import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categories, provider, rows } from './xtream-catalog-fixtures';

async function measureTitleNormalizations(
    run: (seen: Set<string>) => Promise<void>
) {
    const original = String.prototype.normalize;
    const seen = new Set<string>();
    String.prototype.normalize = function (
        form?: 'NFC' | 'NFD' | 'NFKC' | 'NFKD'
    ) {
        const title = String(this).toLowerCase();
        if (title.startsWith('movie ')) seen.add(title);
        return original.call(this, form);
    };
    try {
        await run(seen);
    } finally {
        String.prototype.normalize = original;
    }
}

test('successive search misses reuse normalized titles on the same active list', async () => {
    const { client } = provider();
    const signal = new AbortController().signal;
    await measureTitleNormalizations(async (seen) => {
        assert.equal(
            (await client.catalog('movie', '', 0, 'zz-unknown', signal)).total,
            0
        );
        assert.equal(seen.size, rows.length);
        seen.clear();
        assert.equal(
            (await client.catalog('movie', '', 0, 'zz-unrelated', signal))
                .total,
            0
        );
        assert.equal(
            seen.size,
            0,
            'a second scan avoids re-normalizing the same titles'
        );
    });
});

test('slow search slices yield after 128 rows when the elapsed time reaches the budget', async () => {
    const abort = new AbortController();
    const list = Array.from({ length: 2000 }, (_, i) => ({
        ...rows[i % rows.length],
        stream_id: i + 1,
        name: `Movie test ${i}`,
    }));
    let reads = 0;
    const { client } = provider(categories, list, () => {
        if (++reads === 1) setTimeout(() => abort.abort(), 0);
    });
    const clock = Date.now;
    const start = clock();
    Date.now = () => start + reads / 8;
    try {
        await assert.rejects(
            client.catalog('movie', '', 0, 'zz-unknown', abort.signal),
            { name: 'AbortError' }
        );
        assert.equal(
            reads,
            128,
            'the first elapsed-budget boundary yields to remote input'
        );
    } finally {
        Date.now = clock;
    }
});

test('search memo is not displaced by unrelated empty Home lists and is dropped after replacement', async () => {
    const { client } = provider();
    const signal = new AbortController().signal;
    await measureTitleNormalizations(async (seen) => {
        await client.catalog('movie', '', 0, 'zz-first', signal);
        assert.equal(seen.size, rows.length);
        seen.clear();
        await client.catalog('series', '', 0, '', signal);
        await client.catalog('movie', '', 0, 'zz-second', signal);
        assert.equal(seen.size, 0);
        assert.equal(await client.update?.('movie'), true);
        seen.clear();
        await client.catalog('movie', '', 0, 'zz-third', signal);
        assert.equal(
            seen.size,
            rows.length,
            'same titles on a new list must not inherit the old list memo'
        );
    });
});

test('aborted and superseded scans cannot publish staged normalization', async () => {
    const list = Array.from({ length: 2000 }, (_, i) => ({
        ...rows[i % rows.length],
        stream_id: i + 1,
        name: `Movie synthetic ${i}`,
    }));
    const abort = new AbortController();
    let first = true;
    const cancelled = provider(categories, list, () => {
        if (first) {
            first = false;
            setTimeout(() => abort.abort(), 0);
        }
    }).client;
    await measureTitleNormalizations(async (seen) => {
        await assert.rejects(
            cancelled.catalog('movie', '', 0, 'zz-abandoned', abort.signal),
            { name: 'AbortError' }
        );
        assert.ok(seen.size > 0 && seen.size < list.length);
        seen.clear();
        await cancelled.catalog(
            'movie',
            '',
            0,
            'zz-current',
            new AbortController().signal
        );
        assert.equal(
            seen.size,
            list.length,
            'aborted normalization was not published'
        );
    });
    let later: Promise<unknown> | undefined;
    const signal = new AbortController().signal;
    const { client } = provider(categories, list, () => {
        if (!later) later = client.catalog('movie', '', 0, 'Movie', signal);
    });
    await measureTitleNormalizations(async (seen) => {
        await client.catalog('movie', '', 0, 'zz-old', signal);
        await later;
        seen.clear();
        await client.catalog('movie', '', 0, 'zz-new', signal);
        assert.equal(
            seen.size,
            list.length,
            'the superseded scan cannot populate the newer literal search memo'
        );
    });
});

test('search memo bounds individual titles, total title units and entry count', async () => {
    const signal = new AbortController().signal;
    for (const [names, expected] of [
        [[`Movie ${'x'.repeat(600)}`, 'Movie short'], 1],
        [Array.from({ length: 30005 }, (_, i) => `Movie x${i}`), 5],
    ] as const) {
        const list = names.map((name, i) => ({
            ...rows[i % rows.length],
            stream_id: i + 1,
            name,
        }));
        const { client } = provider(categories, list);
        await measureTitleNormalizations(async (seen) => {
            await client.catalog('movie', '', 0, 'zz-first', signal);
            assert.equal(seen.size, names.length);
            seen.clear();
            await client.catalog('movie', '', 0, 'zz-second', signal);
            assert.equal(seen.size, expected);
        });
        client.dispose();
    }
    const long = Array.from({ length: 3000 }, (_, i) => ({
        ...rows[i % rows.length],
        stream_id: i + 1,
        name: `Movie x${i} ${'z'.repeat(300)}`,
    }));
    const { client } = provider(categories, long);
    await measureTitleNormalizations(async (seen) => {
        await client.catalog('movie', '', 0, 'zz-first', signal);
        assert.equal(seen.size, long.length);
        seen.clear();
        await client.catalog('movie', '', 0, 'zz-second', signal);
        assert.ok(
            seen.size > 0 && seen.size < long.length,
            'aggregate cap applies even below the entry cap'
        );
    });
    client.dispose();
});

test('disabled memo also restores legacy yield cadence; multilingual searches keep literal and normalized matching and sorting', async () => {
    const signal = new AbortController().signal;
    const titles = [
        'École C++',
        'Ecole',
        'Café—Noir',
        'Cafe Noir',
        'C#',
        '中文电影',
        '한국 드라마',
        'Été 2024',
        '[FR] Movie étoile',
        'Movie New 2023',
    ];
    const multilingual = titles.map((name, i) => ({ ...rows[i], name }));
    const cached = provider(categories, multilingual).client;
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
        const uncached = provider(categories, multilingual).client;
        for (const sort of ['title', 'recent', 'provider'] as const) {
            for (const query of [
                'école',
                'ecole',
                'C++',
                'c#',
                'cafe noir',
                '中文',
                '한국',
                'ete',
                '2024',
                '[FR]',
                'movie etoile',
                '!!!',
            ]) {
                const [a, b] = await Promise.all([
                    cached.catalog('movie', '', 0, query, signal, sort),
                    uncached.catalog('movie', '', 0, query, signal, sort),
                ]);
                assert.deepEqual(
                    a.items.map((x) => x.id),
                    b.items.map((x) => x.id),
                    `${sort}/${query}`
                );
                assert.equal(a.total, b.total);
            }
        }
        const { client } = provider();
        await measureTitleNormalizations(async (seen) => {
            await client.catalog('movie', '', 0, 'zz-first', signal);
            assert.equal(seen.size, rows.length);
            seen.clear();
            await client.catalog('movie', '', 0, 'zz-second', signal);
            assert.equal(seen.size, rows.length, 'rollback does not memoize');
        });
        let reads = 0;
        const abort = new AbortController();
        const long = Array.from({ length: 2000 }, (_, i) => ({
            ...rows[i % rows.length],
            stream_id: i + 1,
            name: `Movie x${i}`,
        }));
        const slow = provider(categories, long, () => {
            if (++reads === 1) setTimeout(() => abort.abort(), 0);
        }).client;
        const clock = Date.now,
            start = clock();
        Date.now = () => start + reads / 8;
        try {
            await assert.rejects(
                slow.catalog('movie', '', 0, 'zz-unknown', abort.signal),
                { name: 'AbortError' }
            );
            assert.equal(
                reads,
                1024,
                'rollback restores previous fixed cadence'
            );
        } finally {
            Date.now = clock;
        }
    } finally {
        Object.assign(globalThis, { window: previousWindow });
    }
});
