import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
    createBrowsingProvider,
    type ProviderGateway,
} from '@iptvnator/tv/data-access';
import { identity, type Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-tv-source',
    provider: 'xtream',
    libraryId: 'stored-source',
    name: 'Synthetic source',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
    searchBrowsing: 'server',
};
const library = {
    url: 'https://library.test/api',
    instanceId: 'synthetic-instance',
    token: 'synthetic-token',
    originals: {},
    lastSync: 0,
};
const fixture = (t: TestContext) => {
    const requests: {
        url: URL;
        headers: Headers;
        signal?: AbortSignal | null;
    }[] = [];
    const original = globalThis.fetch;
    let capability = true,
        account = source.password,
        instance = library.instanceId;
    let revision = 1,
        fail = false;
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        requests.push({
            url,
            headers: new Headers(init?.headers),
            signal: init?.signal,
        });
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                storage: 'server',
                apiVersion: 1,
                instanceId: instance,
                auth: 'token',
                capabilities: capability ? ['xtream-catalogue-v1'] : [],
            });
        if (url.pathname.endsWith('/playlists/stored-source'))
            return Response.json({
                _id: 'stored-source',
                title: source.name,
                serverUrl: source.url,
                username: source.username,
                password: account,
            });
        if (fail) return new Response(null, { status: 503 });
        assert.ok(url.pathname.endsWith('/playlists/stored-source/catalog'));
        const page = Number(url.searchParams.get('page'));
        const kind = url.searchParams.get('kind');
        return Response.json({
            items: Array.from({ length: 40 }, (_, i) => ({
                [kind === 'series' ? 'series_id' : 'stream_id']:
                    40 * page + i + 1,
                name: 'Synthetic title ' + i,
                category_id: '7',
            })),
            total: 120,
            page,
            limit: 40,
            revision,
            categories: [{ id: '7', name: 'Synthetic category' }],
        });
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    return {
        requests,
        setCapability: (value: boolean) => {
            capability = value;
        },
        setAccount: (value: string) => {
            account = value;
        },
        setInstance: (value: string) => {
            instance = value;
        },
        setRevision: (value: number) => {
            revision = value;
        },
        setFail: (value: boolean) => {
            fail = value;
        },
    };
};
const gateway = (actions: string[]): ProviderGateway => ({
    clear() {
        /* stateless */
    },
    async request(_source, _route, params) {
        actions.push(String(params.action));
        if (params.action === 'get_vod_info')
            return {
                movie_data: { stream_id: 1, container_extension: 'mp4' },
                info: {},
            };
        if (params.action === 'get_vod_streams')
            return [
                {
                    stream_id: 1,
                    name: 'Synthetic local',
                    category_id: '7',
                    container_extension: 'mp4',
                },
            ];
        if (params.action === 'get_vod_categories')
            return [{ category_id: '7', category_name: 'Synthetic category' }];
        return {
            user_info: {
                auth: 1,
                status: 'Active',
                allowed_output_formats: ['m3u8'],
            },
        };
    },
});
test('server browsing uses exact stored source and bounded page, no caller credentials, native details/playback remain available', async (t) => {
    const f = fixture(t);
    const actions: string[] = [];
    const signal = new AbortController().signal;
    const provider = createBrowsingProvider(
        source,
        gateway(actions),
        { library },
        async () => undefined
    );
    try {
        const first = await provider.catalog(
            'movie',
            '7',
            0,
            'synthetic',
            signal,
            'title'
        );
        assert.equal(first.items.length, 40);
        assert.equal(first.items[0].id, identity(source, 'movie', '1'));
        assert.equal(first.items[0].categoryName, 'Synthetic category');
        assert.equal(provider.revision?.('movie'), 1);
        f.setRevision(2);
        const next = await provider.catalog(
            'movie',
            '7',
            1,
            'synthetic',
            signal,
            'title'
        );
        assert.equal(next.items[0].providerId, '41');
        assert.equal(provider.revision?.('movie'), 2);
        const catalogue = f.requests.filter((r) =>
            r.url.pathname.endsWith('/catalog')
        );
        assert.equal(catalogue.length, 2);
        for (const row of catalogue) {
            assert.equal(
                row.headers.get('authorization'),
                'Bearer synthetic-token'
            );
            assert.equal(
                row.headers.get('x-iptvnator-instance-id'),
                library.instanceId
            );
            assert.equal(row.url.searchParams.get('limit'), '40');
            assert.equal(row.url.searchParams.get('sort'), 'title');
            assert.equal(row.url.searchParams.get('category'), '7');
            assert.equal(row.url.searchParams.get('q'), 'synthetic');
            assert.doesNotMatch(
                row.url.href,
                /synthetic-user|synthetic-password/
            );
        }
        assert.deepEqual(actions, []);
        const stream = await provider.resolve(first.items[0], signal);
        assert.equal(
            new URL(stream.url).pathname,
            '/movie/synthetic-user/synthetic-password/1.mp4'
        );
        assert.deepEqual(actions, ['get_vod_info']);
    } finally {
        provider.dispose();
    }
});
test('no fallback when capability, account, instance or server page fails; local mode unchanged', async (t) => {
    const f = fixture(t);
    const actions: string[] = [];
    const signal = new AbortController().signal;
    const provider = createBrowsingProvider(
        source,
        gateway(actions),
        { library },
        async () => undefined
    );
    try {
        f.setCapability(false);
        await assert.rejects(
            provider.catalog('movie', '*', 0, '', signal),
            /Server browsing/
        );
        f.setCapability(true);
        f.setAccount('different');
        await assert.rejects(
            provider.catalog('movie', '*', 0, '', signal),
            /Server browsing/
        );
        f.setAccount(source.password);
        f.setInstance('replacement');
        await assert.rejects(
            provider.catalog('movie', '*', 0, '', signal),
            /Server browsing/
        );
        f.setInstance(library.instanceId);
        f.setFail(true);
        await assert.rejects(
            provider.catalog('movie', '*', 0, '', signal),
            /Server browsing/
        );
        assert.deepEqual(actions, []);
        assert.equal(
            f.requests.filter((r) => r.url.pathname.endsWith('/catalog'))
                .length,
            1
        );
    } finally {
        provider.dispose();
    }
    const direct = createBrowsingProvider(
        { ...source, searchBrowsing: 'tv' },
        gateway(actions),
        { library },
        async () => undefined
    );
    try {
        const local = await direct.catalog('movie', '', 0, '', signal);
        assert.equal(local.items[0].title, 'Synthetic local');
        assert.ok(actions.includes('get_vod_streams'));
    } finally {
        direct.dispose();
    }
});

test('cancelled catalogue page cannot update the revision or replace a newer query', async (t) => {
    const f = fixture(t);
    const fetchFixture = globalThis.fetch;
    let release!: () => void;
    let issued!: () => void;
    const held = new Promise<void>((r) => {
        release = r;
    });
    const began = new Promise<void>((r) => {
        issued = r;
    });
    globalThis.fetch = async (input, init) => {
        const response = await fetchFixture(input, init);
        if (new URL(String(input)).searchParams.get('q') === 'held') {
            issued();
            await held;
        }
        return response;
    };
    const provider = createBrowsingProvider(
        source,
        gateway([]),
        { library },
        async () => undefined
    );
    try {
        const abort = new AbortController();
        const old = provider.catalog('movie', '', 0, 'held', abort.signal);
        await began;
        abort.abort();
        f.setRevision(2);
        await provider.catalog(
            'movie',
            '',
            0,
            'new query',
            new AbortController().signal
        );
        release();
        await assert.rejects(old);
        assert.equal(provider.revision?.('movie'), 2);
        assert.equal(
            f.requests.find((r) => r.url.searchParams.get('q') === 'held')
                ?.signal?.aborted,
            true
        );
    } finally {
        release();
        provider.dispose();
    }
});
