import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    commitFavoriteResult,
    favoriteDecisions,
    favoriteItems,
    mergeFavoriteSource,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteConflict,
    resolveFavoriteEntries,
    restoreLocalFavoriteEdits,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';

function fixture(content: FavoriteReference) {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'server-source',
        name: 'Synthetic source',
        provider: content.provider,
        url: 'https://provider.example',
    };
    const context = {
        sourceId: 'server-source',
        sourceIncarnation: 'generation',
        provider: source.provider,
    };
    const address = {
        scope: 'shared' as const,
        instanceId: 'server',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content,
    };
    const key = favoriteAddressKey(address);
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        favoritesDeviceId: 'tv-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            url: 'https://library.example',
            token: '',
            instanceId: address.instanceId,
            lastSync: 0,
            originals: {},
        },
    };
    return { source, context, address, key, data };
}

test('saving a reused Xtream ID requires removing the unavailable favorite first', async () => {
    const { source, context, address, data, key } = fixture({
        provider: 'xtream',
        kind: 'movie',
        id: '42',
    });
    const entries = [
        {
            address,
            state: {
                revision: 1,
                member: true,
                snapshot: {
                    title: 'Synthetic original',
                    identityConflict: true,
                },
            },
        },
    ];
    const state = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        await resolveFavoriteEntries(source, entries)
    );
    const replacement: Media = {
        id: identity(source, 'movie', '42'),
        sourceId: source.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic replacement',
        raw: {},
    };
    const save = (current: typeof state) =>
        queueFavorite(
            current,
            source,
            replacement,
            true,
            context,
            address.content,
            data.favoritesConsent,
            data.favoritesDeviceId
        );
    assert.throws(() => save(state), /Remove the unavailable favorite/);
    assert.equal(favoriteDecisions(state)[0].title, 'Synthetic original');
    const removed = resolveFavoriteConflict(state, key, 'remove');
    const [{ entry }] = pendingFavorites(removed);
    const [pending] = entry.record.pending;
    assert.equal(pending.operation.member, false);
    assert.throws(() => save(removed), /Remove the unavailable favorite/);
    const applied = commitFavoriteResult(
        removed,
        key,
        pending.operation.operationId,
        {
            status: 'applied',
            state: { revision: 2, member: false },
        }
    );
    assert.equal(
        save(applied).entry.record.state.snapshot?.title,
        'Synthetic replacement'
    );
});

