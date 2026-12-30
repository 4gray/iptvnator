import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    fixture,
    row,
    selection,
    signal,
    categories,
} from './stalker-selected-fixture';

test('Stalker appends retain the completed snapshot when the inventory changes', async () => {
    const metadata = [{ id: '007' }, { id: '7' }];
    const { client, calls } = fixture(
        { '007': Array.from({ length: 41 }, (_, i) => row(String(i), '007')) },
        { metadata }
    );
    const load = (page: number) =>
        client.catalog(
            'movie',
            '',
            page,
            '',
            signal,
            'provider',
            selection('a', '007')
        );
    try {
        const first = await load(0);
        const requests = calls.length;
        assert.equal(first.items[0].providerId, '0');
        metadata.shift();
        const tail = await load(1);
        assert.equal(tail.items[0]?.providerId, '40');
        assert.equal(tail.total, 41);
        assert.equal(calls.length, requests);
        assert.equal((await load(0)).total, 0);
    } finally {
        client.dispose();
    }
});

test('Stalker rejects incomplete or lossy category inventory before querying a group', async () => {
    for (const metadata of [
        { data: [{ id: 'FR' }], total_items: 2 },
        [{ id: Number.MAX_SAFE_INTEGER + 1 }],
        [{ id: 1.5 }],
    ]) {
        const { client, calls } = fixture({}, { metadata });
        try {
            await assert.rejects(
                client.catalog(
                    'movie',
                    '',
                    0,
                    '',
                    signal,
                    'provider',
                    selection('a', 'FR')
                ),
                /reliable category inventory/
            );
            assert.equal(calls.length, 1);
        } finally {
            client.dispose();
        }
    }
});

test('Stalker never accepts a malformed item or live genre ID through another field', async () => {
    for (const invalid of [
        { id: true, stream_id: 'other' },
        { id: Number.MAX_SAFE_INTEGER + 1, movie_id: 'other' },
        { tv_genre_id: ['EN'] },
    ]) {
        const { client } = fixture({ FR: [{ ...row('a', 'FR'), ...invalid }] });
        try {
            await assert.rejects(
                client.catalog(
                    'live',
                    '',
                    0,
                    '',
                    signal,
                    'provider',
                    selection('a', 'FR')
                ),
                /cannot safely combine/
            );
        } finally {
            client.dispose();
        }
    }
});

test('Stalker does not invent Recent timestamps from a placeholder or malformed value', async () => {
    for (const added of [0, '0', -1, true, '2025-02-31', 1e30]) {
        const { client } = fixture({
            FR: [{ ...row('a', 'FR'), added }],
            EN: [row('b', 'EN')],
        });
        try {
            await assert.rejects(
                client.catalog(
                    'movie',
                    '',
                    0,
                    '',
                    signal,
                    'recent',
                    selection('a', 'FR', 'EN')
                ),
                /cannot safely combine/
            );
        } finally {
            client.dispose();
        }
    }
});

test('Stalker collection deadline also covers a stalled inventory request', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let finish!: (value: unknown) => void;
    const metadata = new Promise((resolve) => {
        finish = resolve;
    });
    const { client, calls } = fixture({}, { metadata });
    try {
        const request = client.catalog(
            'movie',
            '',
            0,
            '',
            signal,
            'provider',
            selection('a', 'FR')
        );
        t.mock.timers.tick(20_000);
        finish(categories);
        await assert.rejects(request, /cannot safely combine/);
        assert.equal(calls.length, 1);
    } finally {
        client.dispose();
    }
});

test('Stalker merges valid dates and epoch units with exact fallback IDs', async () => {
    const { client } = fixture({
        FR: [
            { category_id: 'FR', movie_id: 0, added: '2024-01-03 00:00:00' },
            { category_id: 'FR', id: '007', added: '1704067200' },
        ],
        EN: [{ category_id: 'EN', stream_id: 7, added: 1704153600000 }],
    });
    try {
        const result = await client.catalog(
            'movie',
            '',
            0,
            '',
            signal,
            'recent',
            selection('a', 'FR', 'EN')
        );
        assert.deepEqual(
            result.items.map((item) => item.providerId),
            ['0', '7', '007']
        );
        assert.equal(result.items[0].addedAt, Date.UTC(2024, 0, 3));
    } finally {
        client.dispose();
    }
});
