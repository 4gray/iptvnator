import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as access from '@iptvnator/tv/data-access';
import { initialData, identity, type Source } from '@iptvnator/tv/util';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';
import type {
    HistoryScope,
    HistoryState,
} from '@iptvnator/shared/interfaces/history-sync';

const source: Source = {
    id: 'local-source',
    libraryId: 'server-source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const library = {
    url: 'https://library.test/api',
    instanceId: 'instance',
    token: 'token',
    lastSync: 0,
    originals: {},
};
const scope = profileScope('11111111-2222-4333-8444-555555555555');
const context = {
    sourceId: 'server-source',
    provider: 'xtream' as const,
    sourceIncarnation: 'history-incarnation',
};
const address: HistoryScope = {
    ...context,
    instanceId: 'instance',
    personalScope: scope,
};
const state: HistoryState = {
    revision: 5,
    cleared: 2,
    items: [
        {
            reference: { provider: 'xtream', kind: 'movie', id: '101' },
            snapshot: { title: 'Recent film' },
            revision: 5,
            removed: false,
            removedAt: 0,
            viewedAt: 600,
        },
        {
            reference: { provider: 'xtream', kind: 'movie', id: '102' },
            snapshot: { title: 'Removed film' },
            revision: 4,
            removed: true,
            removedAt: 4,
            viewedAt: 500,
        },
        {
            reference: { provider: 'xtream', kind: 'movie', id: '103' },
            snapshot: { title: 'Cleared film' },
            revision: 2,
            removed: false,
            removedAt: 0,
            viewedAt: 400,
        },
    ],
};
const controller = new AbortController();
const fake = {
    supportsHistory: async () => true,
    historyContext: async () => context,
    activitySource: async () => source,
    historyState: async () => ({ scope: address, state }),
};

test('history rejects missing named scope, wrong incarnation, changed source credentials, and foreign items', async () => {
    assert.deepEqual(
        await access.readServerHistory(
            fake,
            source,
            'instance',
            scope,
            controller.signal
        ),
        state
    );
    for (const result of [
        { scope: { ...address, personalScope: undefined }, state },
        { scope: { ...address, sourceIncarnation: 'old' }, state },
        {
            scope: address,
            state: {
                ...state,
                items: [
                    {
                        ...state.items[0],
                        reference: {
                            provider: 'stalker',
                            kind: 'movie',
                            id: '101',
                        },
                    },
                ],
            },
        },
    ]) {
        await assert.rejects(
            access.readServerHistory(
                { ...fake, historyState: async () => result },
                source,
                'instance',
                scope,
                controller.signal
            )
        );
    }
    await assert.rejects(
        access.readServerHistory(
            {
                ...fake,
                activitySource: async () => ({
                    ...source,
                    password: 'changed',
                }),
            },
            source,
            'instance',
            scope,
            controller.signal
        )
    );
});

test('only explicit consent shows active remote history; clear/remove never erase local archive or make resume', () => {
    const base = { ...initialData(), library, sources: [source] };
    const consent = access.createHistoryConsent(base);
    const item = {
        id: identity(source, 'movie', '103'),
        sourceId: source.id,
        providerId: '103',
        kind: 'movie' as const,
        title: 'Local archive',
        raw: {},
    };
    const data = {
        ...base,
        historyReadConsent: consent,
        history: [{ item, seconds: 45, duration: 100, updated: 700 }],
    };
    const result = { ...state };
    const snapshot = { started: data, sources: [{ source, state: result }] };
    assert.deepEqual(
        access.projectServerHistory(data, snapshot).map((p) => p.item.title),
        ['Local archive', 'Recent film']
    );
    assert.equal(access.projectServerHistory(data, snapshot)[1].seconds, 0);
    assert.equal(data.history.length, 1);
    assert.deepEqual(data.positions, {});
    assert.deepEqual(
        access.projectServerHistory(
            { ...data, historyReadConsent: undefined },
            snapshot
        ),
        data.history
    );
    assert.deepEqual(
        access.projectServerHistory(
            { ...data, library: { ...library, url: 'https://other.test/api' } },
            snapshot
        ),
        data.history
    );
    assert.deepEqual(
        access.projectServerHistory(
            { ...data, historyReadConsent: access.createHistoryConsent(base) },
            snapshot
        ),
        data.history
    );
});

test('read rejects late cancellation and changed history incarnation; all HTTP requests stay scoped and no auth is sent to public identify', async (t) => {
    let resolveFinal!: (value: typeof context) => void;
    let second = false;
    const controller = new AbortController();
    const read = access.readServerHistory(
        {
            ...fake,
            historyContext: async () => {
                if (!second) {
                    second = true;
                    return context;
                }
                return new Promise<typeof context>((resolve) => {
                    resolveFinal = resolve;
                });
            },
        },
        source,
        'instance',
        scope,
        controller.signal
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    resolveFinal(context);
    await assert.rejects(read, /cancelled/);
    let calls = 0;
    await assert.rejects(
        access.readServerHistory(
            {
                ...fake,
                historyContext: async () => ({
                    ...context,
                    sourceIncarnation:
                        ++calls === 1 ? 'history-incarnation' : 'replacement',
                }),
            },
            source,
            'instance',
            scope,
            new AbortController().signal
        ),
        /changed/
    );
    const original = globalThis.fetch;
    const seen: Array<{
        path: string;
        scope: string | null;
        auth: string | null;
        instance: string | null;
        method: string;
    }> = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        seen.push({
            path: url.pathname,
            scope: url.searchParams.get('scope'),
            auth: headers.get('authorization'),
            instance: headers.get('x-iptvnator-instance-id'),
            method: init?.method ?? 'GET',
        });
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'instance',
                auth: 'token',
                capabilities: ['history-v1'],
            });
        if (url.pathname.includes('/playlists/'))
            return Response.json({
                _id: source.libraryId,
                title: source.name,
                serverUrl: source.url,
                username: source.username,
                password: source.password,
            });
        if (url.pathname.includes('/history/'))
            return Response.json({ scope: address, state });
        return Response.json(context);
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    const client = new access.ServerLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    await access.readServerHistory(
        client,
        source,
        'instance',
        scope,
        new AbortController().signal
    );
    assert.equal(seen[0].auth, null);
    assert.ok(
        seen
            .slice(1)
            .every(
                (row) =>
                    row.auth === 'Bearer token' &&
                    row.instance === 'instance' &&
                    row.method === 'GET'
            )
    );
    assert.deepEqual(
        seen
            .filter((row) => row.path.includes('/history/'))
            .map((row) => row.scope),
        [scope]
    );
});
