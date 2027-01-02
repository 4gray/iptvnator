import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UserDataStorage,
    freshClientStateDatabase,
    createFreshStateDatabase,
    nativeFreshStateStore,
    FRESH_STATE_KEY,
    FRESH_STATE_LIMIT,
    checkpointFingerprint,
} from '@iptvnator/tv/data-access';
import { initialData, recordProgress, type Progress } from '@iptvnator/tv/util';
import {
    owner,
    kind,
    nativeFixture,
    put,
    get,
} from './fresh-client-state-fixture';

import { liveItem, source } from './favorites-fixture';

test('simultaneous initial DB8 writes have one durable winner and no duplicate rows', async (t) => {
    const fixture = nativeFixture(t);
    const first = nativeFreshStateStore(owner);
    const second = nativeFreshStateStore(owner);
    assert.ok(first && second);
    assert.deepEqual(
        await Promise.all([
            first.getItem(FRESH_STATE_KEY),
            second.getItem(FRESH_STATE_KEY),
        ]),
        [null, null]
    );
    const values = ['first', 'second'];
    const results = await Promise.allSettled(
        values.map((value, index) =>
            (index === 0 ? first : second).setItem(FRESH_STATE_KEY, value)
        )
    );
    const winners = results.flatMap((result, index) =>
        result.status === 'fulfilled' ? [values[index]] : []
    );
    assert.equal(winners.length, 1);
    assert.equal(fixture.saved.get(kind)?.length, 1);
    const writes = fixture.calls.filter((call) => call.method === 'put');
    const ids = writes.map(
        (call) => (call.input.objects as Record<string, unknown>[])[0]._id
    );
    assert.equal(
        writes.length,
        2,
        'both writers passed the empty read before attempting the write'
    );
    assert.ok(
        ids[0] && ids[0] === ids[1],
        'the database, not a process-local mutex, fences creation'
    );
    const reloaded = nativeFreshStateStore(owner);
    assert.ok(reloaded);
    assert.equal(await reloaded.getItem(FRESH_STATE_KEY), winners[0]);
});

test('an existing generated DB8 row keeps its original ID when updated', async (t) => {
    const fixture = nativeFixture(t);
    fixture.saved.set(kind, [
        {
            _id: 'original-row',
            _rev: 1,
            _kind: kind,
            slot: 'serverclient-state-v1',
            payload: 'existing',
        },
    ]);
    const store = nativeFreshStateStore(owner);
    assert.ok(store);
    assert.equal(await store.getItem(FRESH_STATE_KEY), 'existing');
    await store.setItem(FRESH_STATE_KEY, 'updated');
    assert.equal(fixture.saved.get(kind)?.length, 1);
    assert.equal(fixture.saved.get(kind)?.[0]._id, 'original-row');
    assert.equal(await store.getItem(FRESH_STATE_KEY), 'updated');
});

test('native DB8 journal saves a checkpoint whose full snapshot exceeds the byte budget', async (t) => {
    const fixture = nativeFixture(t);
    const open = () => freshClientStateDatabase(owner);
    const clearCatalogs = t.mock.fn(async () => false);
    const storage = new UserDataStorage(clearCatalogs, open);
    const base = { ...initialData(), sources: [source] };
    await storage.write(base);
    const before = JSON.parse(String(fixture.saved.get(kind)?.[0].payload));
    const progress: Progress = {
        item: { ...liveItem, kind: 'movie', title: 'x'.repeat(150 * 1024) },
        seconds: 35,
        duration: 100,
        updated: 100,
    };
    const candidate = recordProgress(base, progress);
    assert.ok(
        Buffer.byteLength(JSON.stringify(candidate)) > FRESH_STATE_LIMIT,
        'the real full snapshot exceeds the native quota'
    );
    const checkpoint = { progress, fingerprint: checkpointFingerprint(source) };
    await storage.write(candidate, checkpoint);
    assert.equal(
        clearCatalogs.mock.callCount(),
        0,
        'DB8 has a separate byte limit'
    );
    const durable = JSON.parse(String(fixture.saved.get(kind)?.[0].payload));
    assert.deepEqual(durable.state.user, before.state.user);
    const journal = JSON.stringify(['playback-checkpoints', 'user']);
    assert.equal(durable.state[journal].length, 1);
    assert.equal(durable.state[journal][0].progress.seconds, 35);
    await storage.write(
        recordProgress(base, { ...progress, seconds: 50, updated: 101 }),
        {
            ...checkpoint,
            progress: { ...progress, seconds: 50, updated: 101 },
        }
    );
    storage.close();
    const reopened = new UserDataStorage(async () => false, open);
    assert.equal(
        (await reopened.read()).positions[progress.item.id].seconds,
        50
    );
    assert.equal((await reopened.read()).history.length, 1);
    assert.equal(fixture.saved.get(kind)?.length, 1);
    reopened.close();
});

