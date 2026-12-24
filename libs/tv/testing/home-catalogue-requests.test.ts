import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadHomeCatalogues } from '@iptvnator/tv/util';
import type { Kind } from '@iptvnator/tv/util';

test('server Home has two requests at most and never starts deferred live after abort', async () => {
    const abort = new AbortController();
    const calls: Kind[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => {
        release = r;
    });
    const load = async (kind: Kind) => {
        calls.push(kind);
        await held;
        return kind;
    };
    const pending = loadHomeCatalogues(
        { serverBrowsing: true },
        abort.signal,
        load
    );
    assert.deepEqual(calls, ['movie', 'series']);
    abort.abort();
    release();
    await assert.rejects(pending, /cancelled/);
    assert.deepEqual(calls, ['movie', 'series']);
    calls.length = 0;
    const direct = loadHomeCatalogues({}, new AbortController().signal, load);
    assert.deepEqual(calls, ['movie', 'series', 'live']);
    assert.deepEqual(await direct, ['movie', 'series', 'live']);
});
