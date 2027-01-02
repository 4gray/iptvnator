import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelConnectionOnBack } from '@iptvnator/tv/feature/use-provider';
import { browser } from './dom';

test('retired Home remote callback cannot cancel previous connection or retry', (t) => {
    browser(t);
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => {
        globalThis.requestAnimationFrame = raf;
    });
    let backendCancels = 0;
    let sourceCancels = 0;
    const backend = {
        cancelPending: () => {
            backendCancels++;
            return false;
        },
    };
    const connection = {
        cancel: () => {
            sourceCancels++;
            return true;
        },
    };
    let owns = false;
    const back = () =>
        cancelConnectionOnBack(backend, connection, 'home', false, () => owns);
    assert.equal(back(), true, 'retired callback consumed without navigating');
    assert.equal(backendCancels, 0);
    assert.equal(sourceCancels, 0);
    owns = true;
    assert.equal(back(), true);
    assert.equal(backendCancels, 1);
    assert.equal(
        sourceCancels,
        1,
        'deliberate current Home Back still cancels'
    );
});
