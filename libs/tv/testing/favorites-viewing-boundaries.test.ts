import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteItems,
    queueFavorite,
    sameFavorite,
    scopeFavoriteSelection,
    scopeViewingItems,
    scopeFavoriteViewing,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    recordProgress,
    nextEpisode,
    setWatchState,
    withSeriesContext,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
};
const initial = (): UserData => ({ ...initialData(), sources: [source] });
const parent = (
    incarnation: string | null | undefined,
    year?: string
): Media => ({
    id: 'synthetic-parent',
    sourceId: source.id,
    providerId: '42',
    kind: 'series',
    title: 'Synthetic series',
    raw: {
        sharedFavoriteIncarnation: incarnation,
        sharedFavoriteHints: { tmdbId: '90', releaseYear: year },
    },
});
const episode = (series: Media, number = 1): Media =>
    withSeriesContext(
        {
            id: `synthetic-episode-${number}`,
            providerId: String(65 + number),
            sourceId: source.id,
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: series.id,
            season: 1,
            episode: number,
            raw: {},
        },
        series
    );
const save = (data: UserData, item: Media, seconds: number) =>
    recordProgress(data, { item, seconds, duration: 100, updated: seconds });

test('first source verification retains compatible local viewing progress', () => {
    const linked = { ...source, libraryId: 'synthetic-library' };
    const data = {
        ...initial(),
        sources: [linked],
        favoritesMode: 'shared' as const,
    };
    const movie: Media = { ...parent(undefined, '2020'), kind: 'movie' };
    const selected = scopeFavoriteSelection(movie, data);
    assert.equal(selected.raw.sharedFavoriteIncarnation, null);
    const watched = save(data, selected, 20);
    const verified = {
        ...watched,
        sharedFavoriteContexts: {
            [linked.libraryId]: {
                sourceId: linked.libraryId,
                sourceIncarnation: 'first',
                provider: 'xtream' as const,
            },
        },
    };
    const current = scopeFavoriteSelection(movie, verified);
    assert.equal(current.id, selected.id);
    assert.equal(verified.positions[current.id].seconds, 20);
});

for (const historical of [false, true])
    test(`distinct episode coordinates sharing a stream retain separate rows and progress (history ${historical})`, () => {
        const series = parent('first', '2020');
        const first = episode(series);
        const second = { ...first, episode: 2 };
        const data = historical ? save(initial(), first, 20) : initial();
        const visible = scopeViewingItems([first, second], data);
        assert.equal(visible.length, 2);
        assert.notEqual(visible[0].id, visible[1].id);
        assert.equal(
            scopeFavoriteSelection(visible[0], data).id,
            visible[0].id
        );
        assert.equal(
            scopeFavoriteSelection(visible[1], data).id,
            visible[1].id
        );
        assert.equal(nextEpisode(visible[0], visible)?.id, visible[1].id);
        const watched = setWatchState(data, visible[0], 'watched');
        assert.equal(watched.positions[visible[0].id].watched, true);
        assert.equal(watched.positions[visible[1].id], undefined);
        assert.deepEqual(
            scopeViewingItems([first, second], watched).map((item) => item.id),
            visible.map((item) => item.id)
        );
    });

for (const oldNumber of [undefined, 1])
    test(`an unnumbered replacement episode cannot reuse an incompatible saved parent (${oldNumber})`, () => {
        const old = { ...episode(parent('first', '2020')), episode: oldNumber };
        let data = save(initial(), old, 20);
        const replacement = {
            ...old,
            parentSeries: parent('first', '2021'),
            episode: undefined,
        };
        const current = scopeFavoriteViewing(replacement, data);
        assert.notEqual(current.id, old.id);
        data = save(data, current, 40);
        assert.equal(scopeFavoriteViewing(replacement, data).id, current.id);
        assert.equal(data.positions[old.id].seconds, 20);
        assert.equal(data.positions[current.id].seconds, 40);
        assert.equal(sameFavorite(current, old, 'xtream'), false);
        const numbered = scopeFavoriteViewing(
            { ...replacement, episode: 1 },
            data
        );
        assert.equal(numbered.id, current.id);
        assert.equal(sameFavorite(current, numbered, 'xtream'), true);
        const aliased = {
            ...current,
            parentId: 'synthetic-parent-alias',
            parentSeries: {
                ...current.parentSeries!,
                id: 'synthetic-parent-alias',
            },
        };
        assert.equal(sameFavorite(current, aliased, 'xtream'), true);
    });

