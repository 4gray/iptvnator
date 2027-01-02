import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useContent } from '@iptvnator/tv/feature';
import { ProviderRequestError } from '@iptvnator/tv/data-access';
import type {
    CategoryProjection,
    Media,
    ProviderClient,
} from '@iptvnator/tv/util';
import { browser } from './dom';
import { settle } from './catalog-fixtures';

const movie = (id: string): Media => ({
    id,
    providerId: id,
    sourceId: 'source',
    kind: 'movie',
    title: id,
    raw: {},
});
const projection = (id: string): CategoryProjection => ({
    etag: id,
    fence: id,
    scope: 'shared',
    restricted: true,
    allows: (value) => value === id,
});
function fixtureClient(onRead: () => void): ProviderClient {
    return {
        capabilities: { movies: true, series: true, live: true, epg: false },
        connect: async () => ({
            id: 'source',
            provider: 'xtream',
            name: 'Fixture',
            url: 'https://fixture.invalid',
        }),
        catalog: async (
            kind,
            _category,
            page,
            _query,
            _signal,
            _sort,
            selection
        ) => {
            onRead();
            const items =
                kind === 'movie'
                    ? ['first', 'second']
                          .filter((id) => selection?.allows(id))
                          .map(movie)
                    : [];
            return { items, total: items.length, page, categories: [] };
        },
        details: async (item) => item,
        episodes: async () => [],
        epg: async () => [],
        resolve: async () => {
            throw new Error('Home must not play.');
        },
        dispose: () => undefined,
    };
}

function setupHome(t: TestContext, rollback: boolean) {
    const dom = browser(t);
    Object.defineProperty(dom.window, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) =>
                key === 'iptvnator.tv.disableLibraryReadOptimizations' &&
                rollback
                    ? '1'
                    : null,
        },
    });
}

for (const rollback of [false, true]) {
    test(`Home category generation remains fenced with library optimization ${rollback ? 'disabled' : 'enabled'}`, async (t) => {
        setupHome(t, rollback);
        const root = document.createElement('div');
        let reads = 0;
        const provider = {
            current: fixtureClient(() => {
                reads++;
            }),
        };
        let current!: ReturnType<typeof useContent>;
        let view: 'home' | 'history' = 'home';
        let category = 'first',
            ready = true;
        function View() {
            current = useContent(
                { view, kind: 'movie', page: 0, query: '', category: '' },
                provider,
                1,
                undefined,
                () => undefined,
                false,
                () => undefined,
                { current: '' },
                'source',
                { current: undefined },
                { movie: 'provider', series: 'provider' },
                { movie: projection(category) },
                category,
                ready
            );
            return null;
        }
        const draw = async () => {
            await act(() => render(h(View, {}), root));
            await act(async () => {
                for (let i = 0; i < 8; i++) await settle();
            });
        };
        const ids = () => current.home.map((item) => item.id);
        try {
            await draw();
            assert.deepEqual(ids(), ['first']);
            view = 'history';
            await draw();
            assert.deepEqual(ids(), rollback ? [] : ['first']);
            category = 'second';
            ready = false;
            await draw();
            assert.deepEqual(ids(), []);
            const prior = reads;
            view = 'home';
            await draw();
            assert.equal(reads, prior);
            assert.deepEqual(ids(), []);
            ready = true;
            await draw();
            assert.deepEqual(ids(), ['second']);
        } finally {
            await act(() => render(null, root));
        }
    });
}

