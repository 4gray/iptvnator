import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivitySyncClient } from '@iptvnator/shared/sync/activity';
import {
    activityAddressKey,
    applyActivityOperation,
    emptyActivityState,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    activityWriteEnabled,
    createActivityReadConsent,
    TvActivityWriter,
    tvActivityPosition,
    type PlayerSaveScope,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic library',
    url: 'https://source.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const movie: Media = {
    kind: 'movie',
    id: identity(source, 'movie', '101'),
    sourceId: source.id,
    providerId: '101',
    title: 'Synthetic movie',
    raw: {},
};
const library = {
    url: 'https://library.test/api',
    token: 'synthetic',
    instanceId: 'instance',
    lastSync: 0,
    originals: {},
};
const ctx = {
    sourceId: 'source',
    sourceIncarnation: 'incarnation',
    provider: 'xtream' as const,
};
const data = {
    ...initialData(),
    library,
    sources: [source],
    activityDeviceId: 'synthetic-tv',
};
const memory = (): ActivityLocalStore => {
    const records = new Map<
        string,
        { address: ActivityAddress; record: ActivityLocalRecord }
    >();
    return {
        read: async (address) =>
            records.get(activityAddressKey(address))?.record ?? null,
        mutate: async (address, change) => {
            const record = change(
                records.get(activityAddressKey(address))?.record ?? null
            );
            records.set(activityAddressKey(address), { address, record });
            return record;
        },
        entries: async (id) =>
            [...records.values()].filter((row) => row.address.sourceId === id),
        pending: async () =>
            [...records.values()].flatMap((row) => row.record.pending),
    };
};

test('read consent alone cannot construct the outbound client; canonical Xtream identity is never guessed', () => {
    const read = {
        ...data,
        activityReadConsent: createActivityReadConsent(data),
    };
    assert.equal(activityWriteEnabled(read), false);
    assert.throws(
        () =>
            new TvActivityWriter({
                started: read,
                current: () => read,
                owns: () => true,
                signal: new AbortController().signal,
                status: () => undefined,
                changed: () => undefined,
                remember: () => undefined,
            })
    );
    const position = tvActivityPosition(source, movie)!;
    assert.deepEqual(position.activityIdentity, {
        provider: 'xtream',
        kind: 'vod',
        id: '101',
    });
    const episode = {
        ...movie,
        kind: 'episode' as const,
        providerId: '201',
        parentId: identity(source, 'series', '12'),
        season: 2,
        episode: 4,
    };
    assert.deepEqual(tvActivityPosition(source, episode)?.activityIdentity, {
        provider: 'xtream',
        kind: 'episode',
        id: '201',
        seriesId: '12',
    });
    assert.equal(
        tvActivityPosition(source, { ...episode, parentId: 'unknown' }),
        undefined
    );
    assert.equal(
        tvActivityPosition(source, { ...movie, providerId: 'non-numeric' }),
        undefined
    );
});

test('shared engine queues confirmed checkpoints offline and resumes delivery in order without uploading unwatch', async () => {
    const started: UserData = {
        ...data,
        activityReadConsent: createActivityReadConsent(data, true),
    };
    assert.equal(activityWriteEnabled(started), true);
    let current = started;
    let online = false;
    let remote = emptyActivityState();
    const operations: string[] = [];
    const store = memory();
    const status: string[] = [];
    const abort = new AbortController();
    const writer = new TvActivityWriter(
        {
            started,
            current: () => current,
            owns: () => true,
            signal: abort.signal,
            status: (value) => status.push(value),
            changed: () => undefined,
            remember: () => undefined,
        },
        store,
        {
            contexts: () => [ctx],
            hasContext: () => true,
            contextBindings: () => [{ localId: source.id, ...ctx }],
            completeLists: new Set(['source']),
            request: async (request) => {
                if (!online) throw new Error('Synthetic outage');
                if (request.operation === 'activity-context')
                    return { status: 200, body: ctx };
                if (request.operation === 'activity-list')
                    return { status: 200, body: { entries: [] } };
                if (request.operation === 'activity-apply') {
                    operations.push(request.activity!.operation!.kind);
                    const result = applyActivityOperation(
                        remote,
                        request.activity!.operation!
                    );
                    remote = result.state;
                    return { status: 200, body: result };
                }
                return { status: 200, body: remote };
            },
        }
    );
    assert.ok(writer.client instanceof ActivitySyncClient);
    const local: PlayerSaveScope = {
        owns: () => true,
        save: async (progress, after) => {
            current = {
                ...current,
                positions: {
                    ...current.positions,
                    [progress.item.id]: progress,
                },
            };
            await after?.();
        },
    };
    try {
        const playback = writer.playback(movie, local);
        await playback.save({
            item: movie,
            seconds: 6,
            duration: 30,
            updated: Date.now(),
        });
        await writer.client.flush();
        assert.equal(current.positions[movie.id].seconds, 6);
        assert.deepEqual(operations, []);
        assert.ok(
            (await store.pending()).some(
                (intent) => intent.operation.kind === 'begin'
            )
        );
        assert.ok(
            (await store.pending()).some(
                (intent) => intent.operation.kind === 'checkpoint'
            )
        );
        online = true;
        await writer.refresh();
        assert.deepEqual(operations, ['begin', 'checkpoint']);
        assert.equal(remote.resume?.positionSeconds, 6);
        assert.equal((await store.pending()).length, 0);
        await writer.command(movie, 'watched');
        await writer.client.flush();
        assert.equal(remote.watched, true);
        await writer.command(movie, 'unwatched');
        await writer.client.flush();
        assert.equal(remote.watched, true);
        assert.ok(status.includes('local-only'));
        assert.equal(operations.at(-1), 'mark-watched');
        await writer.command(movie, 'reset');
        await writer.client.flush();
        assert.equal(remote.resume, null);
        assert.equal(remote.watched, false);
    } finally {
        writer.dispose();
    }
});
