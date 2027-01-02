import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as access from '@iptvnator/tv/data-access';
import { identity, initialData, type Source } from '@iptvnator/tv/util';
import type { ActivityEntry } from '@iptvnator/tv/data-access';

const source: Source = {
    id: 'synthetic-tv-source',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic source',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const bare = {
    ...initialData(),
    library: {
        url: 'https://library.test/api',
        instanceId: 'instance',
        token: 'token',
        lastSync: 0,
        originals: {},
    },
    sources: [source],
};
const enabled = {
    ...bare,
    activityReadConsent: access.createActivityReadConsent(bare),
};
const entry: ActivityEntry = {
    address: {
        instanceId: 'instance',
        scope: 'shared',
        sourceId: 'source',
        sourceIncarnation: 'incarnation',
        content: {
            provider: 'xtream',
            kind: 'episode',
            seriesId: '12',
            id: '201',
        },
    },
    state: {
        revision: 2,
        generation: 1,
        owner: null,
        resume: { positionSeconds: 42, durationSeconds: 100 },
        watched: false,
        watchedOrigin: null,
        updatedAt: '2026-01-01T00:00:00.000Z',
        positionMetadata: {
            contentXtreamId: 201,
            seriesXtreamId: 12,
            seasonNumber: 3,
            episodeNumber: 5,
            title: 'Synthetic episode',
        },
    },
};

const actualId = identity(source, 'episode', '12:provider-group:201');

function fixture(duplicate = false) {
    const requests: Record<string, string | number>[] = [];
    const gateway: access.ProviderGateway = {
        clear() {
            /* no cached registrations */
        },
        async request(sourceArg, route, params) {
            assert.equal(sourceArg, source);
            assert.equal(route, 'xtream');
            requests.push(params);
            assert.equal(params.action, 'get_series_info');
            assert.equal(String(params.series_id), '12');
            return {
                info: { name: 'Synthetic series' },
                episodes: {
                    'provider-group': [
                        {
                            id: '201',
                            season: 3,
                            episode_num: 5,
                            title: 'Synthetic episode',
                            container_extension: 'mkv',
                        },
                        {
                            id: '202',
                            season: 3,
                            episode_num: 6,
                            title: 'Synthetic next episode',
                            container_extension: 'mp4',
                        },
                    ],
                    ...(duplicate
                        ? {
                              other: [
                                  {
                                      id: '201',
                                      season: 3,
                                      episode_num: 5,
                                      container_extension: 'mp4',
                                  },
                              ],
                          }
                        : {}),
                },
            };
        },
    };
    return { requests, gateway };
}

function secondEntry(): ActivityEntry {
    return {
        ...entry,
        address: {
            ...entry.address,
            content: {
                provider: 'xtream',
                kind: 'episode',
                seriesId: '12',
                id: '202',
            },
        },
        state: {
            ...entry.state,
            watched: true,
            watchedOrigin: 'manual',
            resume: null,
            positionMetadata: undefined,
        },
    };
}

test('same verified source values keep the activity refresh key across cloned repository snapshots', () => {
    const other = { ...source, id: 'other', libraryId: 'other' };
    const original = access.activitySourceSetKey([source, other]);
    assert.equal(
        access.activitySourceSetKey([{ ...other }, { ...source }]),
        original
    );
    assert.notEqual(
        access.activitySourceSetKey([
            { ...source, password: 'changed' },
            other,
        ]),
        original
    );
    assert.notEqual(
        access.activitySourceSetKey([
            { ...source, searchBrowsing: 'server' },
            other,
        ]),
        original
    );
    assert.notEqual(access.activitySourceSetKey([source]), original);
});

test('old unfinished episodes take precedence over newer watched entries when the lookup budget is limited', async () => {
    const finished: ActivityEntry = {
        ...entry,
        address: {
            ...entry.address,
            content: {
                provider: 'xtream',
                kind: 'episode',
                seriesId: '99',
                id: '201',
            },
        },
        state: {
            ...entry.state,
            watched: true,
            watchedOrigin: 'manual',
            resume: null,
            updatedAt: '2026-02-01T00:00:00.000Z',
        },
    };
    const { gateway, requests } = fixture();
    const result = await access.resolveActivityEpisodes(
        source,
        [finished, entry],
        enabled,
        gateway,
        new AbortController().signal,
        () => true,
        { remaining: 1 }
    );
    assert.equal(requests.length, 1);
    assert.equal(String(requests[0].series_id), '12');
    assert.equal(result.resolved.size, 1);
    assert.equal(
        access.projectServerActivity(enabled, {
            started: enabled,
            sources: [
                {
                    source,
                    entries: [finished, entry],
                    resolvedEpisodes: result.resolved,
                },
            ],
        }).positions[actualId].seconds,
        42
    );
});

