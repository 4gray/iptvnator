import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import { useResumeSourceWarmup } from '@iptvnator/tv/feature';
import {
    createActivityReadConsent,
    ActivityResumeLibrary,
    ResumeSourceWarmup,
    warmableResumeSource,
    chooseProfileSync,
    chooseResumePrefetch,
    LibraryError,
    readResumePage,
    type ActivityEntry,
} from '@iptvnator/tv/data-access';
import type { ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';
import { initialData, type Source, type UserData } from '@iptvnator/tv/util';

const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic',
    password: 'synthetic',
};
const initial = {
    ...initialData(),
    sources: [source],
    library: {
        url: 'https://library.test/api',
        token: 'synthetic',
        instanceId: 'instance',
        lastSync: 0,
        originals: {},
    },
};
const data: UserData = {
    ...initial,
    activityReadConsent: createActivityReadConsent(initial, true),
};
const etag = '"revision"';
function entry(id = '201', series = '12'): ActivityEntry {
    return {
        address: {
            scope: 'shared',
            instanceId: 'instance',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            content: {
                provider: 'xtream',
                kind: 'episode',
                id,
                seriesId: series,
            },
        },
        state: {
            revision: 3,
            generation: 1,
            owner: null,
            watched: false,
            watchedOrigin: null,
            resume: { positionSeconds: 42 },
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    };
}
function response(entries = [entry()]): ActivityResumePreviewResponse {
    return {
        instanceId: 'instance',
        scope: 'shared',
        sourceEtag: etag,
        context: {
            provider: 'xtream',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
        },
        revision: 'a'.repeat(64),
        entries,
        cursor: 'next',
    };
}

function warmData() {
    const base = {
        ...data,
        activeId: source.id,
        library: chooseResumePrefetch(
            chooseProfileSync(data.library!, 'all', true),
            true
        ),
    };
    return base;
}
test('nonpersonal source warmup is one ordinary GET before selection; exact selected page does not repeat it', async () => {
    const started = warmData();
    assert.equal(warmableResumeSource(started), source);
    assert.equal(
        warmableResumeSource({
            ...started,
            library: chooseProfileSync(data.library!, 'all', true),
        }),
        undefined
    );
    assert.equal(
        warmableResumeSource({
            ...started,
            library: chooseProfileSync(started.library, 'local', true),
        }),
        undefined
    );
    const calls: string[] = [];
    const client = {
        supportsResumePreview: async () => true,
        catalogueSource: async () => {
            calls.push('source');
            return { source, etag };
        },
        resumePreview: async () => {
            calls.push('selected-preview');
            return response();
        },
    };
    const warm = new ResumeSourceWarmup(started, source, client);
    assert.deepEqual(calls, ['source']);
    const signal = new AbortController().signal;
    const page = await readResumePage(
        client,
        source,
        'instance',
        'shared',
        12,
        signal,
        undefined,
        { source: warm, current: () => started }
    );
    assert.equal(page.entries.length, 1);
    assert.deepEqual(calls, ['source', 'selected-preview']);
    assert.equal(await warm.take(() => started, source, signal), undefined);
});

test('opt out, changed connection/source and cancellation discard warm metadata without personal request', async () => {
    const started = warmData();
    const client = { catalogueSource: async () => ({ source, etag }) };
    const signal = new AbortController().signal;
    for (const current of [
        { ...started, activityReadConsent: undefined },
        { ...started, library: chooseResumePrefetch(started.library, false) },
        { ...started, library: { ...started.library, token: 'different' } },
        { ...started, sources: [{ ...source, password: 'changed' }] },
    ]) {
        const warm = new ResumeSourceWarmup(started, source, client);
        assert.equal(await warm.take(() => current, source, signal), undefined);
    }
    const abort = new AbortController();
    abort.abort();
    assert.equal(
        await new ResumeSourceWarmup(started, source, client).take(
            () => started,
            source,
            abort.signal
        ),
        undefined
    );
});

test('stale warm ETag retries exact ordinary source once, auth refusal never retries', async () => {
    const started = warmData();
    const calls: string[] = [];
    const fresh = '"fresh"';
    const client = {
        supportsResumePreview: async () => true,
        catalogueSource: async () => {
            calls.push('source');
            return { source, etag: calls.length === 1 ? etag : fresh };
        },
        resumePreview: async (_source: Source, revision: string) => {
            calls.push('preview');
            if (revision === etag) throw new LibraryError('stale', 412);
            return { ...response(), sourceEtag: fresh };
        },
    };
    const warm = new ResumeSourceWarmup(started, source, client);
    assert.equal(
        (
            await readResumePage(
                client,
                source,
                'instance',
                'shared',
                12,
                new AbortController().signal,
                undefined,
                { source: warm, current: () => started }
            )
        ).etag,
        fresh
    );
    assert.deepEqual(calls, ['source', 'preview', 'source', 'preview']);
    calls.length = 0;
    const denied = {
        ...client,
        resumePreview: async () => {
            calls.push('denied');
            throw new LibraryError('denied', 401);
        },
    };
    await assert.rejects(
        readResumePage(
            denied,
            source,
            'instance',
            'shared',
            12,
            new AbortController().signal,
            undefined,
            {
                source: new ResumeSourceWarmup(started, source, denied),
                current: () => started,
            }
        )
    );
    assert.deepEqual(calls, ['source', 'denied']);
});
test('actual cold prewarm hook is nonblocking, grant-gated and discards opted-out selections', async (t) => {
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
    const calls: string[] = [];
    let ref: { current?: ResumeSourceWarmup } | undefined;
    const originalSource = ActivityResumeLibrary.prototype.catalogueSource;
    const originalNative =
        ActivityResumeLibrary.prototype.canReuseNativeMetadata;
    let release: () => void = () => undefined;
    const deferred = new Promise<void>((resolve) => {
        release = resolve;
    });
    Object.defineProperty(
        ActivityResumeLibrary.prototype,
        'canReuseNativeMetadata',
        { configurable: true, writable: true, value: () => true }
    );
    Object.defineProperty(ActivityResumeLibrary.prototype, 'catalogueSource', {
        configurable: true,
        writable: true,
        value: async () => {
            calls.push('nonpersonal-source');
            await deferred;
            return { source, etag };
        },
    });
    t.after(() => {
        render(null, root);
        Object.defineProperty(
            ActivityResumeLibrary.prototype,
            'catalogueSource',
            { configurable: true, writable: true, value: originalSource }
        );
        Object.defineProperty(
            ActivityResumeLibrary.prototype,
            'canReuseNativeMetadata',
            { configurable: true, writable: true, value: originalNative }
        );
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    function Harness({
        current,
        discovering,
        selected,
    }: {
        current: UserData;
        discovering: boolean;
        selected: boolean;
    }) {
        ref = useResumeSourceWarmup(current, true, discovering, selected);
        return h('span', {}, selected ? 'selected' : 'picker');
    }
    const show = async (
        current: UserData,
        discovering: boolean,
        selected = false
    ) => {
        await act(async () => {
            render(h(Harness, { current, discovering, selected }), root);
        });
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    };
    const started = warmData();
    await show(
        {
            ...started,
            library: chooseProfileSync(started.library, 'local', true),
        },
        true
    );
    assert.deepEqual(calls, []);
    await show(started, true);
    assert.deepEqual(calls, ['nonpersonal-source']);
    assert.equal(root.textContent, 'picker'); // still rendered although GET unresolved
    const active = ref?.current;
    assert.ok(active);
    await show({ ...started, activityReadConsent: undefined }, false, true);
    assert.equal(ref?.current, undefined);
    release();
    assert.equal(
        await active.take(() => started, source, new AbortController().signal),
        undefined
    );
    assert.deepEqual(calls, ['nonpersonal-source']);
});