for (const rollback of [false, true]) {
    test(`Home publishes and retains rails only with library optimization ${rollback ? 'disabled' : 'enabled'}`, async (t) => {
        setupHome(t, rollback);
        const root = document.createElement('div');
        const make = (kind: Media['kind'], id: string): Media => ({
            ...movie(id),
            kind,
        });
        let release!: () => void;
        let held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let phase = 0;
        let generation = 1;
        const provider = {
            current: {
                ...fixtureClient(() => undefined),
                serverBrowsing: true as const,
                catalog: async (kind: Media['kind']) => {
                    if ((phase === 1 || phase === 5) && kind === 'series')
                        throw new ProviderRequestError(503);
                    if (phase === 2 && kind === 'series')
                        throw new ProviderRequestError(503, false, false, true);
                    if (phase === 3 && kind !== 'series')
                        throw new ProviderRequestError(
                            502,
                            true,
                            false,
                            false,
                            kind === 'movie' ? 'INVALID_REPLY' : 'INTERRUPTED'
                        );
                    const items = [make(kind, `${kind}-${phase}`)];
                    if ((phase === 0 || phase === 4) && kind === 'series')
                        await held;
                    return {
                        items,
                        total: items.length,
                        page: 0,
                        categories: [],
                    };
                },
            },
        };
        let view: 'home' | 'history' = 'home';
        let current!: ReturnType<typeof useContent>;
        function View() {
            current = useContent(
                { view, kind: 'movie', page: 0, query: '', category: '' },
                provider,
                generation,
                undefined,
                () => undefined,
                false,
                () => undefined,
                { current: '' },
                'source',
                { current: undefined },
                { movie: 'provider', series: 'provider' }
            );
            return null;
        }
        const draw = async () => {
            await act(() => render(h(View, {}), root));
            await act(async () => {
                for (let i = 0; i < 8; i++) await settle();
            });
        };
        const ids = () => current.home.map((item) => item.id).sort();
        try {
            await draw();
            assert.deepEqual(ids(), rollback ? [] : ['movie-0']);
            release();
            await draw();
            assert.deepEqual(ids(), ['live-0', 'movie-0', 'series-0']);
            view = 'history';
            await draw();
            assert.deepEqual(
                ids(),
                rollback ? [] : ['live-0', 'movie-0', 'series-0']
            );
            phase = 1;
            view = 'home';
            await draw();
            assert.deepEqual(
                ids(),
                rollback
                    ? ['live-1', 'movie-1']
                    : ['live-1', 'movie-1', 'series-0']
            );
            view = 'history';
            await draw();
            phase = 2;
            view = 'home';
            await draw();
            assert.deepEqual(ids(), ['live-2', 'movie-2']);
            view = 'history';
            await draw();
            phase = 3;
            view = 'home';
            await draw();
            // Both are 502, but only the interrupted live transfer is transient.
            assert.deepEqual(
                ids(),
                rollback ? ['series-3'] : ['live-2', 'series-3']
            );
            // Reconnecting the same source with a new provider generation
            // must drop both the warm section and its delayed replacement.
            view = 'history';
            await draw();
            phase = 4;
            held = new Promise<void>((resolve) => {
                release = resolve;
            });
            view = 'home';
            await draw();
            if (rollback) assert.ok(!ids().includes('movie-4'));
            else assert.deepEqual(ids(), ['live-2', 'movie-4', 'series-3']);
            generation++;
            phase = 5;
            await draw();
            assert.deepEqual(ids(), ['live-5', 'movie-5']);
            release();
            await draw();
            assert.deepEqual(ids(), ['live-5', 'movie-5']);
        } finally {
            release();
            await act(() => render(null, root));
        }
    });
}

for (const rollback of [false, true]) {
    test(`Home keeps series from the Stalker movie catalogue in request order with optimization ${rollback ? 'disabled' : 'enabled'}`, async (t) => {
        setupHome(t, rollback);
        const root = document.createElement('div');
        let phase = 0;
        let release!: () => void;
        let held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const provider = {
            current: {
                ...fixtureClient(() => undefined),
                catalog: async (kind: Media['kind']) => {
                    if (phase === 2 && kind === 'series')
                        throw new ProviderRequestError(503);
                    const items: Media[] =
                        kind === 'movie'
                            ? [
                                  {
                                      ...movie(`embedded-${phase}`),
                                      kind: 'series',
                                  },
                                  movie(`movie-${phase}`),
                              ]
                            : [{ ...movie(`${kind}-${phase}`), kind }];
                    if (
                        (phase === 0 && kind === 'series') ||
                        (phase === 1 && kind === 'movie')
                    )
                        await held;
                    return {
                        items,
                        total: items.length,
                        page: 0,
                        categories: [],
                    };
                },
                details: async (item: Media) => ({
                    ...item,
                    backdrop: `https://art.test/${item.id}.jpg`,
                }),
            },
        };
        let current!: ReturnType<typeof useContent>;
        function View({ view }: { view: 'home' | 'history' }) {
            current = useContent(
                { view, kind: 'movie', page: 0, query: '', category: '' },
                provider,
                1,
                undefined,
                () => undefined,
                false,
                () => undefined,
                { current: '' },
                'source',
                { current: undefined },
                { movie: 'provider', series: 'provider' }
            );
            return null;
        }
        const draw = async (view: 'home' | 'history' = 'home') => {
            await act(() => render(h(View, { view }), root));
            await act(async () => {
                for (let i = 0; i < 8; i++) await settle();
            });
        };
        const ids = () => current.home.map((item) => item.id);
        try {
            await draw();
            assert.deepEqual(
                ids(),
                rollback ? [] : ['embedded-0', 'movie-0', 'live-0']
            );
            release();
            await draw();
            assert.deepEqual(ids(), [
                'embedded-0',
                'movie-0',
                'series-0',
                'live-0',
            ]);
            assert.equal(
                current.home[1].backdrop,
                'https://art.test/movie-0.jpg'
            );

            await draw('history');
            phase = 1;
            held = new Promise<void>((resolve) => {
                release = resolve;
            });
            await draw();
            if (rollback) assert.ok(!ids().includes('series-1'));
            else
                assert.deepEqual(ids(), [
                    'embedded-0',
                    'movie-0',
                    'series-1',
                    'live-1',
                ]);
            release();
            await draw();
            assert.deepEqual(ids(), [
                'embedded-1',
                'movie-1',
                'series-1',
                'live-1',
            ]);
            assert.equal(
                current.home[1].backdrop,
                'https://art.test/movie-1.jpg'
            );

            await draw('history');
            phase = 2;
            await draw();
            assert.deepEqual(
                ids(),
                rollback
                    ? ['embedded-2', 'movie-2', 'live-2']
                    : ['embedded-2', 'movie-2', 'series-1', 'live-2']
            );
        } finally {
            release();
            await act(() => render(null, root));
        }
    });
}