test('same-owner display retains verified episode during refresh, but changed incarnation or ambiguous provider response cannot retain it', async () => {
    const { gateway } = fixture();
    const signal = new AbortController().signal;
    const initial = await access.resolveActivityEpisodes(
        source,
        [entry],
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 1 }
    );
    const expired = new Map(
        Array.from(initial.resolved, ([key, value]) => [
            key,
            { ...value, checkedAt: 0 },
        ])
    );
    const display = access.currentEpisodeMappings([entry], expired, true);
    assert.equal(display.size, 1);
    const foreign = {
        ...entry,
        address: { ...entry.address, sourceIncarnation: 'other' },
    };
    assert.equal(
        access.currentEpisodeMappings([foreign], expired, true).size,
        0
    );
    const queued = await access.resolveActivityEpisodes(
        source,
        [entry],
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 0 },
        expired,
        undefined,
        true
    );
    assert.equal(queued.resolved.size, 1);
    const publications: number[] = [];
    const ambiguous = await access.resolveActivityEpisodes(
        source,
        [entry],
        enabled,
        fixture(true).gateway,
        signal,
        () => true,
        { remaining: 1 },
        expired,
        (value) => publications.push(value.size),
        true
    );
    assert.equal(ambiguous.resolved.size, 0);
    assert.deepEqual(publications, [0]);
});

test('large compact remote activity supplies every eligible display-only resume, with no canonical guesses or provider calls', () => {
    const entries = Array.from({ length: 295 }, (_, i): ActivityEntry => ({
        ...entry,
        address: {
            ...entry.address,
            content: {
                provider: 'xtream',
                kind: 'episode',
                seriesId: String(i + 1),
                id: '201',
            },
        },
        state: {
            ...entry.state,
            updatedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
            resume: i < 40 ? entry.state.resume : null,
            watched: i >= 40,
            watchedOrigin: i >= 40 ? 'manual' : null,
        },
    }));
    const snapshot = { started: enabled, sources: [{ source, entries }] };
    const previews = access.activityResumePreviews(enabled, snapshot);
    assert.equal(previews.length, 40);
    assert.equal(previews[0].item.parentId, identity(source, 'series', '40'));
    assert.ok(
        previews.every(
            (p) =>
                p.item.activityPreviewKey &&
                p.item.id.startsWith('activity-preview:')
        )
    );
    assert.deepEqual(enabled.positions, {});
    assert.equal(access.projectServerActivity(enabled, snapshot), enabled);
    assert.ok(access.findActivityPreview(enabled, snapshot, previews[0].item));
    assert.equal(
        access.findActivityPreview(enabled, snapshot, {
            ...previews[0].item,
            providerId: 'different',
        }),
        undefined
    );
    assert.equal(
        access.findActivityPreview(
            { ...enabled, activityReadConsent: undefined },
            snapshot,
            previews[0].item
        ),
        undefined
    );
});

test('only the already opened canonical provider episode list projects watched and resume and retires its display preview', () => {
    const entries = [entry, secondEntry()];
    const snapshot = { started: enabled, sources: [{ source, entries }] };
    assert.equal(access.activityResumePreviews(enabled, snapshot).length, 1);
    const episodes = ['201', '202'].map((id) => ({
        id: identity(source, 'episode', `12:provider-group:${id}`),
        kind: 'episode' as const,
        providerId: id,
        sourceId: source.id,
        parentId: identity(source, 'series', '12'),
        title: id,
        raw: {},
    }));
    const observed = access.observeActivityEpisodes(
        enabled,
        snapshot,
        episodes
    )!;
    assert.equal(access.activityResumePreviews(enabled, observed).length, 0);
    const projected = access.projectServerActivity(enabled, observed);
    assert.equal(projected.positions[actualId].seconds, 42);
    assert.equal(projected.positions[episodes[1].id].watched, true);
    assert.equal(
        access.observeActivityEpisodes(enabled, observed, episodes),
        observed
    );
    assert.deepEqual(enabled.positions, {});
    const wrong = {
        ...entry,
        address: {
            ...entry.address,
            scope: 'profile:11111111-2222-4333-8444-555555555555' as const,
        },
    };
    const foreign = {
        started: enabled,
        sources: [{ source, entries: [wrong] }],
    };
    assert.equal(access.activityResumePreviews(enabled, foreign).length, 0);
    assert.equal(
        access.observeActivityEpisodes(enabled, foreign, episodes),
        foreign
    );
});
