import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    UserDataStorage,
    UserDataRepository,
    ProfileRuntime,
    checkpointFingerprint,
} from '@iptvnator/tv/data-access';
import { type Progress } from '@iptvnator/tv/util';
import {
    a,
    aId,
    b,
    bId,
    setup,
    server,
    signal,
} from './profile-runtime-fixture';
import { liveItem } from './favorites-fixture';
import { settle, source as catalogSource } from './catalog-fixtures';
import type { FakeIndexedDb } from './fake-idb';

const progress: Progress = {
    item: { ...liveItem, kind: 'movie' },
    seconds: 25,
    duration: 100,
    updated: 100,
};
const quota = () => new DOMException('Synthetic quota', 'QuotaExceededError');
const runtimeFor = (repo: UserDataRepository) =>
    new ProfileRuntime(
        repo,
        { stop: () => undefined, clearDiagnostic: () => undefined },
        () => undefined
    );
async function held(db: FakeIndexedDb) {
    for (let i = 0; i < 200 && !db.held.length; i++) await settle();
    assert.equal(db.held.length, 1);
}

for (const named of [false, true]) {
    test(`quota recovery keeps ${named ? 'named' : 'Default'} playback durable and coalesces only its compact journal`, async (t) => {
        server(t);
        const { db, storage: reader, library } = await setup(t);
        let evictions = 0;
        const storage = new UserDataStorage(async () => {
            evictions++;
            return false;
        });
        const repo = new UserDataRepository(storage, () => undefined);
        await repo.load();
        const runtime = runtimeFor(repo);
        if (named) await runtime.activate(aId, '1234', signal());
        const before = await reader.read();
        const beforeA = await reader.readProfileState(library, a);
        const beforeB = await reader.readProfileState(library, b);
        const capture = runtime.capture();
        const read = () =>
            named ? reader.readProfileState(library, a) : reader.read();
        let synced = 0;
        db.hold = (tx) => tx.mode === 'readwrite';
        const saving = capture.playback.save(progress, async () => {
            synced++;
        });
        await held(db);
        assert.deepEqual(repo.data.positions, {});
        assert.equal(synced, 0);
        db.hold = undefined;
        db.release(quota());
        await saving;
        assert.equal(evictions, 1);
        assert.equal(synced, 1);
        assert.equal((await read()).positions[progress.item.id].seconds, 25);
        // Repeated checkpoints during the cooldown coalesce by title, not a
        // rewrite of the large Default/named state or another eviction attempt.
        const records = db.records('state');
        const journal = [...records.values()].find((entry) =>
            String(entry.key).includes('playback-checkpoints')
        );
        assert.ok(journal);
        const base = [...records.values()].find((entry) =>
            named
                ? String(entry.key).includes('profile-personal-state') &&
                  !String(entry.key).includes('playback-checkpoints')
                : entry.key === 'user'
        );
        const baseBefore = structuredClone(base?.value);
        for (const seconds of [30, 40, 50])
            await capture.playback.save({
                ...progress,
                seconds,
                updated: 100 + seconds,
            });
        assert.equal(evictions, 1);
        assert.deepEqual(
            base ? records.get(JSON.stringify(base.key))?.value : undefined,
            baseBefore
        );
        assert.equal(
            (records.get(JSON.stringify(journal.key))?.value as unknown[])
                .length,
            1
        );
        const reopened = new UserDataStorage();
        assert.equal(
            (named
                ? await reopened.readProfileState(library, a)
                : await reopened.read()
            ).positions[progress.item.id].seconds,
            50
        );
        assert.deepEqual(await reader.readProfileState(library, b), beforeB);
        if (named) assert.deepEqual(await reader.read(), before);
        else
            assert.deepEqual(
                await reader.readProfileState(library, a),
                beforeA
            );
        await capture.update((data) => ({ ...data, favoriteScope: 'current' }));
        assert.equal((await read()).favoriteScope, 'current');
        assert.equal((await read()).positions[progress.item.id].seconds, 50);
        assert.ok(
            ![...records.values()].some((entry) =>
                String(entry.key).includes('playback-checkpoints')
            )
        );
        await runtime.activate(bId, '', signal());
        await assert.rejects(
            capture.playback.save({ ...progress, seconds: 99 })
        );
        assert.deepEqual(await reader.readProfileState(library, b), beforeB);
    });
}

