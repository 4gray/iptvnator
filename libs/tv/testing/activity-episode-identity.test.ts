import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as access from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    continueWatching,
    type Source,
} from '@iptvnator/tv/util';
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

test('unresolved remote episode must not fabricate a canonical ID from the displayed season', () => {
    const snapshot = {
        started: enabled,
        sources: [{ source, entries: [entry] }],
    };
    assert.equal(access.projectServerActivity(enabled, snapshot), enabled);
});

const actualId = identity(source, 'episode', '12:provider-group:201');
const wrongId = identity(source, 'episode', '12:3:201');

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

test('actual provider grouping determines watched/resume, Continue watching and the exact playback route', async () => {
    const { gateway, requests } = fixture();
    const entries = [entry, secondEntry()];
    const signal = new AbortController().signal;
    const budget = { remaining: 40 };
    const { resolved, failed } = await access.resolveActivityEpisodes(
        source,
        entries,
        enabled,
        gateway,
        signal,
        () => true,
        budget
    );
    assert.equal(failed, false);
    assert.equal(
        requests.length,
        1,
        'multiple references in one series need only one detail request'
    );
    assert.equal(budget.remaining, 39);
    const snapshot = {
        started: enabled,
        sources: [{ source, entries, resolvedEpisodes: resolved }],
    };
    const projected = access.projectServerActivity(enabled, snapshot);
    assert.equal(projected.positions[wrongId], undefined);
    assert.equal(projected.positions[actualId].seconds, 42);
    assert.equal(projected.positions[actualId].item.season, 3);
    assert.equal(
        projected.positions[
            identity(source, 'episode', '12:provider-group:202')
        ].watched,
        true
    );
    assert.equal(continueWatching(projected)[0]?.item.id, actualId);
    assert.deepEqual(enabled.positions, {});
    const provider = access.createProvider(source, gateway, async () => {
        /* no provider writes */
    });
    try {
        const stream = await provider.resolve(
            projected.positions[actualId].item,
            signal
        );
        assert.equal(
            new URL(stream.url).pathname,
            '/series/synthetic-user/synthetic-password/201.mkv'
        );
    } finally {
        provider.dispose();
    }
    assert.equal(
        requests.length,
        2,
        'playback revalidates format from exact provider group'
    );
    const cached = await access.resolveActivityEpisodes(
        source,
        entries,
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 0 },
        resolved
    );
    assert.equal(cached.failed, false);
    assert.equal(cached.resolved.size, 2);
    assert.equal(requests.length, 2);
    const otherIncarnation = {
        ...entry,
        address: { ...entry.address, sourceIncarnation: 'replacement' },
    };
    const foreign = await access.resolveActivityEpisodes(
        source,
        [otherIncarnation],
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 0 },
        resolved
    );
    assert.equal(foreign.failed, true);
    assert.equal(foreign.resolved.size, 0);
    const expired = new Map(
        Array.from(resolved, ([key, value]) => [
            key,
            { ...value, checkedAt: 0 },
        ])
    );
    const old = await access.resolveActivityEpisodes(
        source,
        entries,
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 0 },
        expired
    );
    assert.equal(old.failed, true);
    assert.equal(old.resolved.size, 0);
});

test('ambiguous provider IDs are omitted rather than guessed; cancellation does not return a map', async () => {
    const { gateway } = fixture(true);
    const abort = new AbortController();
    const ambiguous = await access.resolveActivityEpisodes(
        source,
        [entry],
        enabled,
        gateway,
        abort.signal,
        () => true,
        { remaining: 40 }
    );
    assert.equal(ambiguous.failed, true);
    assert.equal(ambiguous.resolved.size, 0);
    const request = gateway.request;
    gateway.request = async (...args) => {
        const response = await request(...args);
        abort.abort();
        return response;
    };
    await assert.rejects(
        access.resolveActivityEpisodes(
            source,
            [entry],
            enabled,
            gateway,
            abort.signal,
            () => true,
            { remaining: 40 }
        ),
        /cancelled/
    );
});

test('series requests share a strict budget, newest first, with at most two in flight', async () => {
    const entries = Array.from({ length: 5 }, (_, i): ActivityEntry => ({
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
        },
    }));
    const series: string[] = [];
    let active = 0;
    let peak = 0;
    const gateway: access.ProviderGateway = {
        clear() {
            /* no cached registrations */
        },
        async request(_source, _route, params) {
            assert.equal(params.action, 'get_series_info');
            series.push(String(params.series_id));
            peak = Math.max(peak, ++active);
            await new Promise((r) => setTimeout(r, 1));
            active--;
            return {
                episodes: {
                    'canonical-group': [
                        { id: '201', season: 3, episode_num: 5 },
                    ],
                },
            };
        },
    };
    const budget = { remaining: 3 };
    const signal = new AbortController().signal;
    const publications: access.ResolvedActivityEpisodes[] = [];
    const result = await access.resolveActivityEpisodes(
        source,
        entries,
        enabled,
        gateway,
        signal,
        () => true,
        budget,
        undefined,
        (value) => publications.push(value)
    );
    assert.deepEqual(series, ['5', '4', '3']);
    assert.equal(peak, 2);
    assert.deepEqual(
        publications.map((value) => value.size),
        [1, 2, 3]
    );
    assert.equal(budget.remaining, 0);
    assert.equal(result.resolved.size, 3);
    assert.equal(result.failed, true);
    const next = await access.resolveActivityEpisodes(
        source,
        entries,
        enabled,
        gateway,
        signal,
        () => true,
        { remaining: 2 },
        result.resolved
    );
    assert.deepEqual(series, ['5', '4', '3', '2', '1']);
    assert.equal(next.resolved.size, 5);
    assert.equal(next.failed, false);
    const snapshot = {
        started: enabled,
        sources: [{ source, entries, resolvedEpisodes: next.resolved }],
    };
    const changed = {
        ...enabled,
        sources: [{ ...source, username: 'new-account' }],
    };
    assert.equal(access.projectServerActivity(changed, snapshot), changed);
    const revoked = { ...enabled, activityReadConsent: undefined };
    assert.equal(access.projectServerActivity(revoked, snapshot), revoked);
});
