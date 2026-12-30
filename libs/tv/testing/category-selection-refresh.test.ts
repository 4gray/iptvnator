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
    | 'legacy'
    | 'probe-only'
    | 'offline'
    | '503'
    | '403'
    | 'bad-etag'
    | 'partial'
    | 'partial-refusal';

function sectionFailure(mode: RefreshMode, section: string) {
    if (mode === 'partial' && section === 'movie')
        return new Response('', { status: 503 });
    if (mode === 'partial-refusal' && section === 'live')
        return new Response('', { status: 503 });
    if (mode === 'partial-refusal' && section === 'movie')
        return new Response('', { status: 403 });
    return undefined;
}

function categoryRefreshFetch(
    getMode: () => RefreshMode,
    getScope: () => PersonalScope,
    onPatch: () => Response | void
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
                capabilities:
                    mode === 'legacy' ? [] : ['category-selection-v1'],
            });
        if (mode === 'probe-only') return new Response('', { status: 503 });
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
        if (init?.method === 'PATCH') {
            const response = onPatch();
            if (response) return response;
        }
        const section = url.searchParams.get('section')!;
        const failure = sectionFailure(mode, section);
        if (failure) return failure;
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
        saveFailure = 0,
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
            if (saveFailure) {
                mode = 'offline';
                return new Response('', { status: saveFailure });
            }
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
        // A failed refresh after a PATCH refusal must not restore invalid preferences.
        for (const status of [403, 409, 412, 503]) {
            saveFailure = status;
            const before = patches;
            await act(async () => {
                const saved = await current.save('movie', [
                    { categoryId: 'hidden', enabled: true },
                ]);
                assert.equal(saved, false);
            });
            await flush();
            assert.equal(patches, before + 1);
            assert.equal(current.status, status === 503 ? 'stale' : 'blocked');
            assert.equal(current.ready, status === 503);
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

test('a known legacy library stays browsable during outages only until it advertises support', async (t) => {
    browser(t);
    const oldFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = oldFetch;
    });
    let mode: RefreshMode = 'legacy';
    globalThis.fetch = categoryRefreshFetch(
        () => mode,
        () => 'shared',
        () => assert.fail('Unexpected preference write')
    );
    let key = 'first';
    const root = document.createElement('div');
    let current!: TvCategorySelection;
    function View() {
        current = useCategorySelection(
            source,
            library,
            'shared',
            key,
            () => true,
            false
        );
        return null;
    }
    const check = async (
        next: RefreshMode,
        status: TvCategorySelection['status']
    ) => {
        mode = next;
        await act(() => render(h(View, {}), root));
        await act(() => current.reload());
        await act(async () => {
            for (let i = 0; i < 8; i++) await settle();
        });
        assert.equal(current.status, status);
    };
    try {
        await check('legacy', 'legacy');
        await check('offline', 'legacy');
        await check('503', 'legacy');
        key = 'replacement';
        await check('offline', 'blocked');
        await check('legacy', 'legacy');
        await check('403', 'blocked');
        await check('legacy', 'legacy');
        await check('probe-only', 'blocked');
        await check('offline', 'blocked');
        await check('legacy', 'blocked');
        await check('ok', 'ready');
        await check('legacy', 'blocked');
    } finally {
        await act(() => render(null, root));
    }
});

test('TV categories survive access token rotation but not a replacement pairing', async (t) => {
    browser(t);
    const oldFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = oldFetch;
    });
    let mode: RefreshMode = 'ok';
    globalThis.fetch = categoryRefreshFetch(
        () => mode,
        () => 'shared',
        () => assert.fail('Unexpected preference write')
    );
    let access = {
        instanceId: library.instanceId,
        origin: new URL(library.url).origin,
        deviceKey: 'a'.repeat(43),
        provider: library.url + '/oauth/token',
        clientId: 'synthetic-client',
        accessToken: 'synthetic-access',
        refreshToken: 'synthetic-refresh',
        expiresAt: Date.now() + 300_000,
    };
    const root = document.createElement('div');
    let current!: TvCategorySelection;
    function View() {
        current = useCategorySelection(
            { ...source, searchBrowsing: 'tv' },
            { ...library, token: '', access },
            'shared',
            'direct-connection',
            () => true,
            false
        );
        return null;
    }
    const draw = async () => {
        await act(() => render(h(View, {}), root));
        await act(async () => {
            for (let i = 0; i < 8; i++) await settle();
        });
    };
    try {
        await draw();
        assert.equal(current.status, 'ready');
        mode = 'offline';
        access = { ...access, accessToken: 'rotated-access' };
        await draw();
        assert.equal(current.status, 'ready');
        access = { ...access, deviceKey: 'b'.repeat(43) };
        await draw();
        assert.equal(current.status, 'blocked');
        assert.equal(current.projections.movie, undefined);
    } finally {
        await act(() => render(null, root));
    }
});
