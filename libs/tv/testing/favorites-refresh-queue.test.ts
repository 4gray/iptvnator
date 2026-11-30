import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FavoriteHydrationQueue } from '@iptvnator/tv/data-access';

test('polls keep the active batch and coalesce waiting work without losing manual refresh', async () => {
    const queue = new FavoriteHydrationQueue();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const calls: string[] = [];
    const active = queue.run('synthetic-scope', async (signal) => {
        calls.push('active');
        await gate;
        assert.equal(signal.aborted, false);
    });
    const replaced = queue.run(
        'synthetic-scope',
        async () => {
            assert.fail('replaced work ran');
        },
        true
    );
    const latest = queue.run('synthetic-scope', async (_signal, refresh) => {
        calls.push('latest');
        assert.equal(refresh, true);
    });
    assert.equal(await replaced, false);
    assert.deepEqual(calls, ['active']);
    release();
    assert.equal(await active, true);
    assert.equal(await latest, true);
    assert.deepEqual(calls, ['active', 'latest']);
});

for (const change of ['cancel', 'replace'])
    test(`scope ${change} aborts active work, drops waiting work and permits new work immediately`, async () => {
        const queue = new FavoriteHydrationQueue();
        const active = queue.run(
            'synthetic-scope',
            (signal) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () =>
                        reject(new Error('aborted'))
                    );
                })
        );
        const rejected = assert.rejects(active, /aborted/);
        const pending = queue.run('synthetic-scope', async () =>
            assert.fail('retired work ran')
        );
        if (change === 'cancel') queue.cancel();
        else queue.setScope('synthetic-next-scope');
        assert.equal(await pending, false);
        let ran = false;
        assert.equal(
            await queue.run('synthetic-next-scope', async () => {
                ran = true;
            }),
            true
        );
        assert.equal(ran, true);
        await rejected;
    });

test('a failed batch does not strand the latest waiting batch', async () => {
    const queue = new FavoriteHydrationQueue();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const active = queue.run('synthetic-scope', async () => {
        await gate;
        throw new Error('synthetic failure');
    });
    const rejected = assert.rejects(active, /synthetic failure/);
    let recovered = false;
    const pending = queue.run('synthetic-scope', async () => {
        recovered = true;
    });
    release();
    await rejected;
    assert.equal(await pending, true);
    assert.equal(recovered, true);
});
