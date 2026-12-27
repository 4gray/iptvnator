import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Page } from '@playwright/test';
import { startRendererFrameCapture } from '../electron-test-fixtures';

function createRenderer() {
    let nextId = 0;
    let evaluations = 0;
    const pending = new Map<number, () => void>();
    const window = {
        __rendererFrameCount: undefined as number | undefined,
        __rendererFrameRequestId: undefined as number | undefined,
        requestAnimationFrame(callback: () => void) {
            pending.set(++nextId, callback);
            return nextId;
        },
        cancelAnimationFrame(id: number) {
            pending.delete(id);
        },
    };
    const page = {
        async evaluate(callback: () => void) {
            evaluations++;
            runInNewContext(`(${callback.toString()})()`, {
                window,
                // tsx/esbuild preserves function names in its test transform.
                __name: (fn: () => void, name: string) =>
                    Object.defineProperty(fn, 'name', { value: name }),
            });
        },
    } as unknown as Pick<Page, 'evaluate'>;
    return {
        page,
        window,
        evaluations: () => evaluations,
        pending: () => pending.size,
        advanceFrame() {
            const callbacks = [...pending.values()];
            pending.clear();
            callbacks.forEach((callback) => callback());
        },
    };
}

it('does not install an idle render loop for ordinary Electron fixtures', async () => {
    const renderer = createRenderer();
    await startRendererFrameCapture(renderer.page);
    for (let frame = 0; frame < 60; frame++) renderer.advanceFrame();
    assert.equal(renderer.evaluations(), 0);
    assert.equal(renderer.pending(), 0);
    assert.equal(renderer.window.__rendererFrameCount, undefined);
});

it('preserves one continuous probe and resets it when explicitly restarted', async () => {
    const renderer = createRenderer();
    await startRendererFrameCapture(renderer.page, true);
    for (let frame = 0; frame < 60; frame++) renderer.advanceFrame();
    assert.equal(renderer.evaluations(), 1);
    assert.equal(renderer.pending(), 1);
    assert.equal(renderer.window.__rendererFrameCount, 60);

    await startRendererFrameCapture(renderer.page, true);
    assert.equal(renderer.pending(), 1);
    assert.equal(renderer.window.__rendererFrameCount, 0);
    renderer.advanceFrame();
    assert.equal(renderer.window.__rendererFrameCount, 1);
});
