import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CATALOG_REFRESH_MS,
    catalogFingerprint,
    ProviderRequestError,
    pruneCatalogs,
    ResidentLists,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';
import {
    first,
    lists,
    MemoryStore,
    movie,
    NOW,
    provider,
    settle,
    source,
} from './catalog-fixtures';

for (const [label, savedAt] of [
    ['more than six hours ago', NOW - CATALOG_REFRESH_MS - 1],
    ['after a TV clock moved back', NOW + 60 * 60 * 1000],
] as const)
    test(`a list stored ${label} opens at once and a refresh replaces it at the next first page`, async () => {
        const store = new MemoryStore();
        const old = Array.from({ length: 70 }, (_, i) => movie(`Old ${i}`, i));
        store.save('vod', { rows: old, savedAt });
        const { client, calls } = provider(store, async () => [
            movie('Refreshed', 500),
        ]);
        const written = store.written();
        const opened = await first(client);
        assert.equal(opened.items[0].title, 'Old 69');
        const revision = client.revision?.('movie');
        await written;
        assert.deepEqual(store.writes[0], {
            rows: [movie('Refreshed', 500)],
            savedAt: NOW,
        });
        const appended = await first(client, 1);
        assert.equal(appended.total, 70, 'a later page keeps its list');
        assert.equal(client.revision?.('movie'), revision);
        const reopened = await first(client);
        assert.deepEqual(
            reopened.items.map((m) => m.title),
            ['Refreshed']
        );
        assert.notEqual(client.revision?.('movie'), revision);
        assert.equal(lists(calls).length, 1);
        client.dispose();
    });

test('a recent stored list is not downloaded again, also by the next provider for the source', async () => {
    const store = new MemoryStore();
    store.save('vod', {
        rows: [movie('Stored', 1)],
        savedAt: NOW - CATALOG_REFRESH_MS + 60000,
    });
    const download = async () => [movie('Downloaded', 2)];
    const resident = new ResidentLists();
    const one = provider(store, download, resident);
    assert.equal((await first(one.client)).items[0].title, 'Stored');
    one.client.dispose();
    const two = provider(store, download, resident);
    assert.equal((await first(two.client)).items[0].title, 'Stored');
    await settle();
    assert.equal(store.reads, 1, 'returning to the app reads nothing again');
    assert.deepEqual(lists([...one.calls, ...two.calls]), []);
    two.client.dispose();
});

test('a failed refresh keeps the stored list without retrying in that session', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: 0 });
    const { client, calls } = provider(store, async () => {
        throw new Error('provider unavailable');
    });
    assert.equal((await first(client)).items[0].title, 'Stored');
    await settle();
    assert.equal((await first(client)).items[0].title, 'Stored');
    await settle();
    assert.equal(lists(calls).length, 1);
    assert.equal(store.writes.length, 0);
    client.dispose();
});

test('a list download outlives the screens that asked for it until the provider closes', async () => {
    const store = new MemoryStore();
    let release!: (rows: unknown) => void;
    const signals: AbortSignal[] = [];
    const { client, calls } = provider(store, (signal) => {
        signals.push(signal);
        return new Promise((resolve) => (release = resolve));
    });
    // Home asks first, then the user opens Movies while the list still loads.
    const home = new AbortController();
    const left = client.catalog('movie', '', 0, '', home.signal);
    await settle();
    home.abort();
    await assert.rejects(left, { name: 'AbortError' });
    assert.equal(signals[0].aborted, false, 'the download goes on');
    const movies = first(client);
    release([movie('Shared', 1)]);
    assert.equal((await movies).items[0].title, 'Shared');
    assert.equal(lists(calls).length, 1, 'Movies joined the first download');
    assert.equal(store.writes.length, 1);

    const closing = provider(new MemoryStore(), (signal) => {
        signals.push(signal);
        return new Promise(() => undefined);
    });
    const waiting = first(closing.client).catch((error) => error);
    await settle();
    closing.client.dispose();
    assert.equal(signals[signals.length - 1].aborted, true);
    assert.equal((await waiting).name, 'AbortError');
    client.dispose();
});

test('disposing the provider stops a background refresh before it is saved', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: 0 });
    let signal!: AbortSignal;
    const { client } = provider(store, (s) => {
        signal = s;
        return new Promise(() => undefined);
    });
    await first(client);
    await settle();
    client.dispose();
    assert.equal(signal.aborted, true);
    assert.equal(store.writes.length, 0);
});

test('stored lists follow the account: credentials change the key, a new name does not', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: NOW });
    const renamed = provider(
        store,
        async () => [movie('Downloaded', 2)],
        new ResidentLists(),
        { ...source, name: 'Renamed' }
    );
    assert.equal((await first(renamed.client)).items[0].title, 'Stored');
    const changed = provider(
        store,
        async () => [movie('Downloaded', 2)],
        new ResidentLists(),
        { ...source, password: 'changed' }
    );
    assert.equal((await first(changed.client)).items[0].title, 'Downloaded');
    renamed.client.dispose();
    changed.client.dispose();
});

