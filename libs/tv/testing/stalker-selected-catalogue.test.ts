import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, ProviderTransport } from '@iptvnator/tv/data-access';
import type { CategoryProjection } from '@iptvnator/tv/util';
const selection = (fence: string, ...ids: string[]): CategoryProjection => ({
    etag: '"' + fence + '"',
    fence,
    scope: 'shared',
    restricted: true,
    allows: (id) => ids.includes(id),
});
type Params = Record<string, string | number>;
type Rows = Record<string, unknown>[];
const signal = new AbortController().signal;
const categories = [
    { id: 'FR', title: 'French' },
    { id: 'EN', title: 'English' },
    { id: 'RU', title: 'Excluded' },
];
const fixture = (
    groups: Record<string, Rows>,
    opts?: {
        metadata?: unknown;
        override?: (params: Params, reply: unknown) => unknown;
    }
) => {
    const calls: Params[] = [];
    class Transport extends ProviderTransport {
        async request(_source: unknown, _route: unknown, p: Params) {
            calls.push(p);
            if (p.action === 'get_categories' || p.action === 'get_genres')
                return { js: opts?.metadata ?? categories };
            const data = groups[String(p.category)] ?? [];
            const size = 17,
                offset = (Number(p.p) - 1) * size;
            const result = {
                js: {
                    data: data.slice(offset, offset + size),
                    total_items: data.length,
                    max_page_items: size,
                },
            };
            return opts?.override ? opts.override(p, result) : result;
        }
    }
    const client = createProvider(
        {
            id: 'stalker',
            name: 'Synthetic',
            provider: 'stalker',
            url: 'https://provider.invalid',
            endpoint: 'https://provider.invalid',
            full: false,
        },
        new Transport('https://backend.invalid'),
        async () => undefined
    );
    return { client, calls };
};
const row = (
    id: string,
    category: string,
    title = 'Wanted',
    added = 1700000000
) => ({ id, category_id: category, name: title, added });

