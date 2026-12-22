import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as access from '@iptvnator/tv/data-access';
import type {
    ActivityAddress,
    ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';
import {
    initialData,
    identity,
    continueWatching,
    setWatchState,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-tv-source',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic source',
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
const address: ActivityAddress = {
    instanceId: library.instanceId,
    scope,
    sourceId: 'source',
    sourceIncarnation: 'activity-incarnation',
    content: { provider: 'xtream', kind: 'vod', id: '101' },
};
const state: ActivityState = {
    revision: 2,
    generation: 1,
    owner: null,
    resume: { positionSeconds: 42, durationSeconds: 100 },
    watched: false,
    watchedOrigin: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    positionMetadata: { contentXtreamId: 101, title: 'Synthetic movie' },
};
const context = {
    sourceId: 'source',
    sourceIncarnation: address.sourceIncarnation,
    provider: 'xtream',
};

test('read-only activity sends named scope on every page with verified context and no writes', async (t) => {
    const original = globalThis.fetch;
    const requests: Array<{ url: URL; method: string }> = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        requests.push({ url, method: init?.method || 'GET' });
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: library.instanceId,
                auth: 'token',
                capabilities: ['activity-v1'],
            });
        if (url.pathname.endsWith('/playlists/source'))
            return Response.json({
                _id: 'source',
                title: source.name,
                serverUrl: source.url,
                username: source.username,
                password: source.password,
            });
        if (url.pathname.endsWith('/items'))
            return Response.json({
                entries: [
                    {
                        address: url.searchParams.has('cursor')
                            ? {
                                  ...address,
                                  content: { ...address.content, id: '102' },
                              }
                            : address,
                        state,
                    },
                ],
                ...(!url.searchParams.has('cursor') ? { cursor: 'next' } : {}),
            });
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
    const rows = await access.readServerActivity(
        client,
        source,
        library.instanceId,
        scope,
        new AbortController().signal
    );
    assert.equal(rows.length, 2);
    assert.ok(requests.every((r) => r.method === 'GET'));
    const pages = requests.filter((r) => r.url.pathname.endsWith('/items'));
    assert.deepEqual(
        pages.map((r) => r.url.searchParams.get('scope')),
        [scope, scope]
    );
    assert.equal(pages[1].url.searchParams.get('cursor'), 'next');
});

test('activity projection remains local-only until explicitly enabled and never mutates persisted positions', async () => {
    const data = { ...initialData(), library, sources: [source] };
    const itemId = identity(source, 'movie', '101');
    assert.equal(access.activityReadEnabled(data), false);
    const local = {
        ...data,
        activityReadConsent: access.createActivityReadConsent(data),
    };
    const defaultRow = {
        address: { ...address, scope: 'shared' as const },
        state,
    };
    const snapshot = {
        started: local,
        sources: [{ source, entries: [defaultRow] }],
    };
    const projected = access.projectServerActivity(local, snapshot);
    assert.equal(projected.positions[itemId].seconds, 42);
    assert.equal(local.positions[itemId], undefined);
    assert.equal(
        projected.history.length,
        0,
        'activity must not import recently-viewed history'
    );
    assert.equal(access.projectServerActivity(data, snapshot), data);
    const fromLocal = {
        ...local,
        positions: {
            [itemId]: {
                item: projected.positions[itemId].item,
                seconds: 7,
                duration: 100,
                updated: Date.UTC(2026, 0, 2),
            },
        },
    };
    assert.equal(
        access.projectServerActivity(fromLocal, snapshot).positions[itemId]
            .seconds,
        7
    );
});

test('foreign scopes, changed source incarnations, duplicate cursors, unsupported capability and cancellation fail closed', async () => {
    const controller = new AbortController();
    const client = {
        supportsActivity: async () => true,
        activitySource: async () => source,
        activityContext: async () => context,
        activityPage: async () => ({ entries: [{ address, state }] }),
    };
    const read = (
        override: Partial<typeof client>,
        signal = new AbortController().signal
    ) =>
        access.readServerActivity(
            { ...client, ...override },
            source,
            library.instanceId,
            scope,
            signal
        );
    for (const foreign of [
        { ...address, scope: 'shared' as const },
        { ...address, instanceId: 'different' },
        { ...address, sourceIncarnation: 'old-incarnation' },
    ])
        await assert.rejects(
            read({
                activityPage: async () => ({
                    entries: [{ address: foreign, state }],
                }),
            })
        );
    await assert.rejects(
        read({
            activitySource: async () => ({ ...source, password: 'changed' }),
        })
    );
    let contextReads = 0;
    await assert.rejects(
        read({
            activityContext: async () =>
                ++contextReads === 1
                    ? context
                    : { ...context, sourceIncarnation: 'changed' },
        })
    );
    await assert.rejects(
        read({ activityPage: async () => ({ entries: [], cursor: 'repeat' }) })
    );
    let attempted = false;
    await assert.rejects(
        read({
            supportsActivity: async () => false,
            activityPage: async () => {
                attempted = true;
                return { entries: [] };
            },
        })
    );
    assert.equal(attempted, false);
    await assert.rejects(
        read(
            {
                activityPage: async () => {
                    controller.abort();
                    return { entries: [{ address, state }] };
                },
            },
            controller.signal
        )
    );
});

