import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    commitFavoriteResult,
    favoriteDecisions,
    favoriteItems,
    findLocalM3uFavorite,
    ProviderTransport,
    resolveFavoriteEntries,
    sameFavorite,
    mergeFavoriteSource,
    queueFavorite,
    pendingFavorites,
    resolveFavoriteMedia,
    restoreLocalFavoriteEdits,
    resolveFavoriteConflict,
    ServerFavorites,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

test('a source response that predates a refusal cannot restore offline access', async (t) => {
    const instanceId = 'synthetic-instance';
    const signal = new AbortController().signal;
    const context = {
        sourceId: 'source',
        sourceIncarnation: 'first',
        provider: 'xtream',
    };
    let respond!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
        respond = resolve;
    });
    let requests = 0;
    t.mock.method(globalThis, 'fetch', (input: string) => {
        if (input.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId,
                capabilities: ['favorites-v1'],
            });
        requests++;
        if (requests === 1) return pending;
        if (requests === 2) return new Response(null, { status: 401 });
        return Response.json(context);
    });
    const saved: boolean[] = [];
    const server = new ServerFavorites(
        'https://library.example',
        'synthetic',
        instanceId,
        {
            refused: false,
            save: async (refused) => {
                saved.push(refused);
            },
        }
    );
    const old = server.context(context.sourceId, signal);
    await assert.rejects(server.context(context.sourceId, signal), /denied/);
    await server.verify(signal);
    respond(Response.json(context));
    await old;
    assert.equal(server.canQueueOffline, false);
    assert.deepEqual(saved, [true]);
    await server.context(context.sourceId, signal);
    assert.equal(server.canQueueOffline, true);
    assert.deepEqual(saved, [true, false]);
});

function fixture(content: FavoriteAddress['content']) {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'shared-source',
        name: 'Synthetic source',
        url: 'https://portal.example',
        provider: content.provider,
    };
    const context = {
        sourceId: 'shared-source',
        sourceIncarnation: 'generation',
        provider: content.provider,
    };
    const address: FavoriteAddress = {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content,
    };
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'synthetic-consent',
        favoritesDeviceId: 'synthetic-tv',
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    return { source, context, address, data, key: favoriteAddressKey(address) };
}

test('leaving shared mode applies each queued Xtream edit to its original movie', () => {
    const { source, context, address, data, key } = fixture({
        provider: 'xtream',
        kind: 'movie',
        id: '42',
    });
    const oldSnapshot = { title: 'Synthetic original', tmdbId: '100' };
    const original = resolveFavoriteMedia(source, address, oldSnapshot);
    assert(original);
    const replacement = {
        ...original,
        title: 'Synthetic replacement',
        raw: { tmdb_id: '200', stream_id: 42, container_extension: 'mp4' },
    };
    const archivedReplacement = {
        ...replacement,
        raw: {
            ...replacement.raw,
            sharedFavoriteIncarnation: context.sourceIncarnation,
        },
    };
    const other = {
        ...original,
        title: 'Synthetic other prior movie',
        raw: { tmdb_id: '300' },
    };
    const merged = mergeFavoriteSource(
        { ...data, favorites: [original, other] },
        source,
        context,
        [
            {
                address,
                state: { member: true, revision: 1, snapshot: oldSnapshot },
            },
        ],
        new Map([[key, original]])
    );
    const save = (current: typeof merged, item: Media, member: boolean) =>
        queueFavorite(
            current,
            source,
            item,
            member,
            context,
            address.content,
            data.favoritesConsent,
            data.favoritesDeviceId
        ).data;
    const queued = structuredClone(
        save(save(merged, original, false), replacement, true)
    );
    assert.deepEqual(restoreLocalFavoriteEdits(queued).favorites, [
        other,
        archivedReplacement,
    ]);
    const { operation } = queued.sharedFavorites[key].record.pending[0];
    const conflicted = commitFavoriteResult(
        queued,
        key,
        operation.operationId,
        {
            status: 'conflict',
            state: { member: true, revision: 2, snapshot: oldSnapshot },
        }
    );
    assert.deepEqual(pendingFavorites(conflicted), []);
    const chosen = resolveFavoriteConflict(conflicted, key, true);
    assert.deepEqual(restoreLocalFavoriteEdits(chosen).favorites, [
        other,
        archivedReplacement,
    ]);
    assert.equal(pendingFavorites(chosen)[0].entry.record.pending.length, 1);
    assert.deepEqual(restoreLocalFavoriteEdits(conflicted).favorites, [
        other,
        archivedReplacement,
    ]);
    // Older snapshots have operation hints and a single final edit item.
    for (const intent of queued.sharedFavorites[key].record.pending)
        delete intent.media;
    assert.deepEqual(restoreLocalFavoriteEdits(queued).favorites, [
        other,
        archivedReplacement,
    ]);
});

