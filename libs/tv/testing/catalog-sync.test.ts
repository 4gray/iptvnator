import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
    DEVICE_SERVICE_UNAVAILABLE,
    exceedsSizeLimit,
    failureOf,
    InvalidCatalogError,
    ProviderRequestError,
    ProviderUnavailableError,
    ResidentLists,
    XtreamAccountError,
} from '@iptvnator/tv/data-access';
import {
    lastUpdatedLabel,
    syncStatusLabel,
    type CatalogFailureReason,
    type Kind,
    type Source,
} from '@iptvnator/tv/util';
import {
    first,
    held,
    lists,
    MemoryStore,
    movie,
    NOW,
    OLD,
    provider,
    settle,
    source,
} from './catalog-fixtures';

type Client = ReturnType<typeof provider>['client'];
const sync = (client: Client, kind: Kind) => client.sync?.(kind);
const status = (client: Client) => {
    const value = client.sync?.('movie');
    return value ? syncStatusLabel(value) : '';
};
const update = (client: Client) =>
    client.update?.('movie') ?? Promise.resolve(false);
const watch = (client: Client, listener: () => void) =>
    client.watch?.(listener) ?? (() => undefined);

test('a first download is Downloading, then the list it saved is up to date', async () => {
    const store = new MemoryStore();
    const pending = held();
    const { client } = provider(store, pending.list);
    const states: string[] = [];
    const stop = watch(client, () =>
        states.push(sync(client, 'movie')?.state ?? 'none')
    );
    assert.equal(sync(client, 'movie'), undefined, 'nothing before a page');
    const page = first(client);
    await settle();
    assert.equal(sync(client, 'movie')?.state, 'loading');
    pending.release([movie('Fresh', 1)]);
    await page;
    await settle();
    assert.deepEqual(sync(client, 'movie'), {
        savedAt: NOW,
        state: 'current',
        failure: undefined,
        saved: true,
    });
    assert.equal(states[0], 'loading');
    assert.equal(states[states.length - 1], 'current');
    stop();
    client.dispose();
});

test('an old stored list is Updating, then a ready list that Update now shows without another download', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Old', 1)], savedAt: OLD });
    const pending = held();
    const { client, calls } = provider(store, pending.list);
    assert.equal((await first(client)).items[0].title, 'Old');
    assert.equal(sync(client, 'movie')?.state, 'updating');
    assert.equal(sync(client, 'movie')?.savedAt, OLD);
    await settle();
    const written = store.written();
    pending.release([movie('New', 2)]);
    await written;
    assert.equal(sync(client, 'movie')?.state, 'ready');
    assert.equal(await update(client), true);
    assert.deepEqual(sync(client, 'movie'), {
        savedAt: NOW,
        state: 'current',
        failure: undefined,
        saved: true,
    });
    assert.equal((await first(client)).items[0].title, 'New');
    assert.equal(lists(calls).length, 1);
    client.dispose();
});

test('a failed update names its reason, keeps the list across a reconnect and clears after Update now', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Stored', 1)], savedAt: OLD });
    let failing = true;
    const download = async () => {
        if (failing) throw new ProviderRequestError(503, true);
        return [movie('Fresh', 2)];
    };
    const resident = new ResidentLists();
    const one = provider(store, download, resident);
    await first(one.client);
    await settle();
    assert.deepEqual(sync(one.client, 'movie'), {
        savedAt: OLD,
        state: 'failed',
        failure: { reason: 'provider', status: 503, at: NOW },
        saved: true,
    });
    assert.equal(status(one.client), 'Update failed: provider error 503');
    one.client.dispose();
    // A reconnect creates the next provider for the same source.
    const two = provider(store, download, resident);
    assert.equal(sync(two.client, 'movie')?.state, 'failed');
    failing = false;
    assert.equal(await update(two.client), true);
    assert.deepEqual(sync(two.client, 'movie'), {
        savedAt: NOW,
        state: 'current',
        failure: undefined,
        saved: true,
    });
    assert.equal((await first(two.client)).items[0].title, 'Fresh');
    two.client.dispose();
});

