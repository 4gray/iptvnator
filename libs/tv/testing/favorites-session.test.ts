import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    FavoriteM3uCatalogs,
    mergeLibrary,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    favoriteSourceContext,
    initialData,
    type Source,
} from '@iptvnator/tv/util';

const portal: Source = {
    id: 'synthetic-portal',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    full: false,
};
const address = {
    instanceId: 'synthetic-server',
    scope: 'shared' as const,
    sourceId: 'synthetic-source',
    sourceIncarnation: 'generation',
    content: {
        provider: 'stalker' as const,
        kind: 'series' as const,
        mode: 'embedded' as const,
        id: '1042',
    },
};

test('a resumed shared Stalker episode verifies its parent and refreshes its command', async () => {
    let available = true;
    let command = 'https://media.example/first';
    const sent: string[] = [];
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'create_link') {
            sent.push(String(params.cmd));
            return { js: { cmd: String(params.cmd) } };
        }
        return {
            js: {
                total_items: available ? 1 : 0,
                data: available
                    ? [
                          {
                              id: '1042',
                              series: [1],
                              name: 'Synthetic series',
                              cmd: command,
                          },
                      ]
                    : [],
            },
        };
    };
    const first = createProvider(portal, transport, async () => undefined);
    const parent = resolveFavoriteMedia(portal, address, {
        title: 'Synthetic series',
        episodes: [1],
    });
    assert(parent);
    const signal = new AbortController().signal;
    const [episode] = await first.episodes(parent, signal);
    assert(episode?.parentSeries?.raw.sharedReference);
    const saved = structuredClone(episode);
    first.dispose();
    command = 'https://media.example/current';
    const second = createProvider(portal, transport, async () => undefined);
    assert.equal((await second.resolve(saved, signal)).url, command);
    assert.deepEqual(sent, [command]);
    second.dispose();
    available = false;
    const third = createProvider(portal, transport, async () => undefined);
    await assert.rejects(third.resolve(saved, signal), /unavailable/);
    assert.deepEqual(sent, [command]);
    third.dispose();
});

test('Stalker favorite lookup uses the same all-items wildcard as Live', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js: {
            total_items: params.genre === '*' ? 1 : 0,
            data:
                params.genre === '*'
                    ? [
                          {
                              id: '42',
                              cmd: 'https://media.example/live',
                              use_http_tmp_link: 0,
                              wowza_tmp_link: 0,
                          },
                      ]
                    : [],
        },
    });
    const provider = createProvider(portal, transport, async () => undefined);
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    assert.equal(
        (await provider.resolve(item, new AbortController().signal)).url,
        'https://media.example/live'
    );
});

test('an incomplete M3U row cannot replace a successfully indexed playlist', async () => {
    const source: Source = {
        ...portal,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const transport = new ProviderTransport('https://backend.example');
    let items: Record<string, unknown>[] = [
        { name: 'Synthetic channel', url: 'https://media.example/live' },
    ];
    transport.request = async () => ({ playlist: { items } });
    const catalogs = new FavoriteM3uCatalogs();
    const signal = new AbortController().signal;
    const first = await catalogs.index(source, transport, signal, false);
    items = [{ name: 'Synthetic truncated channel' }];
    await assert.rejects(
        catalogs.index(source, transport, signal, true),
        /Incomplete playlist row/
    );
    assert.equal(await catalogs.index(source, transport, signal, false), first);
});

for (const id of ['constructor', '__proto__', 'toString'])
    test(`library IDs named ${id} read only persisted favorite contexts`, () => {
        const source = { ...portal, libraryId: id };
        const library = {
            url: 'https://library.example',
            token: '',
            instanceId: 'synthetic-server',
            originals: {},
            lastSync: 0,
        };
        const data = { ...initialData(), sources: [source], library };
        const next = mergeLibrary(data, library, [source]);
        assert.equal(favoriteSourceContext(next, id), undefined);
        assert.doesNotThrow(() => structuredClone(next));
    });