test('pruning keeps stored lists only for present sources and drops the removed one from memory', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: NOW });
    const resident = new ResidentLists();
    const cache = { store, resident, now: () => NOW };
    const one = provider(store, async () => [], resident);
    await first(one.client);
    one.client.dispose();
    const m3u: Source = {
        id: 'm3u',
        provider: 'm3u',
        name: 'M',
        url: 'https://playlist.invalid/a.m3u',
    };
    await pruneCatalogs(cache, [
        m3u,
        { ...m3u, id: 'library', m3uItems: [] },
        { ...source, id: 'portal', provider: 'stalker' },
    ]);
    assert.deepEqual(
        [...(store.pruned ?? new Map())],
        [['m3u', catalogFingerprint(m3u)]]
    );
    const two = provider(store, async () => [], resident);
    await first(two.client);
    assert.equal(store.reads, 2, 'the removed source is not kept in memory');
    two.client.dispose();
});

test('an error reply instead of a list fails the download and never replaces a stored list', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: 0 });
    const refused = provider(store, async () => ({ user_info: { auth: 0 } }));
    assert.equal((await first(refused.client)).items[0].title, 'Stored');
    await settle();
    assert.equal((await first(refused.client)).items[0].title, 'Stored');
    assert.equal(store.writes.length, 0, 'the refresh kept the stored list');
    refused.client.dispose();

    const empty = new MemoryStore();
    const busy = provider(empty, async () => '<html>Busy</html>');
    await assert.rejects(first(busy.client), /valid catalog/);
    busy.client.dispose();
    const playlist = provider(
        empty,
        async () => ({ playlist: {} }),
        new ResidentLists(),
        { id: 'list', provider: 'm3u', name: 'L', url: 'https://list.invalid' }
    );
    await assert.rejects(
        playlist.client.connect(new AbortController().signal),
        /valid catalog/
    );
    playlist.client.dispose();
    assert.equal(empty.writes.length, 0, 'nothing was stored as an empty list');
});

test('opening another source, of any provider, drops the earlier lists from memory', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: NOW });
    const resident = new ResidentLists();
    const one = provider(store, async () => [], resident);
    await first(one.client);
    one.client.dispose();
    provider(store, async () => [], resident, {
        ...source,
        id: 'portal',
        provider: 'stalker',
    }).client.dispose();
    const two = provider(store, async () => [], resident);
    await first(two.client);
    assert.equal(store.reads, 2, 'the Stalker source released the lists');
    two.client.dispose();
});

test('an M3U playlist connects from its stored copy without parsing it again', async () => {
    const store = new MemoryStore();
    const playlist: Source = {
        id: 'playlist',
        provider: 'm3u',
        name: 'Playlist',
        url: 'https://playlist.invalid/list.m3u',
    };
    store.save(
        'playlist',
        {
            rows: [
                { name: 'Stored film', url: 'https://media.invalid/film.mp4' },
            ],
            savedAt: NOW,
        },
        playlist
    );
    const { client, calls } = provider(
        store,
        async () => ({ playlist: { items: [] } }),
        new ResidentLists(),
        playlist
    );
    await client.connect(new AbortController().signal);
    assert.equal((await first(client)).items[0].title, 'Stored film');
    assert.deepEqual(lists(calls), []);
    client.dispose();
});

test('M3U category inventory adopts a background refresh without first opening the grid', async () => {
    const store = new MemoryStore();
    const playlist: Source = {
        id: 'm3u-refresh',
        provider: 'm3u',
        name: 'Synthetic playlist',
        url: 'https://playlist.invalid/list.m3u',
    };
    const row = (title: string) => ({
        name: 'Synthetic entry',
        url: 'https://media.invalid/entry.mp4',
        group: { title },
    });
    store.save('playlist', { rows: [row('Old group')], savedAt: 0 }, playlist);
    const { client, calls } = provider(
        store,
        async () => ({ playlist: { items: [row('New group')] } }),
        new ResidentLists(),
        playlist
    );
    const signal = new AbortController().signal;
    try {
        const written = store.written();
        await client.connect(signal);
        await written;
        assert.equal(client.sync?.('live')?.state, 'ready');
        assert.deepEqual(await client.catalogCategories!('live', signal), [
            { id: 'New group', name: 'New group' },
        ]);
        assert.equal(client.revision?.('movie'), NOW);
        assert.equal((await first(client)).items[0].category, 'New group');
        assert.deepEqual(calls, ['parse']);
    } finally {
        client.dispose();
    }
});

test('a stored list still opens when the provider fails its categories, with the ones it answered last', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: NOW });
    let failing = false;
    const categories = async () => {
        if (failing)
            throw new ProviderRequestError(
                502,
                true,
                false,
                false,
                'ECONNREFUSED'
            );
        return [{ category_id: '1', category_name: 'Drama' }];
    };
    const resident = new ResidentLists();
    const one = provider(
        store,
        async () => [],
        resident,
        source,
        () => NOW,
        categories
    );
    assert.deepEqual((await first(one.client)).categories, [
        { id: '1', name: 'Drama' },
    ]);
    one.client.dispose();
    failing = true;
    // A reconnect creates the next provider for the same source.
    const two = provider(
        store,
        async () => [],
        resident,
        source,
        () => NOW,
        categories
    );
    const page = await first(two.client);
    assert.equal(page.items[0].title, 'Stored');
    assert.equal(page.items[0].categoryName, 'Drama');
    assert.deepEqual(page.categories, [{ id: '1', name: 'Drama' }]);
    two.client.dispose();
    const cold = provider(
        store,
        async () => [],
        new ResidentLists(),
        source,
        () => NOW,
        categories
    );
    const unlabelled = await first(cold.client);
    assert.equal(unlabelled.items[0].title, 'Stored');
    assert.deepEqual(unlabelled.categories, []);
    cold.client.dispose();
});
