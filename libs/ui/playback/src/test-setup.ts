import { installDuplicateVideoJsQualityLevelsWarnFilter } from '@iptvnator/shared/testing';

if (
    typeof (globalThis as { IDBFactory?: unknown }).IDBFactory === 'undefined'
) {
    Object.defineProperty(globalThis, 'IDBFactory', {
        configurable: true,
        value: class MockIDBFactory {},
    });
}

if (!Element.prototype.animate) {
    Element.prototype.animate = () =>
        ({
            cancel: () => undefined,
            finished: Promise.resolve(),
        }) as unknown as Animation;
}

installDuplicateVideoJsQualityLevelsWarnFilter();

// Shared controls can start PlayerPictureStore's lazy settings import.
// Let it settle after fixture teardown, before Vitest closes this file's VM.
afterAll(() => vi.dynamicImportSettled());