test('projected watched state and remote episode identity are read-only, and newer local manual changes prevail', () => {
    const data = { ...initialData(), library, sources: [source] };
    const enabled = {
        ...data,
        activityReadConsent: access.createActivityReadConsent(data),
    };
    const watched = {
        ...state,
        watched: true,
        watchedOrigin: 'manual' as const,
    };
    const film = {
        address: { ...address, scope: 'shared' as const },
        state: watched,
    };
    const episode = {
        address: {
            ...film.address,
            content: {
                provider: 'xtream' as const,
                kind: 'episode' as const,
                seriesId: '12',
                id: '201',
            },
        },
        state: {
            ...state,
            positionMetadata: {
                contentXtreamId: 201,
                seriesXtreamId: 12,
                seasonNumber: 3,
                episodeNumber: 5,
                title: 'Synthetic episode',
            },
        },
    };
    const snapshot = {
        started: enabled,
        sources: [{ source, entries: [film, episode] }],
    };
    const projected = access.projectServerActivity(enabled, snapshot);
    const id = identity(source, 'movie', '101');
    const episodeId = identity(source, 'episode', '12:3:201');
    assert.equal(projected.positions[id].watched, true);
    assert.equal(projected.positions[episodeId].item.episode, 5);
    assert.equal(projected.positions[episodeId].seconds, 42);
    assert.equal(projected.history.length, 0);
    const old = {
        ...enabled,
        activityReadConsent: access.createActivityReadConsent(enabled),
    };
    assert.equal(
        access.projectServerActivity(old, snapshot),
        old,
        'later consent cannot adopt earlier read'
    );
    const localReset = {
        ...enabled,
        positions: {
            [id]: {
                item: projected.positions[id].item,
                seconds: 0,
                duration: 0,
                updated: 0,
                revision: 1,
                reset: true,
                activityLocalModifiedAt: Date.UTC(2026, 0, 2),
            },
        },
    };
    assert.equal(
        access.projectServerActivity(localReset, snapshot).positions[id].reset,
        true
    );
    const replaced = {
        ...enabled,
        sources: [{ ...source, username: 'other-account' }],
    };
    assert.equal(access.projectServerActivity(replaced, snapshot), replaced);
    const otherLibrary = {
        ...enabled,
        library: { ...library, url: 'https://other.test/api' },
    };
    assert.equal(
        access.projectServerActivity(otherLibrary, snapshot),
        otherLibrary
    );
});

test('late upstream checkpoint does not overwrite newer local play; local actions made while opted out keep their fence', () => {
    const base = { ...initialData(), library, sources: [source] };
    const enabled = {
        ...base,
        activityReadConsent: access.createActivityReadConsent(base),
    };
    const defaultAddress = { ...address, scope: 'shared' as const };
    const read = {
        started: enabled,
        sources: [{ source, entries: [{ address: defaultAddress, state }] }],
    };
    const first = access.projectServerActivity(enabled, read);
    const id = identity(source, 'movie', '101');
    assert.equal(
        continueWatching(first)[0].item.id,
        id,
        'remote resume appears in Continue watching, not History'
    );
    assert.equal(first.history.length, 0);
    const local = setWatchState(
        base,
        first.positions[id].item,
        'reset',
        Date.UTC(2026, 0, 2)
    );
    const reenabled = {
        ...local,
        activityReadConsent: access.createActivityReadConsent(local),
    };
    const staleReceipt = {
        ...state,
        updatedAt: '2026-01-03T00:00:00.000Z',
        positionMetadata: {
            ...state.positionMetadata!,
            playedAt: '2026-01-01T00:00:00.000Z',
        },
    };
    const projected = access.projectServerActivity(reenabled, {
        started: reenabled,
        sources: [
            {
                source,
                entries: [{ address: defaultAddress, state: staleReceipt }],
            },
        ],
    });
    assert.equal(projected.positions[id].reset, true);
    assert.equal(projected.positions[id].activityRemote, undefined);
});

test('activity consent binds only a canonical credential-free library URL', () => {
    const data = {
        ...initialData(),
        library: { ...library, url: library.url + '/' },
        sources: [source],
    };
    const consent = access.createActivityReadConsent(data);
    assert.equal(consent.url, library.url);
    assert.equal(
        access.activityReadEnabled({ ...data, activityReadConsent: consent }),
        true
    );
    assert.throws(() =>
        access.createActivityReadConsent({
            ...data,
            library: {
                ...library,
                url: 'https://synthetic:credential@library.test/api',
            },
        })
    );
});
