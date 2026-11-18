import type { Page } from '@playwright/test';

/** Hold a rendering boundary to exercise focus that outlives a modal. */
export async function holdAnimationFrames(page: Page) {
    await page.evaluate(() => {
        const state = window as unknown as { releaseFocusFrames?: () => void };
        const request = window.requestAnimationFrame.bind(window);
        const cancel = window.cancelAnimationFrame.bind(window);
        const queued = new Map<number, FrameRequestCallback>();
        let id = -1;
        window.requestAnimationFrame = (callback) => {
            queued.set(id, callback);
            return id--;
        };
        window.cancelAnimationFrame = (id) => {
            if (!queued.delete(id)) cancel(id);
        };
        state.releaseFocusFrames = () => {
            state.releaseFocusFrames = undefined;
            window.requestAnimationFrame = request;
            window.cancelAnimationFrame = cancel;
            for (const callback of queued.values()) request(callback);
        };
    });
    return () =>
        page.evaluate(() =>
            (
                window as unknown as { releaseFocusFrames?: () => void }
            ).releaseFocusFrames?.()
        );
}
