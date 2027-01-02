import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useVodSequence, type TvModel } from '@iptvnator/tv/feature';
import * as tv from '@iptvnator/tv/util';
import { settle } from './catalog-fixtures';
import { browser } from './dom';
const parent: tv.Media = {
    id: 'show',
    sourceId: 'source',
    providerId: '42',
    kind: 'series',
    title: 'Synthetic story',
    raw: {},
};
const episode = (id: string, season: number, number: number): tv.Media =>
    tv.withSeriesContext(
        {
            ...parent,
            id,
            kind: 'episode',
            parentId: parent.id,
            season,
            episode: number,
            raw: { lazyEpisode: { episodeId: id } },
        },
        parent
    );
const episodes = [
    episode('extra', 0, 1),
    episode('a', 1, 1),
    episode('b', 1, 4),
    episode('c', 2, 1),
];
const save = (
    data: tv.UserData,
    item: tv.Media,
    seconds: number,
    updated: number
) => tv.recordProgress(data, { item, seconds, duration: 100, updated });
test('series actions use actual identities, latest activity, ordered seasons and exclude extras', () => {
    let data = tv.initialData();
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'a');
    data = save(data, episodes[2], 20, 1);
    assert.equal(tv.seriesAction(parent, episodes, data)?.kind, 'resume');
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'b');
    data = save(data, episodes[2], 90, 2);
    assert.equal(tv.seriesAction(parent, episodes, data)?.kind, 'next');
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'c');
    assert.equal(tv.nextEpisode(episodes[2], episodes)?.id, 'c');
    data = save(data, episodes[3], 90, 3);
    assert.equal(tv.seriesAction(parent, episodes, data)?.kind, 'caught-up');
    data = save(data, episodes[0], 20, 4);
    assert.equal(tv.seriesAction(parent, episodes, data)?.kind, 'caught-up');
    assert.equal(tv.nextEpisode(episodes[3], episodes), undefined);
    assert.equal(
        tv.nextEpisode({ ...episodes[2], parentId: 'foreign' }, episodes),
        undefined
    );
    assert.equal(
        tv.seriesAction({ ...parent, sourceId: 'foreign' }, episodes, data),
        undefined
    );
    assert.equal(tv.seriesAction(parent, [], data), undefined);
});
test('known Home episode lists advance completion without reviving earlier gaps or removed sources', () => {
    let data = tv.initialData();
    data.sources = [
        {
            id: 'source',
            provider: 'xtream',
            name: 'Synthetic',
            url: 'https://example.test',
        },
    ];
    data = save(data, episodes[1], 20, 1);
    data = save(data, episodes[2], 90, 2);
    const lists = new Map([[parent.id, episodes]]);
    const next = tv.continueWatching(data, 8, lists);
    assert.equal(next[0]?.item.id, 'c');
    assert.equal(next[0]?.seconds, 0);
    assert.equal(next[0]?.item.raw, episodes[3].raw);
    assert.deepEqual(
        tv.continueWatching({ ...data, sources: [] }, 8, lists),
        []
    );
    data = save(data, episodes[3], 90, 3);
    assert.deepEqual(tv.continueWatching(data, 8, lists), []);
    data.sources = [];
    assert.deepEqual(tv.continueWatching(data, 8, lists), []);
});

test('server Home discovers the next episode when synced activity completes a local partial', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const data = save(tv.initialData(), episodes[1], 20, 1);
    data.activeId = parent.sourceId;
    data.sources = [
        {
            id: parent.sourceId,
            name: 'Synthetic',
            provider: 'xtream',
            url: 'https://example.test',
        },
    ];
    let requests = 0;
    const model = {
        data,
        route: { view: 'home' },
        home: [parent],
        favoriteItems: () => [],
        favoritesSync: { projectionEntries: {} },
        guideClient: {
            serverBrowsing: true,
            details: async () => {
                requests++;
                return parent;
            },
            episodes: async () => episodes,
        },
        update: async () => undefined,
    } as unknown as TvModel;
    function Home() {
        const { lists } = useVodSequence(model);
        return tv.continueWatching(model.data, 8, lists)[0]?.item.id ?? null;
    }
    const show = () =>
        act(async () => {
            render(h(Home, {}), root);
            await settle();
        });
    try {
        await show();
        assert.equal(root.textContent, 'a');
        assert.equal(requests, 0);
        // Server activity overlays positions without replacing local history.
        model.data = {
            ...data,
            positions: {
                a: {
                    ...data.positions.a,
                    activityRemote: true,
                    watched: true,
                    updated: 2,
                },
            },
        };
        await show();
        assert.equal(root.textContent, 'b');
        assert.equal(requests, 1);
    } finally {
        await act(() => render(null, root));
    }
});

test('latest partial wins over older completion; equal saves prefer later supplied order and extras-only runs work', () => {
    let data = tv.initialData();
    data = save(data, episodes[2], 90, 10);
    data = save(data, episodes[1], 20, 11);
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'a');
    data = save(data, episodes[2], 20, 11);
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'b');
    let complete = tv.initialData();
    for (const e of episodes) complete = save(complete, e, 90, 12);
    assert.equal(
        tv.seriesAction(parent, episodes, complete)?.kind,
        'caught-up'
    );
    const extras = [episode('bonus-a', 0, 2), episode('bonus-b', 0, 5)];
    assert.equal(
        tv.seriesAction(parent, extras, tv.initialData())?.item.id,
        'bonus-a'
    );
    assert.equal(tv.nextEpisode(extras[0], extras)?.id, 'bonus-b');
});

test('reset clears only the selected episode while Home can continue the remaining series activity', () => {
    let data = tv.initialData();
    data.sources = [
        {
            id: 'source',
            name: 'Synthetic',
            provider: 'xtream',
            url: 'https://example.test',
        },
    ];
    data = save(data, episodes[2], 90, 1);
    data = save(data, episodes[3], 20, 2);
    data = tv.setWatchState(data, episodes[3], 'reset', 3);
    const lists = new Map([[parent.id, episodes]]);
    assert.equal(tv.seriesAction(parent, episodes, data)?.item.id, 'c');
    assert.equal(tv.continueWatching(data, 8, lists)[0]?.item.id, 'c');
    const single = tv.setWatchState(
        save(
            { ...tv.initialData(), sources: data.sources },
            episodes[1],
            20,
            1
        ),
        episodes[1],
        'reset',
        2
    );
    assert.deepEqual(tv.continueWatching(single, 8, lists), []);
});

test('previous episode mirrors next and stops at the first episode', () => {
    const run = [1, 2, 3].map((episode): tv.Media => ({
        id: `run-${episode}`,
        sourceId: 'source',
        providerId: `run-${episode}`,
        parentId: 'run',
        kind: 'episode',
        title: `Episode ${episode}`,
        season: 1,
        episode,
        raw: {},
    }));
    assert.equal(tv.previousEpisode(run[2], run)?.id, 'run-2');
    assert.equal(tv.previousEpisode(run[0], run), undefined);
    assert.equal(
        tv.previousEpisode({ ...run[2], parentId: 'foreign' }, run),
        undefined
    );
});
