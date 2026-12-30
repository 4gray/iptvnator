import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { browser } from './dom';
import { useContent } from '@iptvnator/tv/feature';
import { useMovieDescription } from '@iptvnator/tv/feature/use-movie-description';
import { useMetadata } from '@iptvnator/tv/feature/use-metadata';
import { TvMetadata } from '@iptvnator/tv/data-access';
import type { Media, ProviderClient } from '@iptvnator/tv/util';
import type { Route } from '@iptvnator/tv/feature/navigation';
const media = (id: string): Media => ({
    id,
    providerId: id,
    kind: 'movie',
    sourceId: 'source',
    title: 'Fixture ' + id,
    year: '2020',
    raw: {},
});
const route = (item?: Media): Route => ({
    view: item ? 'detail' : 'movies',
    kind: 'movie',
    category: '',
    page: 0,
    query: 'prior search',
    item,
});
const flush = () =>
    act(() => new Promise<void>((done) => setTimeout(done, 10)));

for (const rollback of [false, true]) {
    test(`movie credits wait for their own focus target with description optimization ${rollback ? 'off' : 'on'}`, async (t) => {
        const dom = browser(t);
        dom.reconfigure({ url: 'https://tv.test' });
        const raf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;
        t.after(() => {
            globalThis.requestAnimationFrame = raf;
        });
        if (rollback)
            window.localStorage.setItem(
                'iptvnator.tv.disableMovieDescriptionCache',
                '1'
            );
        const root = document.createElement('div');
        const item = media('one');
        const pending = { current: 'person:42' };
        let requests = 0;
        const client = {
            details: async (target: Media) => {
                requests++;
                return { ...target, description: 'Synthetic plot' };
            },
        } as unknown as ProviderClient;
        let selected: Media | undefined;
        let content!: ReturnType<typeof useContent>;
        const provider = { current: client };
        const current = route(item);
        function View() {
            content = useContent(
                current,
                provider,
                1,
                selected,
                (value) => {
                    selected = value;
                },
                false,
                () => undefined,
                pending,
                'source',
                { current: undefined },
                { movie: 'provider', series: 'provider' }
            );
            return null;
        }
        try {
            await act(() => render(h(View, {}), root));
            assert.equal(requests, rollback ? 0 : 1);
            assert.equal(pending.current, 'person:42');
            await act(() => new Promise<void>((done) => setTimeout(done, 220)));
            assert.equal(requests, 1);
            assert.equal(selected?.description, 'Synthetic plot');
            assert.equal(content.busy, false);
            assert.equal(pending.current, 'person:42');
        } finally {
            await act(() => render(null, root));
        }
    });
}

test('movie detail starts independently, retained description is immediate, and late owner/item results stay fenced', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const calls: {
        item: Media;
        signal: AbortSignal;
        resolve: (value: Media) => void;
    }[] = [];
    const client = {
        details: (item: Media, signal: AbortSignal) =>
            new Promise<Media>((resolve) =>
                calls.push({ item, signal, resolve })
            ),
    } as unknown as ProviderClient;
    let owner = new AbortController(),
        display: Media | undefined;
    let result!: ReturnType<typeof useMovieDescription>;
    function View({ item }: { item?: Media }) {
        result = useMovieDescription(
            route(item),
            { current: client },
            1,
            'source',
            (value) => {
                display = value;
            },
            owner.signal
        );
        return null;
    }
    const show = (item?: Media) => act(() => render(h(View, { item }), root));
    try {
        const one = media('one'),
            two = media('two');
        await show(one);
        assert.equal(
            calls.length,
            1,
            'does not wait on search debounce/full catalogue'
        );
        assert.equal(result.descriptionLoading, true);
        calls[0].resolve({ ...one, description: 'Saved exact movie' });
        await flush();
        assert.equal(display?.description, 'Saved exact movie');
        assert.equal(result.movieDetailsPending, false);
        await show();
        await show(one);
        assert.equal(
            display?.description,
            'Saved exact movie',
            'cached before second request completes'
        );
        assert.equal(calls.length, 2);
        assert.equal(result.descriptionLoading, false);
        assert.equal(result.movieDetailsPending, true);
        await show(two);
        assert.ok(calls[1].signal.aborted);
        calls[1].resolve({ ...one, description: 'stale' });
        await flush();
        assert.notEqual(display?.description, 'stale');
        const stale = calls[2];
        owner.abort();
        owner = new AbortController();
        await show(two);
        stale.resolve({ ...two, description: 'retired owner' });
        await flush();
        assert.notEqual(display?.description, 'retired owner');
        calls[3].resolve({
            ...two,
            providerId: 'foreign-provider',
            description: 'foreign description',
        });
        await flush();
        assert.notEqual(display?.description, 'foreign description');
        assert.equal(result.descriptionFailed, true);
        await act(() => result.retryDescription());
        assert.equal(calls.length, 5);
        calls[4].resolve({ ...two, description: 'x'.repeat(9000) });
        await flush();
        assert.equal(display?.description, 'x'.repeat(8192));
    } finally {
        await act(() => render(null, root));
    }
});

test('TMDB same exact query survives provider details patch without restarting or replacing playback raw', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const original = TvMetadata.prototype.enrich;
    const calls: {
        item: Media;
        signal: AbortSignal;
        resolve: (value: { item: Media; failed: boolean }) => void;
    }[] = [];
    TvMetadata.prototype.enrich = function (item, signal) {
        return new Promise((resolve) => calls.push({ item, signal, resolve }));
    };
    const settings = { enabled: true, apiKey: 'fixture-key', language: 'en' };
    let owner = new AbortController();
    let state!: ReturnType<typeof useMetadata>;
    function View({ item }: { item: Media }) {
        state = useMetadata(item, settings, owner.signal, 1);
        return null;
    }
    const show = (item: Media) => act(() => render(h(View, { item }), root));
    try {
        const one = media('one');
        await show(one);
        assert.equal(calls.length, 1);
        const provider = {
            ...one,
            description: 'Provider plot',
            raw: { details: { info: {}, movie_data: { fixture: true } } },
        };
        await show(provider);
        assert.equal(calls.length, 1);
        assert.equal(state.item?.description, 'Provider plot');
        assert.equal(calls[0].signal.aborted, false);
        const metadata = {
            tmdbId: 123,
            cast: [],
            authors: [],
            authorRole: 'Directors',
        } as NonNullable<Media['metadata']>;
        calls[0].resolve({
            item: { ...one, description: 'Verified enhanced plot', metadata },
            failed: false,
        });
        await flush();
        assert.equal(state.item?.description, 'Verified enhanced plot');
        assert.equal(state.item?.raw, provider.raw);
        const two = media('two');
        await show(two);
        assert.equal(state.item?.description, undefined);
        owner.abort();
        owner = new AbortController();
        await show(two);
        calls[1].resolve({
            item: { ...two, description: 'old owner', metadata },
            failed: false,
        });
        await flush();
        assert.notEqual(state.item?.description, 'old owner');
    } finally {
        TvMetadata.prototype.enrich = original;
        await act(() => render(null, root));
    }
});
