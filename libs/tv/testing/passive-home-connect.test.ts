import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    cancelConnectionOnBack,
    cancelProviderAttempt,
} from '@iptvnator/tv/feature/use-provider';
import type { ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';

test('populated passive Home Back leaves source connecting; explicit Save and connect can cancel once', (t) => {
    browser(t);
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => {
        globalThis.requestAnimationFrame = raf;
    });
    document.body.innerHTML =
        '<main><h2>Continue Watching</h2><img alt="Fixture poster"></main>';
    const passive = {
        abort: new AbortController(),
        owns: () => true,
        userInitiated: false,
    };
    const pending = { current: passive as typeof passive | undefined };
    let disposed = 0;
    let busy = true;
    const notices: unknown[] = [];
    const provider = {
        current: { dispose: () => disposed++ } as unknown as ProviderClient,
    };
    const connection = {
        cancel: () =>
            cancelProviderAttempt(
                pending,
                provider,
                (value) => (busy = value),
                (...args) => notices.push(args)
            ),
    };
    const backend = { cancelPending: () => false };
    const back = () =>
        cancelConnectionOnBack(backend, connection, 'home', false);
    assert.equal(back(), false, 'passive Home retains normal navigation');
    assert.equal(back(), false, 'duplicate passive Back must not cancel');
    assert.equal(passive.abort.signal.aborted, false);
    assert.equal(disposed, 0);
    assert.equal(busy, true);
    assert.deepEqual(notices, []);
    assert.ok(document.querySelector('[alt="Fixture poster"]'));
    const explicit = {
        abort: new AbortController(),
        owns: () => true,
        userInitiated: true,
    };
    pending.current = explicit;
    assert.equal(back(), true);
    assert.equal(explicit.abort.signal.aborted, true);
    assert.equal(disposed, 1);
    assert.equal(busy, false);
    assert.deepEqual(notices, [
        ['Connection cancelled. Retry when ready.', false],
    ]);
    assert.equal(back(), false, 'cancellation consumed once');
    assert.equal(notices.length, 1);
});