for (const incarnation of ['first', null])
    test(`the first checkpoint of a private archive retains its saved incarnation (${incarnation})`, () => {
        const original: Media = {
            ...parent(incarnation, '2020'),
            kind: 'movie',
        };
        const data = { ...initial(), favorites: [original] };
        const [archived] = favoriteItems(data);
        const resumed = save(data, archived, 20);
        assert.equal(
            resumed.positions[archived.id].item.raw.sharedFavoriteIncarnation,
            incarnation
        );
        const current = scopeFavoriteViewing(
            {
                ...original,
                raw: { ...original.raw, sharedFavoriteIncarnation: 'second' },
            },
            { ...resumed, favorites: [] }
        );
        if (incarnation === null) {
            assert.equal(current.id, archived.id);
            assert.equal(resumed.positions[current.id].seconds, 20);
        } else assert.notEqual(current.id, archived.id);
    });

test('fresh catalog selections reuse progress within the verified source incarnation', () => {
    const linked = { ...source, libraryId: 'synthetic-library' };
    let data: UserData = {
        ...initial(),
        sources: [linked],
        favoritesMode: 'shared',
        sharedFavoriteContexts: {
            [linked.libraryId]: {
                sourceId: linked.libraryId,
                provider: 'xtream',
                sourceIncarnation: 'third',
            },
        },
    };
    for (const incarnation of ['first', 'second']) {
        const item = scopeFavoriteViewing(
            { ...parent(incarnation, '2020'), kind: 'movie' },
            data
        );
        data = save(data, item, 20);
    }
    const fresh: Media = { ...parent(undefined, '2020'), kind: 'movie' };
    const current = scopeFavoriteSelection(fresh, data);
    assert.equal(current.raw.sharedFavoriteIncarnation, 'third');
    data = save(data, current, 60);
    const reopened = scopeFavoriteSelection(fresh, data);
    assert.equal(reopened.id, current.id);
    assert.equal(data.positions[reopened.id].seconds, 60);
});

for (const differentEpisode of [false, true])
    test(`sparse episode metadata cannot choose between conflicting saved series (other coordinate ${differentEpisode})`, () => {
        const first = episode(
            parent('first', '2020'),
            differentEpisode ? 2 : 1
        );
        let data = save(initial(), first, 20);
        const second = scopeFavoriteViewing(
            episode(parent('first', '2021')),
            data
        );
        data = save(data, second, 45);
        const sparse = episode(parent('first'), differentEpisode ? 2 : 1);
        const unknown = scopeFavoriteViewing(sparse, data);
        assert.notEqual(unknown.id, first.id);
        assert.notEqual(unknown.id, second.id);
        assert.equal(data.positions[unknown.id], undefined);
        assert.equal(sameFavorite(unknown, first, 'xtream'), false);
        assert.equal(sameFavorite(unknown, second, 'xtream'), false);
        const known = { ...unknown, parentSeries: parent('first', '2021') };
        data = save(data, known, 60);
        const reopened = scopeFavoriteViewing(sparse, data);
        assert.notEqual(reopened.id, known.id);
        assert.equal(data.positions[reopened.id], undefined);
        assert.equal(data.positions[first.id].seconds, 20);
        assert.equal(data.positions[second.id].seconds, 45);
        assert.equal(data.positions[known.id].seconds, 60);
    });

for (const kind of ['episode', 'movie', 'series'] as const)
    test(`recreated source incarnations retain separate ${kind} progress`, () => {
        let data = initial();
        const ids: string[] = [];
        for (const [index, incarnation] of [
            'first',
            'second',
            'third',
            'fourth',
        ].entries()) {
            const item =
                kind === 'episode'
                    ? episode(parent(incarnation, '2020'))
                    : { ...parent(incarnation, '2020'), kind };
            const scoped = scopeFavoriteViewing(item, data);
            assert.equal(data.positions[scoped.id], undefined);
            ids.push(scoped.id);
            data = save(data, scoped, 20 + index * 10);
        }
        assert.equal(new Set(ids).size, 4);
        assert.deepEqual(
            ids.map((id) => data.positions[id].seconds),
            [20, 30, 40, 50]
        );
    });

