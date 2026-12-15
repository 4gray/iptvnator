import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ConnectionAlerts } from '@iptvnator/tv/feature';

test('a foreground recovery action stays visible with the backend alert', async () => {
    const dom = new JSDOM('<div id="root"></div>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const root = document.getElementById('root')!;
    let foregroundRetries = 0;
    let backendRetries = 0;
    try {
        await act(() => {
            render(
                h(ConnectionAlerts, {
                    backendError:
                        "Can't reach the IPTVnator server at http://tv-backend.test:3333",
                    retryBackend: () => backendRetries++,
                    openBackendSources: () => undefined,
                    error: 'This source could not be opened. Check its connection and retry.',
                    retryError: () => foregroundRetries++,
                    retryErrorLabel: 'Retry Home title',
                    dismissError: () => undefined,
                    editSources: () => undefined,
                }),
                root
            );
        });
        const alerts = Array.from(document.querySelectorAll('[role="alert"]'));
        assert.equal(alerts.length, 2);
        assert.match(alerts[0].textContent ?? '', /could not be opened/);
        assert.match(
            alerts[1].textContent ?? '',
            /Can't reach the IPTVnator server/
        );
        const foregroundRetry = Array.from(
            alerts[0].querySelectorAll('button')
        ).find((button) => button.textContent === 'Retry Home title');
        const backendRetry = Array.from(
            alerts[1].querySelectorAll('button')
        ).find((button) => button.textContent === 'Try again');
        assert.ok(foregroundRetry);
        assert.ok(backendRetry);
        foregroundRetry.click();
        backendRetry.click();
        assert.equal(foregroundRetries, 1);
        assert.equal(backendRetries, 1);
    } finally {
        await act(() => render(null, root));
        Object.assign(globalThis, previous);
        dom.window.close();
    }
});
