import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
    NativePlayer,
    ProfileCheckpointError,
    ProfileRuntime,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import { liveItem } from './favorites-fixture';
import { settle } from './catalog-fixtures';
import {
    a,
    aId,
    b,
    bId,
    server,
    setup,
    signal,
} from './profile-runtime-fixture';

function checkpointRuntime(repo: UserDataRepository) {
    let final:
        | {
              scope: ReturnType<ProfileRuntime['capture']>['playback'];
              progress: Parameters<
                  ReturnType<ProfileRuntime['capture']>['playback']['save']
              >[0];
          }
        | undefined;
    let retired = 0;
    const runtime = new ProfileRuntime(
        repo,
        {
            stop: () => {
                const playback = final;
                final = undefined;
                // NativePlayer reports the rejection via its retry notice, without
                // awaiting the save in stop(). The runtime must enforce the barrier.
                if (playback)
                    void playback.scope
                        .save(playback.progress)
                        .catch(() => undefined);
            },
            clearDiagnostic: () => undefined,
        },
        () => retired++
    );
    return {
        runtime,
        get retired() {
            return retired;
        },
        play: (progress: NonNullable<typeof final>['progress']) => {
            const scope = runtime.capture().playback;
            final = { scope, progress };
            return scope;
        },
    };
}

function isCheckpointError(error: unknown): boolean {
    assert.ok(error instanceof ProfileCheckpointError);
    assert.match(error.message, /progress could not be saved/i);
    return true;
}

const checkpoint = {
    item: { ...liveItem, kind: 'movie' as const },
    seconds: 35,
    duration: 100,
    updated: 20,
};

test('failed final Default checkpoint blocks activation and can be explicitly retried under the old owner', async (t) => {
    server(t);
    const { repo, db, storage, library } = await setup(t);
    const playback = checkpointRuntime(repo);
    const current = playback.play(checkpoint);
    const owner = repo.owner;
    db.failRequest = (operation) => operation === 'put';
    await assert.rejects(
        playback.runtime.activate(bId, '', signal()),
        isCheckpointError
    );
    assert.equal(repo.owner, owner);
    assert.equal(playback.retired, 0);
    assert.equal(current.owns(), true);
    assert.deepEqual((await storage.read()).positions, {});
    db.failRequest = undefined;
    await current.save(checkpoint);
    await playback.runtime.activate(bId, '', signal());
    assert.equal(repo.activeProfile?.id, bId);
    assert.equal(playback.retired, 1);
    assert.equal(
        (await storage.read()).positions[checkpoint.item.id].seconds,
        35
    );
    assert.deepEqual(
        (await storage.readProfileState(library, b)).positions,
        {}
    );
    await assert.rejects(current.save({ ...checkpoint, seconds: 99 }));
});

test('named final and earlier failed checkpoints stay retryable after stop, even on repeated switches', async (t) => {
    server(t);
    const { repo, db, storage, library } = await setup(t);
    const playback = checkpointRuntime(repo);
    await playback.runtime.activate(aId, '1234', signal());
    const owner = repo.owner;
    const current = playback.play(checkpoint);
    const previous = {
        ...checkpoint,
        item: { ...checkpoint.item, id: 'previous-movie' },
        seconds: 12,
    };
    db.failRequest = (operation) => operation === 'put';
    await assert.rejects(current.save(previous));
    await assert.rejects(playback.runtime.returnToDefault(), isCheckpointError);
    assert.equal(repo.owner, owner);
    assert.equal(playback.retired, 1);
    await assert.rejects(
        playback.runtime.activate(bId, '', signal()),
        isCheckpointError
    );
    assert.equal(repo.activeProfile?.id, aId);
    assert.equal(current.owns(), true);
    db.failRequest = undefined;
    await playback.runtime.returnToDefault();
    assert.equal(repo.isNamedProfile, false);
    assert.equal(playback.retired, 2);
    const stored = await storage.readProfileState(library, a);
    assert.equal(stored.positions[checkpoint.item.id].seconds, 35);
    assert.equal(stored.positions[previous.item.id].seconds, 12);
    assert.deepEqual((await storage.read()).positions, {});
    assert.deepEqual(
        (await storage.readProfileState(library, b)).positions,
        {}
    );
});