test('Stalker selected groups aggregate only exact provider query, deduplicate exact IDs while preserving same-title distinct rows; count/page correct', async () => {
    const fr = Array.from({ length: 45 }, (_, i) =>
        row('fr-' + i, 'FR', 'Wanted ' + i)
    );
    const en = Array.from({ length: 45 }, (_, i) =>
        row('en-' + i, 'EN', 'Wanted ' + i)
    );
    en[0] = row('fr-0', 'EN', 'Wanted 0'); // overlapping exact item, not duplicate title
    const { client, calls } = fixture({
        FR: fr,
        EN: en,
        RU: [row('hidden', 'RU')],
    });
    try {
        const selected = selection('scope-1', 'FR', 'EN');
        const first = await client.catalog(
            'movie',
            '',
            0,
            'Wanted',
            signal,
            'title',
            selected
        );
        const second = await client.catalog(
            'movie',
            '',
            1,
            'Wanted',
            signal,
            'title',
            selected
        );
        const third = await client.catalog(
            'movie',
            '',
            2,
            'Wanted',
            signal,
            'title',
            selected
        );
        assert.equal(first.total, 89);
        assert.equal(first.items.length, 40);
        assert.equal(second.items.length, 40);
        assert.equal(third.items.length, 9);
        const items = [...first.items, ...second.items, ...third.items];
        assert.equal(new Set(items.map((i) => i.providerId)).size, 89);
        assert.ok(
            items.every((i) => i.category === 'FR' || i.category === 'EN')
        );
        assert.equal(items.filter((i) => i.title === 'Wanted 1').length, 2);
        assert.deepEqual(
            first.categories.map((c) => c.id),
            ['FR', 'EN']
        );
        const ordered = calls.filter((p) => p.action === 'get_ordered_list');
        assert.equal(
            ordered.length,
            6,
            'bounded provider pages read once across TV pages'
        );
        assert.ok(
            ordered.every(
                (p) =>
                    p.search === 'Wanted' &&
                    p.category !== 'RU' &&
                    p.category !== '*'
            )
        );
        const hidden = await client.catalog(
            'movie',
            'RU',
            0,
            'Wanted',
            signal,
            'title',
            selected
        );
        assert.equal(hidden.total, 0);
        const changed = await client.catalog(
            'movie',
            '',
            0,
            'Wanted',
            signal,
            'title',
            selection('scope-2', 'RU')
        );
        assert.equal(changed.total, 1);
        assert.equal(changed.items[0].providerId, 'hidden');
    } finally {
        client.dispose();
    }
});
test('Stalker same provider ID in vod and series sections stays distinct; live genre verifies tv_genre_id', async () => {
    const { client } = fixture({
        FR: [row('same', 'FR')],
        EN: [{ id: 'same', tv_genre_id: 'EN', name: 'Live' }],
    });
    try {
        const vod = await client.catalog(
            'movie',
            'FR',
            0,
            '',
            signal,
            'provider',
            selection('v', 'FR')
        );
        const series = await client.catalog(
            'series',
            'FR',
            0,
            '',
            signal,
            'provider',
            selection('s', 'FR')
        );
        assert.notEqual(vod.items[0].id, series.items[0].id);
        const live = await client.catalog(
            'live',
            'EN',
            0,
            '',
            signal,
            'provider',
            selection('l', 'EN')
        );
        assert.equal(live.items[0].category, 'EN');
    } finally {
        client.dispose();
    }
});
test('Stalker fails closed for ignored category, unknown membership, global total, repeated page, unknown total and oversized inventory', async () => {
    const base = [row('first', 'FR'), row('second', 'FR')];
    const cases = [
        { FR: [row('hidden', 'RU')] },
        { FR: [{ id: 'missing', name: 'Wanted' }] },
        { FR: base },
        { FR: Array.from({ length: 20 }, (_, i) => row('id-' + i, 'FR')) },
        { FR: base },
    ];
    const overrides = [
        undefined,
        undefined,
        (_p: Params, r: unknown) => ({
            ...(r as object),
            js: { ...(r as { js: object }).js, total_items: 900 },
        }),
        (p: Params, r: unknown) =>
            Number(p.p) > 1
                ? {
                      js: {
                          data: Array.from({ length: 3 }, (_, i) =>
                              row('id-' + i, 'FR')
                          ),
                          total_items: 20,
                          max_page_items: 17,
                      },
                  }
                : r,
        (_p: Params, r: unknown) => ({
            ...(r as object),
            js: { ...(r as { js: object }).js, total_items: undefined },
        }),
    ];
    for (let i = 0; i < cases.length; i++) {
        const { client } = fixture(cases[i], { override: overrides[i] });
        try {
            await assert.rejects(
                client.catalog(
                    'movie',
                    '',
                    0,
                    '',
                    signal,
                    'title',
                    selection('e', 'FR')
                ),
                /cannot safely combine/
            );
        } finally {
            client.dispose();
        }
    }
    const metadata = Array.from({ length: 17 }, (_, i) => ({
        id: String(i + 1),
        title: 'Group',
    }));
    const { client, calls } = fixture({}, { metadata });
    try {
        await assert.rejects(
            client.catalog(
                'movie',
                '',
                0,
                '',
                signal,
                'title',
                selection('all', ...metadata.map((m) => m.id))
            ),
            /cannot safely combine/
        );
        assert.equal(
            calls.filter((p) => p.action === 'get_ordered_list').length,
            0
        );
    } finally {
        client.dispose();
    }
});
test('Stalker selection switch aborts stale capture even if older provider ignores cancellation', async () => {
    let release: ((value: unknown) => void) | undefined;
    const { client } = fixture(
        { FR: [row('old', 'FR')], EN: [row('new', 'EN')] },
        {
            override: (p, reply) =>
                p.category === 'FR'
                    ? new Promise((resolve) => {
                          release = resolve;
                      })
                    : reply,
        }
    );
    const controller = new AbortController();
    const old = client.catalog(
        'movie',
        '',
        0,
        '',
        controller.signal,
        'title',
        selection('old', 'FR')
    );
    while (!release) await new Promise((r) => setTimeout(r, 0));
    controller.abort();
    const next = await client.catalog(
        'movie',
        '',
        0,
        '',
        signal,
        'title',
        selection('new', 'EN')
    );
    release({
        js: { data: [row('old', 'FR')], total_items: 1, max_page_items: 17 },
    });
    await assert.rejects(old, { name: 'AbortError' });
    assert.equal(next.items[0].providerId, 'new');
    const append = await client.catalog(
        'movie',
        '',
        1,
        '',
        signal,
        'title',
        selection('new', 'EN')
    );
    assert.equal(append.total, 1);
    assert.equal(append.items.length, 0);
    client.dispose();
});