test('a replacement Xtream row cannot toggle the original shared favorite', async () => {
    const { source, context, address, data, key } = fixture({
        provider: 'xtream',
        kind: 'movie',
        id: '42',
    });
    const entries = [
        {
            address,
            state: {
                revision: 1,
                member: true,
                snapshot: { title: 'Synthetic original', tmdbId: '100' },
            },
        },
    ];
    const state = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        await resolveFavoriteEntries(source, entries)
    );
    const [original] = favoriteItems(state);
    const replacement = {
        ...original,
        title: 'Synthetic replacement',
        raw: { tmdb_id: 200 },
    };
    const toggle = (item: Media, member: boolean) =>
        queueFavorite(
            state,
            source,
            item,
            member,
            context,
            address.content,
            data.favoritesConsent,
            data.favoritesDeviceId
        );
    assert.throws(
        () => toggle(replacement, false),
        /Remove the unavailable favorite/
    );
    assert.throws(
        () => toggle(replacement, true),
        /Remove the unavailable favorite/
    );
    const removed = toggle(original, false);
    assert.equal(removed.entry.record.state.member, false);
    const local = { ...state, favorites: [original, replacement] };
    assert.deepEqual(restoreLocalFavoriteEdits(local).favorites, [
        original,
        replacement,
    ]);
    const conflictState = {
        revision: 2,
        member: true,
        snapshot: { ...entries[0].state.snapshot, identityConflict: true },
    };
    const pendingRemoval = mergeFavoriteSource(
        { ...removed.data, favorites: [original, replacement] },
        source,
        context,
        [{ address, state: conflictState }],
        new Map()
    );
    assert.deepEqual(restoreLocalFavoriteEdits(pendingRemoval).favorites, [
        replacement,
    ]);
    const entriesAfterRemoval = [
        { address, state: { ...entries[0].state, member: false, revision: 2 } },
    ];
    const afterRemoval = mergeFavoriteSource(
        { ...local, favorites: [replacement] },
        source,
        context,
        entriesAfterRemoval,
        await resolveFavoriteEntries(source, entriesAfterRemoval)
    );
    assert.equal(favoriteItems(afterRemoval)[0]?.title, replacement.title);
    const offline = queueFavorite(
        { ...data, sharedFavorites: {} },
        source,
        replacement,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const refreshed = mergeFavoriteSource(
        offline.data,
        source,
        context,
        entriesAfterRemoval,
        await resolveFavoriteEntries(source, entriesAfterRemoval)
    );
    const [visible] = favoriteItems(refreshed);
    assert.equal(visible?.title, replacement.title);
    assert.deepEqual(visible?.raw.sharedFavoriteHints, {
        tmdbId: '200',
        releaseYear: undefined,
    });
    assert.deepEqual(restoreLocalFavoriteEdits(refreshed).favorites, [
        {
            ...replacement,
            raw: {
                ...replacement.raw,
                sharedFavoriteIncarnation: context.sourceIncarnation,
            },
        },
    ]);

    const queued = toggle(original, true);
    const receipt = commitFavoriteResult(
        queued.data,
        key,
        queued.entry.record.pending[0].operation.operationId,
        {
            status: 'conflict',
            state: conflictState,
        }
    );
    assert.deepEqual(favoriteItems(receipt), []);
    assert.equal(receipt.sharedFavorites[key].media, undefined);
});

test('a missing M3U stream can keep the TV conflict choice using its saved snapshot', async () => {
    const content = await m3uFavoriteReference('https://media.example/removed');
    const { key, data, address, source, context } = fixture(content);
    const old = [{ address, state: { revision: 4, member: false } }];
    const baseline = mergeFavoriteSource(data, source, context, old, new Map());
    const operation = queueFavorite(
        baseline,
        source,
        { title: 'Synthetic channel' },
        true,
        context,
        content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const state = commitFavoriteResult(
        operation.data,
        key,
        operation.entry.record.pending[0].operation.operationId,
        {
            status: 'conflict',
            state: { revision: 5, member: false },
        }
    );
    assert.equal(state.sharedFavorites[key].media, undefined);
    assert.equal(favoriteDecisions(state)[0].title, 'Synthetic channel');
    const [retried] = pendingFavorites(
        resolveFavoriteConflict(state, key, true)
    );
    assert.equal(retried.entry.record.pending[0].operation.expectedRevision, 5);
    assert.equal(
        retried.entry.record.pending[0].operation.snapshot?.title,
        'Synthetic channel'
    );
    assert.deepEqual(
        favoriteDecisions(resolveFavoriteConflict(state, key, false)),
        []
    );
});

test('a refresh preserves a conflicted M3U edit for the local archive', async () => {
    const url = 'https://media.example/channel';
    const content = await m3uFavoriteReference(url);
    const { address, data, source, context, key } = fixture(content);
    const channel: Media = {
        id: identity(source, 'live', url),
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: 'Synthetic channel',
        raw: { url },
    };
    const queued = queueFavorite(
        data,
        source,
        channel,
        true,
        context,
        content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const state = { revision: 1, member: false };
    const conflict = commitFavoriteResult(
        queued.data,
        key,
        queued.entry.record.pending[0].operation.operationId,
        { status: 'conflict', state }
    );
    const refreshed = mergeFavoriteSource(
        conflict,
        source,
        context,
        [{ address, state }],
        new Map()
    );
    assert.deepEqual(restoreLocalFavoriteEdits(refreshed).favorites, [
        {
            ...channel,
            raw: {
                ...channel.raw,
                sharedFavoriteIncarnation: context.sourceIncarnation,
            },
        },
    ]);
});
