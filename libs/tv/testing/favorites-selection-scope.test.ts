import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteEditKey,
    favoriteItems,
    editLocalFavorite,
    isFavoriteIn,
    hasRetiredViewingSource,
    mergeFavoriteSource,
    mediaFavoriteReference,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeFavoriteSelection,
    scopeFavoriteViewing,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    identity,
    recentChannels,
    recordProgress,
    ConfirmedLiveChannels,
    xtreamFavoriteHints,
    type Source,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    endpoint: 'https://portal.example/server/load.php',
    macAddress: '00:00:00:00:00:01',
    full: false,
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: 'synthetic-library',
    sourceIncarnation: 'first',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};
const save = (data: UserData, item: Media, seconds: number) =>
    recordProgress(data, { item, seconds, duration: 100, updated: seconds });

test('a reused Stalker channel ID keeps the retired favorite separate from current membership', () => {
    const context = {
        sourceId: address.sourceId,
        provider: 'stalker' as const,
        sourceIncarnation: 'second',
    };
    const archive = resolveFavoriteMedia(source, address, {
        title: 'Synthetic retired channel',
    });
    const replacement = resolveFavoriteMedia(
        source,
        { ...address, sourceIncarnation: 'second' },
        { title: 'Synthetic current channel' }
    );
    assert(archive && replacement);
    archive.raw.sharedFavoriteIncarnation = 'first';
    replacement.raw.sharedFavoriteIncarnation = 'second';
    const local = {
        ...initialData(),
        library: {
            url: 'https://library.example',
            token: '',
            instanceId: address.instanceId,
            originals: {},
            lastSync: 0,
        },
        sources: [source],
        sharedFavoriteContexts: { [context.sourceId]: context },
        favorites: [archive],
    };
    const projected = favoriteItems(local);
    assert.equal(isFavoriteIn(projected, replacement, local.sources), false);
    assert.equal(hasRetiredViewingSource(projected[0], local), true);
    const saved = editLocalFavorite(local, replacement).data;
    assert.deepEqual(saved.favorites, [archive, replacement]);
    const currentAddress = { ...address, sourceIncarnation: 'second' };
    const shared = mergeFavoriteSource(
        { ...local, favoritesMode: 'shared', favoritesConsent: 'consent' },
        source,
        context,
        [
            {
                address: currentAddress,
                state: {
                    revision: 1,
                    member: true,
                    snapshot: { title: replacement.title },
                },
            },
        ],
        new Map([[favoriteAddressKey(currentAddress), replacement]])
    );
    // The active server row must not borrow the archived title or membership.
    assert.deepEqual(
        favoriteItems(shared).map(({ title }) => title),
        [archive.title, replacement.title]
    );
    assert.equal(
        isFavoriteIn(favoriteItems(shared), replacement, shared.sources),
        true
    );
});

for (const known of [false, true])
    test(`an archived viewing alias captures its edit scope independently (known ${known})`, () => {
        const linked = { ...source, provider: 'xtream' as const };
        const archived: Media = {
            sourceId: linked.id,
            providerId: '42',
            title: 'Synthetic archived movie',
            raw: { tmdb: 90, year: '2020' },
            kind: 'movie',
            id: 'synthetic-archive-key',
            viewingBaseId: 'synthetic-provider-key',
        };
        const context = {
            sourceId: address.sourceId,
            sourceIncarnation: 'first',
            provider: 'xtream' as const,
        };
        const data = save(
            {
                ...initialData(),
                sources: [linked],
                favoritesMode: 'shared',
                sharedFavoriteContexts: known
                    ? { [address.sourceId]: context }
                    : {},
            },
            archived,
            20
        );
        const selected = scopeFavoriteSelection(archived, data);
        assert.equal(
            selected.raw.sharedFavoriteEditIncarnation,
            known ? 'first' : null
        );
        assert.equal(selected.id, archived.id);
        assert.equal(data.positions[selected.id].seconds, 20);
        const replacement = {
            ...data,
            sharedFavoriteContexts: {
                [address.sourceId]: { ...context, sourceIncarnation: 'second' },
            },
        };
        assert.equal(
            scopeFavoriteSelection(selected, replacement).raw
                .sharedFavoriteEditIncarnation,
            known ? 'first' : null
        );
    });

for (const kind of ['live', 'radio'] as const)
    test(`a shared Stalker ${kind} alias confirms its catalog identity without changing its favorite address`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            id: '1042',
            stream_id: '42',
            name: 'Synthetic channel',
            cmd: 'https://media.example/channel',
            use_http_tmp_link: 0,
            wowza_tmp_link: 0,
        };
        transport.request = async () => ({
            js: { total_items: 1, data: [row] },
        });
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const ref = {
            ...address,
            content: { ...address.content, kind },
        } as FavoriteAddress;
        const media = resolveFavoriteMedia(source, ref);
        assert(media);
        try {
            const playback = await provider.resolve(
                media,
                new AbortController().signal
            );
            const confirmed = playback.item ?? media;
            assert.equal(confirmed.providerId, '1042');
            assert.equal(
                confirmed.id,
                identity(source, 'live', `${kind}:1042`)
            );
            assert.deepEqual(
                await mediaFavoriteReference(confirmed, source),
                ref.content
            );
            assert.equal(
                favoriteEditKey(confirmed, 'stalker'),
                favoriteEditKey(media, 'stalker')
            );
            const catalog = {
                ...confirmed,
                raw: { ...row, ...(kind === 'radio' ? { radio: 'true' } : {}) },
            };
            let data = { ...initialData(), sources: [source] };
            data = recordProgress(data, {
                item: catalog,
                seconds: 0,
                duration: 0,
                updated: 1,
            });
            data = recordProgress(data, {
                item: scopeFavoriteViewing(confirmed, data),
                seconds: 0,
                duration: 0,
                updated: 2,
            });
            assert.equal(data.history.length, 1);
            assert.deepEqual(
                recentChannels(data).map((item) => item.id),
                [catalog.id]
            );
            const pair = new ConfirmedLiveChannels();
            pair.confirm(catalog, data);
            pair.confirm(confirmed, data);
            assert.equal(pair.previous(data), undefined);
        } finally {
            provider.dispose();
        }
    });

for (const leading of [0, '', null, 'invalid', '9007199254740992'])
    test(`Xtream identity skips invalid leading aliases (${leading})`, () => {
        assert.deepEqual(
            xtreamFavoriteHints({
                tmdb_id: leading,
                tmdb: 123,
                year: '',
                release_year: 'invalid',
                releasedate: '2021-03-01',
            }),
            { tmdbId: '123', releaseYear: '2021' }
        );
    });