test('Update now joins the refresh already running', async () => {
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Old', 1)], savedAt: OLD });
    const pending = held();
    const { client, calls } = provider(store, pending.list);
    await first(client);
    await settle();
    const updating = update(client);
    await settle();
    pending.release([movie('New', 2)]);
    assert.equal(await updating, true);
    assert.equal(lists(calls).length, 1, 'one download for both');
    assert.equal((await first(client)).items[0].title, 'New');
    client.dispose();
});

test('Update now retries a first download that failed', async () => {
    const store = new MemoryStore();
    let failing = true;
    const { client } = provider(store, async () => {
        if (failing) throw new TypeError('Failed to fetch');
        return [movie('Later', 1)];
    });
    await assert.rejects(first(client));
    assert.deepEqual(sync(client, 'movie'), {
        savedAt: 0,
        state: 'failed',
        failure: { reason: 'unreachable', at: NOW },
        saved: false,
    });
    failing = false;
    assert.equal(await update(client), true);
    assert.equal(sync(client, 'movie')?.state, 'current');
    assert.equal((await first(client)).items[0].title, 'Later');
    client.dispose();
});

test('a list that did not fit on the TV says it is not saved, also after a reconnect', async () => {
    const store = new MemoryStore();
    store.full = true;
    const resident = new ResidentLists();
    const download = async () => [movie('Large', 1)];
    const { client } = provider(store, download, resident);
    await first(client);
    await settle();
    assert.equal(sync(client, 'movie')?.saved, false);
    assert.equal(status(client), 'Not saved on this TV');
    client.dispose();
    // The next provider for the source reuses the list held in memory.
    const again = provider(store, download, resident);
    await first(again.client);
    assert.equal(status(again.client), 'Not saved on this TV');
    assert.equal(store.writes.length, 0);
    again.client.dispose();
});

test('opening another source frees the lists of the one before, even while its provider is still referenced', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const store = new MemoryStore();
    store.full = true;
    const resident = new ResidentLists();
    const before = provider(
        store,
        async () => [movie('First source film', 1)],
        resident
    );
    // Only a weak reference to the shown row stays here.
    const shown = async () =>
        new WeakRef((await first(before.client)).items[0].raw as object);
    const row = await shown();
    before.client.dispose();
    const next = provider(store, async () => [], resident, {
        ...source,
        id: 'next',
        name: 'Next',
    });
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    assert.equal(row.deref(), undefined, 'the earlier list is freed');
    assert.ok(before.client, 'the earlier provider is still referenced');
    next.client.dispose();
});
test('an M3U playlist reports one list for TV and Movies, none for Series or a server library', async () => {
    const store = new MemoryStore();
    const playlist: Source = {
        id: 'playlist',
        provider: 'm3u',
        name: 'Playlist',
        url: 'https://playlist.invalid/list.m3u',
    };
    const { client } = provider(
        store,
        async () => ({
            playlist: {
                items: [{ name: 'Film', url: 'https://media.invalid/a.mp4' }],
            },
        }),
        new ResidentLists(),
        playlist
    );
    await client.connect(new AbortController().signal);
    await settle();
    assert.equal(sync(client, 'live')?.state, 'current');
    assert.equal(sync(client, 'movie')?.savedAt, NOW);
    assert.equal(sync(client, 'series'), undefined);
    client.dispose();
    const library = provider(store, async () => ({}), new ResidentLists(), {
        ...playlist,
        id: 'library',
        m3uItems: [],
    });
    assert.equal(sync(library.client, 'live'), undefined);
    library.client.dispose();
});

test('failures map to the reason a viewer can act on', () => {
    const cases: [unknown, CatalogFailureReason][] = [
        [new ProviderRequestError(504), 'timeout'],
        [
            new ProviderRequestError(502, true, false, false, 'ETIMEDOUT'),
            'timeout',
        ],
        [new ProviderRequestError(403, true), 'refused'],
        [
            new ProviderRequestError(502, true, false, false, 'ENOTFOUND'),
            'unreachable',
        ],
        [
            new ProviderRequestError(502, true, false, false, 'NETWORK'),
            'unreachable',
        ],
        [new ProviderRequestError(503, true), 'provider'],
        [new ProviderRequestError(500), 'server'],
        [new InvalidCatalogError(), 'invalid'],
        [new XtreamAccountError('expired'), 'refused'],
        [new ProviderUnavailableError(DEVICE_SERVICE_UNAVAILABLE), 'service'],
        [new TypeError('Failed to fetch'), 'unreachable'],
        [Object.assign(new Error('late'), { name: 'AbortError' }), 'timeout'],
    ];
    for (const [error, reason] of cases)
        assert.equal(failureOf(error, 0).reason, reason, String(error));
});

