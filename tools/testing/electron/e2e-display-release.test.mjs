import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    assertDisplayVacant,
    waitForDisplayRelease,
} from './e2e-display-release.mjs';

test('old immediate postflight RED, bounded wait GREEN after asynchronous lock and socket shutdown', async () => {
    let clock = 0;
    const inspect = () => ({
        lock: clock < 200,
        socket: clock < 350,
        pid: clock < 200 ? 123 : null,
    });
    assert.throws(
        () => assertDisplayVacant('102', inspect),
        /already occupied/
    );
    const result = await waitForDisplayRelease('102', {
        inspect,
        now: () => clock,
        sleep: async (n) => {
            clock += n;
        },
    });
    assert.equal(result.waitedMs, 350);
    assert.deepEqual(result.final, { lock: false, socket: false, pid: null });
});

test('persistent live or foreign lock and socket fail at exact bounded deadline', async () => {
    for (const state of [
        { lock: true, socket: false, pid: 456 },
        { lock: false, socket: true, pid: null },
    ]) {
        let clock = 0;
        const inspect = () => state;
        assert.throws(
            () => assertDisplayVacant('102', inspect),
            /already occupied/
        );
        await assert.rejects(
            waitForDisplayRelease('102', {
                inspect,
                now: () => clock,
                sleep: async (n) => {
                    clock += n;
                },
                timeoutMs: 3000,
            }),
            /did not release/
        );
        assert.equal(clock, 3000);
    }
});

test('free display does not delay and inspection failure remains fatal', async () => {
    const inspect = () => ({ lock: false, socket: false, pid: null });
    assert.doesNotThrow(() => assertDisplayVacant('102', inspect));
    const result = await waitForDisplayRelease('102', {
        inspect,
        now: () => 0,
        sleep: async () => {
            throw new Error('must not sleep');
        },
    });
    assert.equal(result.waitedMs, 0);
    await assert.rejects(
        waitForDisplayRelease('102', {
            inspect: () => {
                throw new Error('permission denied');
            },
        }),
        /permission denied/
    );
});

test('postflight cannot accept a new foreign owner even if it might release later', async () => {
    let clock = 0;
    const inspect = () => ({
        lock: clock < 500,
        socket: clock < 500,
        pid: clock < 100 ? 123 : 456,
    });
    await assert.rejects(
        waitForDisplayRelease('102', {
            inspect,
            now: () => clock,
            sleep: async (n) => {
                clock += n;
            },
        }),
        /changed owner/
    );
    assert.equal(clock, 100);
});