test('failed journal commit never publishes progress or triggers its durable sync callback', async (t) => {
    server(t);
    const { db, storage: reader } = await setup(t);
    const storage = new UserDataStorage(async () => false);
    const repo = new UserDataRepository(storage, () => undefined);
    await repo.load();
    let synced = false;
    db.hold = (tx) => tx.mode === 'readwrite';
    const saving = runtimeFor(repo)
        .capture()
        .playback.save(progress, async () => {
            synced = true;
        });
    const rejected = assert.rejects(saving, /Local save failed/);
    await held(db);
    db.release(quota());
    await held(db);
    db.hold = undefined;
    db.release(quota());
    await rejected;
    assert.equal(synced, false);
    assert.deepEqual(repo.data.positions, {});
    assert.deepEqual((await reader.read()).positions, {});
});

test('named recovery fences stale revision and changed source account across profile visits', async (t) => {
    server(t);
    const { db, library, storage: reader } = await setup(t);
    const storage = new UserDataStorage(async () => false);
    const repo = new UserDataRepository(storage, () => undefined);
    await repo.load();
    const runtime = runtimeFor(repo);
    await runtime.activate(aId, '1234', signal());
    const capture = runtime.capture();
    db.hold = (tx) => tx.mode === 'readwrite';
    const saving = capture.playback.save({ ...progress, revision: 3 });
    await held(db);
    db.hold = undefined;
    db.release(quota());
    await saving;
    await capture.playback.save({
        ...progress,
        seconds: 90,
        updated: 900,
        revision: 2,
    });
    assert.equal(
        (await reader.readProfileState(library, a)).positions[progress.item.id]
            .seconds,
        25
    );
    await runtime.returnToDefault();
    await repo.update((data) => ({
        ...data,
        sources: data.sources.map((source) => ({
            ...source,
            password: 'synthetic-replacement',
        })),
    }));
    await runtime.activate(aId, '1234', signal());
    assert.deepEqual(repo.data.positions, {});
    assert.deepEqual((await reader.readProfileState(library, a)).positions, {});
});

for (const [character, label] of [
    ['a', 'ASCII'],
    ['\u00e9', 'two-byte BMP'],
    ['\u6f22', 'three-byte BMP'],
    ['\ud83d\ude00', 'surrogate pairs'],
] as const) {
    test(`journal enforces serialized UTF-8 byte limit for ${label} without replacing the saved checkpoint`, async (t) => {
        server(t);
        const { db, storage: reader } = await setup(t);
        const storage = new UserDataStorage(async () => false);
        const repo = new UserDataRepository(storage, () => undefined);
        await repo.load();
        const capture = runtimeFor(repo).capture();
        db.hold = (tx) => tx.mode === 'readwrite';
        const saving = capture.playback.save(progress);
        await held(db);
        db.hold = undefined;
        db.release(quota());
        await saving;
        const records = db.records('state');
        const journal = [...records.values()].find((entry) =>
            String(entry.key).includes('playback-checkpoints')
        );
        assert.ok(journal);
        const key = JSON.stringify(journal.key);
        const initial = (
            journal.value as { fingerprint: string; progress: Progress }[]
        )[0];
        const exact = {
            ...progress,
            item: { ...progress.item, title: '' },
            updated: 200,
        };
        const overhead = Buffer.byteLength(
            JSON.stringify([{ ...initial, progress: exact }]),
            'utf8'
        );
        const available = 512 * 1024 - overhead;
        const width = Buffer.byteLength(character, 'utf8');
        exact.item.title =
            character.repeat(Math.floor(available / width)) +
            'a'.repeat(available % width);
        await capture.playback.save(exact);
        const before = structuredClone(records.get(key)?.value);
        assert.equal(
            Buffer.byteLength(JSON.stringify(before), 'utf8'),
            512 * 1024
        );
        const tooBig = {
            ...exact,
            item: { ...exact.item, title: exact.item.title + 'a' },
            updated: 201,
        };
        let synced = false;
        await assert.rejects(
            capture.playback.save(tooBig, async () => {
                synced = true;
            }),
            /Local save failed/
        );
        assert.equal(synced, false);
        assert.deepEqual(records.get(key)?.value, before);
        assert.equal(repo.data.positions[exact.item.id].updated, 200);
        const reopened = await reader.read();
        assert.equal(reopened.positions[exact.item.id].updated, 200);
        assert.equal(
            reopened.positions[exact.item.id].item.title,
            exact.item.title
        );
    });
}

test('a linked playlist is hashed once per loaded list and a changed list changes the account', () => {
    let reads = 0;
    const item = {
        get name() {
            reads++;
            return 'Channel';
        },
    };
    const source = { ...catalogSource, m3uItems: [item] };
    const first = checkpointFingerprint(source);
    const after = reads;
    assert.equal(checkpointFingerprint({ ...source }), first);
    assert.equal(reads, after);
    assert.notEqual(
        checkpointFingerprint({ ...source, password: 'other' }),
        first
    );
    assert.notEqual(
        checkpointFingerprint({ ...source, m3uItems: [{ name: 'Other' }] }),
        first
    );
});
