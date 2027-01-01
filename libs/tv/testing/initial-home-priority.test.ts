import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useHomeBackgroundReady } from '../feature/src/use-tv-sharing';
import { useInitialResumeGate } from '../feature/src/use-initial-resume-gate';
import { browser } from './dom';

for (const foreground of [false, true]) {
    test(`background priority ${foreground ? 'releases on explicit navigation' : 'waits for actual first-row artwork or no-consent fallback'}`, async (t) => {
        browser(t);
        const root = document.createElement('div');
        const controller = new AbortController();
        let ready = false;
        function View({
            home,
            eligible,
            settled,
            pending,
        }: {
            home: boolean;
            eligible: boolean;
            settled: boolean;
            pending: boolean;
        }) {
            const first = useInitialResumeGate(
                eligible,
                settled && !pending,
                controller.signal
            );
            ready = useHomeBackgroundReady(first, home);
            return null;
        }
        const draw = (
            home: boolean,
            eligible: boolean,
            settled: boolean,
            pending: boolean
        ) =>
            act(() =>
                render(h(View, { home, eligible, settled, pending }), root)
            );
        try {
            await draw(true, true, false, false);
            assert.equal(ready, false);
            await draw(true, true, true, true);
            assert.equal(
                ready,
                false,
                'actual pending first row artwork retains priority'
            );
            if (foreground) {
                await draw(false, true, true, true);
                assert.equal(ready, true, 'foreground navigation never waits');
                await draw(true, true, true, true);
                assert.equal(
                    ready,
                    true,
                    'do not cancel admitted requests on Home return'
                );
            } else {
                await draw(true, true, true, false);
                assert.equal(
                    ready,
                    true,
                    'releases without waiting for timeout'
                );
            }
        } finally {
            await act(() => render(null, root));
        }
        await draw(true, false, false, false);
        assert.equal(ready, true, 'no consent does not delay anything');
        await act(() => render(null, root));
    });
}
