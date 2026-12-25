import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
    createBrowsingProvider,
    type ProviderGateway,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source = {
    id: 'synthetic-source',
    libraryId: 'stored-source',
    name: 'Synthetic source',
    provider: 'xtream',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
    searchBrowsing: 'server',
} satisfies Source;
const library = {
    url: 'https://library.test/api',
    token: 'synthetic-token',
    instanceId: 'instance',
    originals: {},
    lastSync: 0,
};
const signal = () => new AbortController().signal;
function gate() {
    let release!: () => void;
    const pending = new Promise<void>((r) => {
        release = r;
    });
    return { pending, release };
}

function fixture(t: TestContext) {
    const original = globalThis.fetch;
    const requests: { url: URL; signal?: AbortSignal | null }[] = [];
    const held = new Map<string, ReturnType<typeof gate>>();
    let revision = 1;
    let stale = false;
    const etag = '"synthetic-generation"';
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                storage: 'server',
                apiVersion: 1,
                instanceId: library.instanceId,
                auth: 'token',
                capabilities: ['xtream-catalogue-v1'],
            });
        if (url.pathname.endsWith('/playlists/stored-source'))
            return Response.json(
                {
                    _id: source.libraryId,
                    title: source.name,
                    serverUrl: source.url,
                    username: source.username,
                    password: source.password,
                },
                { headers: { ETag: etag } }
            );
        assert.ok(url.pathname.endsWith('/catalog'));
        assert.equal(new Headers(init?.headers).get('if-match'), etag);
        requests.push({ url, signal: init?.signal });
        const kind = url.searchParams.get('kind') ?? '';
        const refresh = url.searchParams.get('refresh') === '1';
        if (refresh && !stale) revision++;
        const captured = revision;
        const wait = held.get(
            refresh ? kind : (url.searchParams.get('q') ?? '')
        );
        if (wait) {
            await new Promise<void>((resolve, reject) => {
                const abort = () => reject(new Error('aborted'));
                init?.signal?.addEventListener('abort', abort);
                void wait.pending
                    .then(resolve)
                    .finally(() =>
                        init?.signal?.removeEventListener('abort', abort)
                    );
            });
        }
        return Response.json({
            items: [
                {
                    [kind === 'series' ? 'series_id' : 'stream_id']: captured,
                    name: 'Title ' + captured,
                },
            ],
            page: Number(url.searchParams.get('page')),
            limit: 40,
            total: 100,
            revision: captured,
            sourceEtag: etag,
            categories: [],
            ...(stale ? { stale: true } : {}),
        });
    };
    t.after(() => {
        held.forEach((wait) => wait.release());
        globalThis.fetch = original;
    });
    const gateway: ProviderGateway = {
        clear() {
            /* no registration */
        },
        async request() {
            throw new Error('Must not download local titles');
        },
    };
    const provider = createBrowsingProvider(
        source,
        gateway,
        { library },
        async () => undefined
    );
    return {
        provider,
        requests,
        held,
        fail: () => {
            stale = true;
        },
    };
}
async function until(predicate: () => boolean) {
    for (let i = 0; i < 30 && !predicate(); i++)
        await new Promise((r) => setTimeout(r, 1));
    assert.ok(predicate(), 'expected request did not start');
}

test('server Update now is explicit, coalesces one kind and adopts only successful refreshed pages', async (t) => {
    const f = fixture(t);
    const p = f.provider;
    try {
        const first = await p.catalog('movie', '', 0, 'original', signal());
        assert.equal(first.items[0].title, 'Title 1');
        assert.ok(p.update, 'server provider offers Update now');
        assert.ok(p.sync?.('movie'));
        const hold = gate();
        f.held.set('movie', hold);
        const update = p.update('movie');
        assert.equal(p.update('movie'), update);
        assert.equal(p.sync?.('movie')?.state, 'updating');
        await until(() =>
            f.requests.some((r) => r.url.searchParams.get('refresh') === '1')
        );
        const forced = f.requests.at(-1)!.url.searchParams;
        assert.equal(forced.get('page'), '0');
        assert.equal(forced.get('q'), '');
        assert.equal(forced.get('category'), '');
        assert.equal(forced.get('limit'), '40');
        hold.release();
        assert.equal(await update, true);
        assert.equal(p.sync?.('movie')?.state, 'current');
        assert.equal(p.revision?.('movie'), 2);
        const current = await p.catalog(
            'movie',
            '7',
            0,
            'replacement',
            signal(),
            'title'
        );
        assert.equal(current.items[0].title, 'Title 2');
        assert.equal(
            f.requests.at(-1)?.url.searchParams.get('q'),
            'replacement'
        );
        assert.equal(f.requests.at(-1)?.url.searchParams.has('refresh'), false);
        assert.equal(
            f.requests.filter((r) => r.url.searchParams.has('refresh')).length,
            1
        );
        f.fail();
        assert.equal(await p.update('movie'), false);
        assert.equal(p.sync?.('movie')?.state, 'failed');
        assert.equal(p.revision?.('movie'), 2);
        // An expired index with an unreachable provider still browses.
        const kept = await p.catalog('movie', '', 0, 'kept', signal());
        assert.equal(kept.items[0].title, 'Title 2');
    } finally {
        p.dispose();
    }
});

test('disposing server provider aborts two active explicit refreshes and never sends the queued third', async (t) => {
    const f = fixture(t);
    const p = f.provider;
    for (const kind of ['movie', 'series', 'live']) f.held.set(kind, gate());
    assert.ok(p.update);
    const pending = [p.update('movie'), p.update('series'), p.update('live')];
    await until(() => f.requests.length === 2);
    p.dispose();
    assert.deepEqual(await Promise.all(pending), [false, false, false]);
    assert.equal(f.requests.length, 2);
    assert.ok(f.requests.every((r) => r.signal?.aborted));
});

test('an old filtered page completing after explicit refresh cannot publish an older index revision', async (t) => {
    const f = fixture(t);
    const p = f.provider;
    try {
        await p.catalog('movie', '', 0, 'start', signal());
        const hold = gate();
        f.held.set('held-query', hold);
        const old = p.catalog('movie', '', 1, 'held-query', signal());
        await until(() =>
            f.requests.some((r) => r.url.searchParams.get('q') === 'held-query')
        );
        assert.ok(p.update);
        assert.equal(await p.update('movie'), true);
        const revision = p.revision?.('movie');
        hold.release();
        await assert.rejects(old, /changed/);
        assert.equal(p.revision?.('movie'), revision);
        const latest = await p.catalog('movie', '', 0, 'new-query', signal());
        assert.equal(latest.items[0].title, 'Title 2');
    } finally {
        p.dispose();
    }
});