test('a membership-only M3U refresh preserves the last successful playlist result', async () => {
    const url = 'https://media.example/stream';
    const { source, context, address, data, key } = fixture(
        await m3uFavoriteReference(url)
    );
    const entries = [{ address, state: { member: true, revision: 1 } }];
    const loading = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        undefined
    );
    assert.deepEqual(favoriteDecisions(loading), []);
    const missing = mergeFavoriteSource(
        loading,
        source,
        context,
        entries,
        new Map()
    );
    const retry = mergeFavoriteSource(
        missing,
        source,
        context,
        entries,
        undefined
    );
    assert.equal(favoriteDecisions(retry)[0]?.key, key);
    const item: Media = {
        id: 'synthetic channel',
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: 'Synthetic channel',
        raw: { url },
    };
    const recovered = mergeFavoriteSource(
        retry,
        source,
        context,
        entries,
        new Map([[key, item]])
    );
    assert.deepEqual(favoriteDecisions(recovered), []);
});

test('URL-valued M3U display fields stay local even when replaying an older queued edit', async (t) => {
    const url = 'https://media.example/channel?access_token=synthetic';
    const content = await m3uFavoriteReference(url);
    const { source, context, address, data } = fixture(content);
    const item: Media = {
        id: 'synthetic channel',
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: url,
        category: `Group ${url}`,
        raw: { url },
    };
    const queued = queueFavorite(
        data,
        source,
        item,
        true,
        context,
        content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const { operation } = queued.entry.record.pending[0];
    assert.deepEqual(operation.snapshot, {});
    t.mock.method(
        globalThis,
        'fetch',
        async (_input: unknown, init: RequestInit) => {
            const body = JSON.parse(String(init.body));
            assert.deepEqual(body.operation.snapshot, {});
            assert.equal(body.address.content.urlHash, content.urlHash);
            return Response.json({
                status: 'applied',
                state: { member: true, revision: 1 },
            });
        }
    );
    const server = new ServerFavorites(
        data.library.url,
        '',
        address.instanceId
    );
    await server.apply(
        address,
        {
            ...operation,
            snapshot: { title: item.title, categoryId: item.category },
        },
        new AbortController().signal
    );
});

test('M3U removals use the saved URL hash for both local variants without a provider catalog', async () => {
    const url = 'https://media.example/item.mp4';
    const reference = await m3uFavoriteReference(url);
    const { data, address, source, context, key } = fixture(reference);
    const movie: Media = {
        id: identity(source, 'movie', url),
        sourceId: source.id,
        providerId: url,
        title: 'Synthetic film',
        kind: 'movie',
        raw: { url },
    };
    const station: Media = {
        ...movie,
        id: identity(source, 'live', url),
        kind: 'live',
        raw: { url, radio: 'true', id: 'station' },
    };
    assert.equal(
        sameFavorite(
            station,
            {
                ...station,
                id: 'new-row',
                raw: { ...station.raw, id: 'different-parser-row' },
            },
            'm3u'
        ),
        true
    );
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () =>
        assert.fail('A tombstone fetched the M3U catalog');
    const retired = {
        ...movie,
        id: 'retired',
        raw: { ...movie.raw, sharedFavoriteIncarnation: 'retired' },
    };
    const local = {
        ...data,
        sharedFavoriteContexts: { [context.sourceId]: context },
        favorites: [retired, movie, station],
    };
    const archive = favoriteItems({ ...local, favorites: [retired] });
    const missing = [{ address, state: { revision: 1, member: true } }];
    const state = mergeFavoriteSource(
        local,
        source,
        context,
        missing,
        new Map()
    );
    const match = await findLocalM3uFavorite(
        local.favorites,
        source,
        reference,
        context.sourceIncarnation
    );
    const removed = resolveFavoriteConflict(state, key, 'remove', match);
    const [intent] = removed.sharedFavorites[key].record.pending;
    assert.deepEqual(intent.address, address);
    assert.equal(intent.operation.expectedRevision, 1);
    assert.equal(intent.operation.member, false);
    assert.deepEqual(favoriteItems(removed), archive);
    assert.deepEqual(restoreLocalFavoriteEdits(removed).favorites, [retired]);
    const entries = [{ address, state: { revision: 2, member: false } }];
    const resolved = await resolveFavoriteEntries(source, entries, transport);
    const merged = mergeFavoriteSource(
        local,
        source,
        context,
        entries,
        resolved,
        new Map([[key, movie]])
    );
    assert.deepEqual(favoriteItems(merged), archive);
    assert.deepEqual(merged.favorites, [retired, movie, station]);
});
