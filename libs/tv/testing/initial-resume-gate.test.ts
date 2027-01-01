import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { tvStorageKey } from '@iptvnator/tv/util';
import { useInitialResumeGate } from '../feature/src/use-initial-resume-gate';
import { browser } from './dom';

test('global library-read rollback admits regular activity immediately without a compact page', async (t) => {
    const dom = browser(t);
    const disabled = new Set<string>();
    Object.defineProperty(dom.window, 'localStorage', {
        value: { getItem: (key: string) => (disabled.has(key) ? '1' : null) },
    });
    const root = document.createElement('div');
    const signal = new AbortController().signal;
    function View({ settled }: { settled: boolean }) {
        const ready = useInitialResumeGate(true, settled, signal);
        return h(
            'div',
            null,
            ready ? 'regular refresh' : 'waiting for preview'
        );
    }
    try {
        await act(() => render(h(View, { settled: false }), root));
        assert.equal(root.textContent, 'waiting for preview');
        await act(() => render(h(View, { settled: true }), root));
        assert.equal(root.textContent, 'regular refresh');
        await act(() => render(null, root));
        disabled.add(
            tvStorageKey('iptvnator.tv.disableLibraryReadOptimizations')
        );
        await act(() => render(h(View, { settled: false }), root));
        assert.equal(root.textContent, 'regular refresh');
    } finally {
        await act(() => render(null, root));
    }
});