test('Nightly native DB8 journal saves a checkpoint whose full snapshot exceeds the byte budget', async (t) => {
    const fixture = nativeFixture(t);
    const nightlyOwner = 'com.iptvnator.tv.nightly.serverclient';
    fixture.switchOwner(nightlyOwner);
    const open = () => freshClientStateDatabase(nightlyOwner);
    const nightlyKind = nightlyOwner + '.serverclient-state:1';
    const clearCatalogs = t.mock.fn(async () => false);
    const storage = new UserDataStorage(clearCatalogs, open);
    const base = { ...initialData(), sources: [source] };
    await storage.write(base);
    const before = JSON.parse(
        String(fixture.saved.get(nightlyKind)?.[0].payload)
    );
    const progress: Progress = {
        item: { ...liveItem, kind: 'movie', title: 'x'.repeat(150 * 1024) },
        seconds: 35,
        duration: 100,
        updated: 100,
    };
    const candidate = recordProgress(base, progress);
    assert.ok(
        Buffer.byteLength(JSON.stringify(candidate)) > FRESH_STATE_LIMIT,
        'the real full snapshot exceeds the native quota'
    );
    const checkpoint = { progress, fingerprint: checkpointFingerprint(source) };
    await storage.write(candidate, checkpoint);
    assert.equal(
        clearCatalogs.mock.callCount(),
        0,
        'DB8 has a separate byte limit'
    );
    const durable = JSON.parse(
        String(fixture.saved.get(nightlyKind)?.[0].payload)
    );
    assert.deepEqual(durable.state.user, before.state.user);
    const journal = JSON.stringify(['playback-checkpoints', 'user']);
    assert.equal(durable.state[journal].length, 1);
    assert.equal(durable.state[journal][0].progress.seconds, 35);
    await storage.write(
        recordProgress(base, { ...progress, seconds: 50, updated: 101 }),
        {
            ...checkpoint,
            progress: { ...progress, seconds: 50, updated: 101 },
        }
    );
    storage.close();
    const reopened = new UserDataStorage(async () => false, open);
    assert.equal(
        (await reopened.read()).positions[progress.item.id].seconds,
        50
    );
    assert.equal((await reopened.read()).history.length, 1);
    assert.equal(fixture.saved.get(nightlyKind)?.length, 1);
    reopened.close();
});

test('a colliding DB8 ID belonging to another kind is never overwritten or replaced with a random ID', async (t) => {
    const fixture = nativeFixture(t);
    const first = nativeFreshStateStore(owner);
    assert.ok(first);
    await first.getItem(FRESH_STATE_KEY);
    await first.setItem(FRESH_STATE_KEY, 'seed');
    const id = fixture.saved.get(kind)?.[0]._id;
    assert.ok(id);
    fixture.saved.delete(kind);
    const otherKind = 'com.example.other:1';
    const foreign = {
        _id: id,
        _rev: 7,
        _kind: otherKind,
        slot: 'foreign',
        payload: 'private',
    };
    fixture.saved.set(otherKind, [foreign]);
    const store = nativeFreshStateStore(owner);
    assert.ok(store);
    assert.equal(await store.getItem(FRESH_STATE_KEY), null);
    await assert.rejects(
        store.setItem(FRESH_STATE_KEY, 'ours'),
        /could not be verified/
    );
    assert.deepEqual(fixture.saved.get(otherKind), [foreign]);
    assert.equal(fixture.saved.has(kind), false);
});

test('native state accepts arrays only for valid playback journal keys', async (t) => {
    nativeFixture(t);
    const store = nativeFreshStateStore(owner);
    assert.ok(store);
    const db = await createFreshStateDatabase(store);
    await put(db, 'user', { version: 1, data: { test: 'kept' } });
    const journal = JSON.stringify(['playback-checkpoints', 'user']);
    await put(db, journal, []);
    await assert.rejects(put(db, 'user', []), /could not be verified/);
    await assert.rejects(put(db, journal, {}), /could not be verified/);
    await assert.rejects(
        put(db, JSON.stringify(['playback-checkpoints', 'unknown']), []),
        /could not be verified/
    );
    assert.deepEqual(await get(db, 'user'), {
        version: 1,
        data: { test: 'kept' },
    });
    assert.deepEqual(await get(db, journal), []);
    db.close();
});

test('oversize named profile checkpoint uses its own native journal and restores without changing Default', async (t) => {
    const fixture = nativeFixture(t);
    const open = () => freshClientStateDatabase(owner);
    const clearCatalogs = t.mock.fn(async () => false);
    const storage = new UserDataStorage(clearCatalogs, open);
    const library = {
        url: 'https://synthetic.test/api',
        token: 'x'.repeat(43),
        instanceId: 'fixture',
        lastSync: 0,
        originals: {},
    };
    const profile = {
        id: '85a3e9fd-d91b-4752-ac3d-676ec17aab23',
        scope: 'profile:85a3e9fd-d91b-4752-ac3d-676ec17aab23' as const,
        name: 'Synthetic Adult',
        colour: '#123456',
        hasPin: false,
        kids: false,
        sortOrder: 1,
    };
    const base = { ...initialData(), sources: [source], library };
    await storage.write(base);
    const progress: Progress = {
        item: { ...liveItem, kind: 'movie', title: 'x'.repeat(150 * 1024) },
        seconds: 35,
        duration: 100,
        updated: 100,
    };
    await storage.updateProfileState(
        library,
        profile,
        (state) => ({
            ...state,
            history: [progress],
            positions: { [progress.item.id]: progress },
        }),
        { progress, fingerprint: checkpointFingerprint(source) }
    );
    storage.close();
    const reopened = new UserDataStorage(async () => false, open);
    assert.deepEqual((await reopened.read()).positions, {});
    assert.equal(
        (await reopened.readProfileState(library, profile)).positions[
            progress.item.id
        ].seconds,
        35
    );
    assert.equal(
        clearCatalogs.mock.callCount(),
        0,
        'DB8 has a separate byte limit'
    );
    const durable = JSON.parse(String(fixture.saved.get(kind)?.[0].payload));
    const journals = Object.keys(durable.state).filter((key) =>
        key.includes('playback-checkpoints')
    );
    assert.equal(journals.length, 1);
    assert.match(journals[0], /profile-personal-state/);
    reopened.close();
});