test('cancelling selection during its final checkpoint keeps the old view and committed owner', async (t) => {
    server(t);
    const { repo, db, storage } = await setup(t);
    const playback = checkpointRuntime(repo);
    playback.play(checkpoint);
    const owner = repo.owner;
    db.hold = (transaction) => transaction.mode === 'readwrite';
    const abort = new AbortController();
    const choosing = playback.runtime.activate(bId, '', abort.signal);
    const rejected = assert.rejects(choosing);
    for (let i = 0; i < 200 && !db.held.length; i++) await settle();
    assert.equal(db.held.length, 1);
    abort.abort();
    db.hold = undefined;
    db.release();
    await rejected;
    assert.equal(repo.owner, owner);
    assert.equal(playback.retired, 0);
    assert.equal(
        (await storage.read()).positions[checkpoint.item.id].seconds,
        35
    );
    await playback.runtime.activate(bId, '', signal());
    assert.equal(repo.activeProfile?.id, bId);
    assert.equal(playback.retired, 1);
});

test('actual native player final-save notice retries the original named checkpoint before switching', async (t) => {
    server(t);
    const { repo, db, storage, library } = await setup(t);
    const dom = new JSDOM('<video></video>');
    const globals = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    Object.defineProperties(video, {
        paused: { value: false },
        currentSrc: { get: () => video.src },
        load: { value: () => undefined },
        play: { value: async () => undefined },
        pause: { value: () => undefined },
        duration: { value: 100 },
        readyState: { value: 4 },
        currentTime: { value: 10, writable: true },
    });
    let retry: (() => Promise<void>) | undefined;
    let retired = 0;
    const player = new NativePlayer(
        video,
        async () => {
            throw new Error('Unscoped checkpoint');
        },
        () => undefined,
        () => undefined,
        (_message, save) => {
            retry = save;
        }
    );
    const runtime = new ProfileRuntime(repo, player, () => retired++);
    try {
        await runtime.activate(aId, '1234', signal());
        await player.play(
            checkpoint.item,
            { url: 'https://video.test/item.mp4' },
            0,
            0,
            runtime.capture().playback
        );
        video.dispatchEvent(new dom.window.Event('playing'));
        for (
            let i = 0;
            i < 200 && !repo.data.positions[checkpoint.item.id];
            i++
        )
            await settle();
        assert.equal(repo.data.positions[checkpoint.item.id]?.seconds, 10);
        const owner = repo.owner;
        video.currentTime = 37;
        db.failRequest = (operation) => operation === 'put';
        await assert.rejects(
            runtime.activate(bId, '', signal()),
            isCheckpointError
        );
        assert.ok(retry);
        assert.equal(repo.owner, owner);
        assert.equal(retired, 1);
        assert.equal(repo.data.positions[checkpoint.item.id].seconds, 10);
        db.failRequest = undefined;
        await retry();
        assert.equal(repo.data.positions[checkpoint.item.id].seconds, 37);
        await runtime.activate(bId, '', signal());
        assert.equal(retired, 2);
        assert.equal(repo.activeProfile?.id, bId);
        assert.equal(
            (await storage.readProfileState(library, a)).positions[
                checkpoint.item.id
            ].seconds,
            37
        );
        assert.deepEqual(
            (await storage.readProfileState(library, b)).positions,
            {}
        );
        await assert.rejects(retry());
    } finally {
        player.dispose();
        dom.window.close();
        Object.assign(globalThis, globals);
    }
});

test('a failed durable shared checkpoint keeps the old owner even after local progress is saved', async (t) => {
    server(t);
    const { repo, storage, library } = await setup(t);
    const playback = checkpointRuntime(repo);
    await playback.runtime.activate(aId, '1234', signal());
    const owner = repo.owner;
    const captured = playback.runtime.capture().playback;
    let fail = true;
    let committed = 0;
    const queue = async () => {
        if (fail) throw new Error('Synthetic activity store quota');
        committed++;
    };
    await assert.rejects(captured.save(checkpoint, queue));
    assert.equal(
        (await storage.readProfileState(library, a)).positions[
            checkpoint.item.id
        ].seconds,
        35
    );
    await assert.rejects(
        playback.runtime.activate(bId, '', signal()),
        /progress could not be saved/i
    );
    assert.equal(repo.owner, owner);
    assert.equal(committed, 0);
    fail = false;
    await playback.runtime.activate(bId, '', signal());
    assert.equal(committed, 1);
    assert.equal(repo.activeProfile?.id, bId);
    await assert.rejects(captured.save(checkpoint, queue));
    assert.equal(committed, 1);
});