test('a save for a source the TV left gives up its rows; a reconnect keeps saving', async () => {
    const store = new MemoryStore();
    const resident = new ResidentLists();
    const download = async () => [movie('Saved film', 1)];
    const before = provider(store, download, resident);
    await first(before.client);
    await settle();
    const abandoned = store.abandoned;
    assert.ok(abandoned, 'the save can learn that the source changed');
    assert.equal(abandoned.aborted, false);
    before.client.dispose();
    const again = provider(store, download, resident);
    assert.equal(
        abandoned.aborted,
        false,
        'a reconnect to the source keeps saving'
    );
    again.client.dispose();
    const next = provider(store, async () => [], resident, {
        ...source,
        id: 'next',
        name: 'Next',
    });
    assert.equal(abandoned.aborted, true, 'another source took over');
    next.client.dispose();
    const back = provider(store, download, resident);
    assert.equal(
        abandoned.aborted,
        true,
        'returning to the source later does not revive the old save'
    );
    back.client.dispose();
});
test('a list refused for its size is not downloaded again until Update now', async () => {
    const store = new MemoryStore();
    const { client, calls } = provider(store, async () => {
        throw new ProviderRequestError(
            413,
            false,
            false,
            false,
            'PROVIDER_RESPONSE_TOO_LARGE'
        );
    });
    // Home, Movies, Home again and another category each ask for the list.
    for (let ask = 0; ask < 4; ask++)
        await assert.rejects(first(client), (error: unknown) =>
            exceedsSizeLimit(error)
        );
    assert.equal(lists(calls).length, 1, 'one download for all of them');
    assert.equal(sync(client, 'movie')?.failure?.reason, 'too-large');
    assert.equal(await update(client), false);
    assert.equal(lists(calls).length, 2, 'Update now tries once more');
    client.dispose();
});
test('a size refusal stays one while the TV reports itself offline', (t) => {
    const nav = globalThis.navigator as { onLine?: boolean };
    Object.defineProperty(nav, 'onLine', { configurable: true, value: false });
    t.after(() => {
        delete nav.onLine;
    });
    const refusal = new ProviderRequestError(
        413,
        false,
        false,
        false,
        'PROVIDER_RESPONSE_TOO_LARGE'
    );
    assert.equal(failureOf(refusal, 0).reason, 'offline');
    assert.equal(exceedsSizeLimit(refusal), true, 'retrying still cannot help');
});
test('header labels name the day, the state and a short reason', () => {
    const now = new Date(2026, 0, 10, 20).getTime();
    const time = (at: number) =>
        new Date(at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
        });
    const today = new Date(2026, 0, 10, 0, 5).getTime();
    const yesterday = new Date(2026, 0, 9, 23, 59).getTime();
    const older = new Date(2026, 0, 2, 8).getTime();
    assert.equal(lastUpdatedLabel(0, now), 'Not downloaded yet');
    assert.equal(
        lastUpdatedLabel(today, now),
        `Last updated today, ${time(today)}`
    );
    assert.equal(
        lastUpdatedLabel(yesterday, now),
        `Last updated yesterday, ${time(yesterday)}`
    );
    assert.doesNotMatch(lastUpdatedLabel(older, now), /today|yesterday/);
    const failed = (reason: CatalogFailureReason, status?: number) =>
        syncStatusLabel({
            savedAt: 1,
            state: 'failed',
            saved: true,
            failure: { reason, status, at: 1 },
        });
    assert.equal(failed('timeout', 504), 'Update failed: took too long');
    assert.equal(failed('offline'), 'Update failed: TV is offline');
    assert.equal(failed('server', 502), 'Update failed: server error 502');
    const state = (value: 'loading' | 'updating' | 'ready' | 'current') =>
        syncStatusLabel({ savedAt: 1, state: value, saved: true });
    assert.equal(state('loading'), 'Downloading…');
    assert.equal(state('updating'), 'Updating…');
    assert.equal(state('ready'), 'New list ready');
    assert.equal(state('current'), 'Up to date');
});
