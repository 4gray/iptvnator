import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    useCategorySelection,
    type TvCategorySelection,
} from '@iptvnator/tv/feature';
import { source, library } from './server-catalog-fixture';
import { browser } from './dom';
import { settle } from './catalog-fixtures';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';

type RefreshMode =
    | 'ok'
    | 'offline'
    | '503'
    | '403'
    | 'bad-etag'
    | 'partial'
    | 'partial-refusal';

function categoryRefreshFetch(
    getMode: () => RefreshMode,
    getScope: () => PersonalScope,
    onPatch: () => void
): typeof fetch {
    return async (input, init) => {
        const mode = getMode();
        const scope = getScope();
        const url = new URL(String(input));
        if (mode === 'offline')
            throw new TypeError('synthetic network unavailable');
        if (mode === '503') return new Response('', { status: 503 });
        if (mode === '403') return new Response('', { status: 403 });
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                storage: 'server',
                apiVersion: 1,
                instanceId: library.instanceId,
                auth: 'token',
                capabilities: ['category-selection-v1'],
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
                { headers: { ETag: '"source"' } }
            );
        assert.ok(url.pathname.endsWith('/category-selection'));
        if (init?.method === 'PATCH') onPatch();
        const section = url.searchParams.get('section')!;
        if (mode === 'partial' && section === 'movie')
            return new Response('', { status: 503 });
        if (mode === 'partial-refusal' && section === 'live')
            return new Response('', { status: 503 });
        if (mode === 'partial-refusal' && section === 'movie')
            return new Response('', { status: 403 });
        const etag =
            mode === 'partial' && section === 'live' ? '"new"' : '"preference"';
        return Response.json(
            {
                version: 1,
                address: {
                    instanceId: library.instanceId,
                    sourceId: source.libraryId,
                    sourceIncarnation: 'incarnation',
                    provider: 'xtream',
                    section,
                    scope,
                },
                baseline: {
                    revision: mode === 'partial' ? 2 : 1,
                    defaultEnabled: false,
                    choices: [{ categoryId: 'selected', enabled: true }],
                },
                overrides:
                    scope === 'shared' ? null : { revision: 0, choices: [] },
                etag,
            },
            { headers: { ETag: mode === 'bad-etag' ? '"invalid"' : etag } }
        );
    };
}

test('verified category selections survive transient reads only; scope, conflict, refusal and changed partial refresh block', async (t) => {
    browser(t);
    const oldFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = oldFetch;
    });
    let mode: RefreshMode = 'ok';
    let patches = 0,
        scope: PersonalScope = 'shared',
        key = 'connection',
        owned = true;
    const root = document.createElement('div');
    let current!: TvCategorySelection;
    globalThis.fetch = categoryRefreshFetch(
        () => mode,
        () => scope,
        () => {
            patches++;
        }
    );
    function View() {
        current = useCategorySelection(
            source,
            library,
            scope,
            key,
            () => owned,
            false
        );
        return null;
    }
    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 8; i++) await settle();
        });
    };
    const draw = async () => {
        await act(() => render(h(View, {}), root));
        await flush();
    };
    const refresh = async () => {
        await act(() => current.reload());
        await flush();
    };
    try {
        await draw();
        assert.equal(current.status, 'ready');
        assert.equal(current.projections.movie?.allows('selected'), true);
        for (const failure of ['offline', '503'] as const) {
            mode = failure;
            await refresh();
            assert.equal(current.status, 'stale');
            assert.equal(current.ready, true);
            assert.equal(current.projections.movie?.allows('hidden'), false);
            assert.equal(
                await current.save('movie', [
                    { categoryId: 'hidden', enabled: true },
                ]),
                false
            );
            assert.equal(patches, 0);
            mode = 'ok';
            await refresh();
            assert.equal(current.status, 'ready');
        }
        mode = 'partial';
        await refresh();
        assert.equal(current.status, 'blocked');
        assert.equal(current.ready, false);
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = 'partial-refusal';
        await refresh();
        assert.equal(current.status, 'blocked');
        assert.equal(current.ready, false);
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = '403';
        await refresh();
        assert.equal(current.status, 'blocked');
        assert.equal(current.ready, false);
        mode = '503';
        await refresh();
        assert.equal(current.status, 'blocked');
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = 'bad-etag';
        await refresh();
        assert.equal(current.status, 'blocked');
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = '503';
        await act(() => current.projections.movie?.onConflict?.());
        await flush();
        assert.equal(current.status, 'blocked');
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = 'offline';
        scope = 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
        await draw();
        assert.equal(current.status, 'blocked');
        assert.equal(current.projections.movie, undefined);
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        mode = 'offline';
        key = 'replacement';
        await draw();
        assert.equal(current.status, 'blocked');
        assert.equal(current.projections.movie, undefined);
        mode = 'ok';
        await refresh();
        assert.equal(current.status, 'ready');
        owned = false;
        await draw();
        assert.equal(current.ready, false);
    } finally {
        await act(() => render(null, root));
    }
});