for (const retired of ['first', null])
    test(`legacy episode matching distinguishes an unknown context from a retired incarnation (${retired})`, () => {
        const legacy = episode(parent(undefined, '2020'), 2);
        let data = save(initial(), legacy, 20);
        data = save(data, episode(parent(retired, '2020')), 30);
        const current = scopeFavoriteViewing(
            episode(parent('second', '2020'), 2),
            data
        );
        if (retired === null) {
            assert.equal(current.id, legacy.id);
            assert.equal(data.positions[current.id].seconds, 20);
        } else {
            assert.notEqual(current.id, legacy.id);
            assert.equal(data.positions[current.id], undefined);
        }
    });

test('a local archive retains its original resume while a portable import receives the new source scope', () => {
    const linked = { ...source, libraryId: 'synthetic-library' };
    const original: Media = { ...parent('first', '2020'), kind: 'movie' };
    let data: UserData = { ...initial(), sources: [linked] };
    data = save(data, original, 20);
    const second = scopeFavoriteViewing(
        {
            ...original,
            raw: { ...original.raw, sharedFavoriteIncarnation: 'second' },
        },
        data
    );
    data = save(data, second, 40);
    data = { ...data, favorites: [original] };
    const [archived] = favoriteItems(data);
    assert.equal(archived.id, original.id);
    assert.equal(data.positions[archived.id].seconds, 20);
    const context = {
        provider: 'xtream' as const,
        sourceId: linked.libraryId,
        sourceIncarnation: 'third',
    };
    const shared: UserData = {
        ...data,
        favoritesMode: 'shared',
        favoritesConsent: 'synthetic-consent',
        favoritesDeviceId: 'synthetic-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            instanceId: 'synthetic-instance',
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    const selected = scopeFavoriteSelection(archived, shared);
    assert.equal(selected.id, original.id);
    const resumed = save(shared, selected, 25);
    assert.equal(
        resumed.positions[original.id].item.raw.sharedFavoriteIncarnation,
        'first'
    );
    const afterRemoval = { ...resumed, favorites: [] };
    const fresh = scopeFavoriteSelection(
        { ...original, raw: { tmdb: 90, year: '2020' } },
        afterRemoval
    );
    assert.notEqual(fresh.id, original.id);
    const queued = queueFavorite(
        shared,
        linked,
        second,
        true,
        context,
        { provider: 'xtream', kind: 'movie', id: second.providerId },
        shared.favoritesConsent,
        shared.favoritesDeviceId,
        { importing: true }
    ).data;
    const [portable] = favoriteItems(queued).filter(
        (item) => item.raw.sharedFavoriteIncarnation === 'third'
    );
    assert(portable);
    assert.notEqual(portable.id, second.id);
    assert.equal(queued.positions[portable.id], undefined);
    assert.equal(queued.positions[second.id].seconds, 40);
});

test('a sparse movie cannot reuse a weaker key that now belongs to a conflicting known identity', () => {
    const original: Media = {
        ...parent('first', '2000'),
        kind: 'movie',
        raw: {
            sharedFavoriteIncarnation: 'first',
            sharedFavoriteHints: { tmdbId: '100', releaseYear: '2000' },
        },
    };
    let data = save(initial(), original, 20);
    const sparse: Media = {
        ...original,
        raw: {
            sharedFavoriteIncarnation: 'first',
            sharedFavoriteHints: { tmdbId: '200' },
        },
    };
    const weak = scopeFavoriteViewing(sparse, data);
    const enriched = {
        ...weak,
        raw: {
            ...weak.raw,
            sharedFavoriteHints: { tmdbId: '200', releaseYear: '2001' },
        },
    };
    data = save(data, enriched, 40);
    const other = scopeFavoriteViewing(
        {
            ...sparse,
            raw: {
                ...sparse.raw,
                sharedFavoriteHints: { tmdbId: '200', releaseYear: '2002' },
            },
        },
        data
    );
    data = save(data, other, 60);
    const current = scopeFavoriteViewing(sparse, data);
    assert.notEqual(current.id, enriched.id);
    assert.notEqual(current.id, other.id);
    assert.equal(data.positions[current.id], undefined);
});
