import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import {
    useResumePreview,
    selectedArtwork,
    useActivitySnapshot,
    useInitialResumeGate,
    type useUserData,
} from '@iptvnator/tv/feature';
import {
    activityReadEnabled,
    ActivityResumeLibrary,
    verifyResumePage,
    type ActivitySnapshot,
} from '@iptvnator/tv/data-access';
import type { ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';
import { identity, type Source, type UserData } from '@iptvnator/tv/util';
import { browser } from './dom';
import {
    source,
    data,
    etag,
    entry,
    response,
    initial,
} from './activity-resume-fixture';
import {
    library as paired,
    source as linked,
} from './resume-prefetch-transport-fixture';
const verified = (
    value: unknown,
    previous?: ReturnType<typeof verifyResumePage>
) => verifyResumePage(value, source, 'instance', 'shared', etag, 12, previous);

test('selected Home is exposed only with its first displayed compact snapshot, no consent is immediate and stale view cannot publish', async (t) => {
    const dom = new JSDOM('<div id="mount"></div>');
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
    });
    const root = document.getElementById('mount')!;
    const originalAuthority =
        ActivityResumeLibrary.prototype.supportsResumePreview;
    ActivityResumeLibrary.prototype.supportsResumePreview = async () => true;
    const originalSource = ActivityResumeLibrary.prototype.catalogueSource;
    const originalPreview = ActivityResumeLibrary.prototype.resumePreview;
    const pending: ((value: ActivityResumePreviewResponse) => void)[] = [];
    Object.defineProperty(ActivityResumeLibrary.prototype, 'catalogueSource', {
        configurable: true,
        writable: true,
        value: async () => ({ source, etag }),
    });
    Object.defineProperty(ActivityResumeLibrary.prototype, 'resumePreview', {
        configurable: true,
        writable: true,
        value: async () =>
            new Promise<ActivityResumePreviewResponse>((resolve) =>
                pending.push(resolve)
            ),
    });
    t.after(() => {
        ActivityResumeLibrary.prototype.supportsResumePreview =
            originalAuthority;
        render(null, root);
        Object.defineProperty(
            ActivityResumeLibrary.prototype,
            'catalogueSource',
            { configurable: true, writable: true, value: originalSource }
        );
        Object.defineProperty(
            ActivityResumeLibrary.prototype,
            'resumePreview',
            { configurable: true, writable: true, value: originalPreview }
        );
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    function Harness({
        selected,
        signal,
    }: {
        selected: UserData;
        signal: AbortSignal;
    }) {
        const user = {
            data: selected,
            repo: { current: { data: selected } },
            storageReady: true,
            viewSignal: signal,
            ownsView: () => !signal.aborted,
        } as unknown as ReturnType<typeof useUserData>;
        const snapshot = useActivitySnapshot(user);
        useResumePreview(
            user,
            false,
            snapshot.fullSettled,
            undefined,
            snapshot.replacePreview
        );
        const ready = useInitialResumeGate(
            activityReadEnabled(selected),
            snapshot.previewSettled,
            signal
        );
        return h(
            'div',
            { 'data-ready': String(ready) },
            ready ? `home:${snapshot.previewResumes.length}` : 'startup'
        );
    }
    const flush = async (fn: () => void) => {
        await act(async () => {
            fn();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        });
    };
    const first = new AbortController();
    await flush(() =>
        render(
            h(Harness, { key: 'first', selected: data, signal: first.signal }),
            root
        )
    );
    assert.equal(root.textContent, 'startup');
    assert.equal(pending.length, 1);
    await flush(() => pending[0](response()));
    assert.equal(root.textContent, 'home:1');
    const none = new AbortController();
    await flush(() =>
        render(
            h(Harness, { key: 'none', selected: initial, signal: none.signal }),
            root
        )
    );
    assert.equal(root.textContent, 'home:0');
    assert.equal(pending.length, 1);
    const stale = new AbortController();
    await flush(() =>
        render(
            h(Harness, { key: 'stale', selected: data, signal: stale.signal }),
            root
        )
    );
    assert.equal(root.textContent, 'startup');
    assert.equal(pending.length, 2);
    const switched = new AbortController();
    await flush(() => {
        stale.abort();
        render(
            h(Harness, {
                key: 'switched',
                selected: initial,
                signal: switched.signal,
            }),
            root
        );
    });
    await flush(() => pending[1](response()));
    assert.equal(root.textContent, 'home:0');
});

for (const outcome of ['empty first', 'visible first', 'both empty']) {
    test(`two resume sources keep startup priority until useful or complete: ${outcome}`, async (t) => {
        browser(t);
        const root = document.createElement('div');
        const selected = {
            ...data,
            sources: [
                source,
                { ...source, id: 'second', libraryId: 'second-source' },
            ],
        };
        const signal = new AbortController().signal;
        const slowSource =
            outcome === 'visible first' ? selected.sources[1] : source;
        let release!: () => void;
        const delayed = new Promise<void>((resolve) => (release = resolve));
        const user = {
            data: selected,
            repo: { current: { data: selected } },
            storageReady: true,
            viewSignal: signal,
            ownsView: () => true,
            resumePrefetch: {
                async take(row: Source) {
                    if (row === slowSource) await delayed;
                    return {
                        etag,
                        incarnation: 'incarnation',
                        revision: 'a'.repeat(64),
                        entries:
                            row === source && outcome !== 'both empty'
                                ? [entry()]
                                : [],
                    };
                },
            },
        } as unknown as ReturnType<typeof useUserData>;
        function View() {
            const snapshot = useActivitySnapshot(user);
            useResumePreview(
                user,
                false,
                false,
                undefined,
                snapshot.replacePreview
            );
            const ready = useInitialResumeGate(
                true,
                snapshot.previewSettled,
                signal
            );
            return h(
                'div',
                null,
                ready ? String(snapshot.previewResumes.length) : 'waiting'
            );
        }
        try {
            await act(async () => {
                render(h(View, {}), root);
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            assert.equal(
                root.textContent,
                outcome === 'visible first' ? '1' : 'waiting'
            );
            await act(async () => {
                release();
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            assert.equal(
                root.textContent,
                outcome === 'both empty' ? '0' : '1'
            );
        } finally {
            render(null, root);
            release();
        }
    });
}

test('first visible artwork survives cursor and authoritative activity replacement but not source/consent change', () => {
    const selected = { ...data, library: paired, sources: [linked] };
    const url = 'https://art.test/12.jpg';
    const posters = new Map([[identity(source, 'series', '12'), url]]);
    const first = { ...verified(response()), artwork: posters };
    const second = verified(
        { ...response([entry('301', '13')]), cursor: undefined },
        first
    );
    assert.deepEqual(second.artwork, posters);
    const preview: ActivitySnapshot = {
        started: selected,
        sources: [
            {
                source: linked,
                entries: [],
                artwork: posters,
                artworkIncarnation: 'incarnation',
            },
        ],
    };
    const full: ActivitySnapshot = {
        started: selected,
        sources: [{ source: linked, entries: [entry()] }],
    };
    assert.deepEqual(selectedArtwork(selected, preview, full), posters);
    assert.equal(
        selectedArtwork(
            { ...selected, sources: [{ ...linked, searchBrowsing: 'tv' }] },
            preview,
            full
        ).size,
        0
    );
    assert.equal(
        selectedArtwork(
            {
                ...selected,
                library: { ...paired, resumePrefetchDisabled: true },
            },
            preview,
            full
        ).size,
        0
    );
    assert.equal(
        selectedArtwork(
            { ...selected, activityReadConsent: undefined },
            preview,
            full
        ).size,
        0
    );
    const changed = {
        ...entry(),
        address: { ...entry().address, sourceIncarnation: 'different' },
    };
    assert.equal(
        selectedArtwork(selected, preview, {
            started: selected,
            sources: [{ source: linked, entries: [changed] }],
        }).size,
        0
    );
});
