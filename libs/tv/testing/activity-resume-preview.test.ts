import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import { useResumePreview } from '@iptvnator/tv/feature';
import {
    selectedArtwork,
    useActivitySnapshot,
} from '@iptvnator/tv/feature';
import { useInitialResumeGate } from '@iptvnator/tv/feature';
import { activityReadEnabled } from '@iptvnator/tv/data-access';
import type { useUserData } from '../feature/src/user-data';
import {
    activityResumePreviews,
    ActivityResumeLibrary,
    readResumePage,
    verifyResumePage,
    visibleResumeEntries,
} from '@iptvnator/tv/data-access';
import { type ActivityLocalStore } from '@iptvnator/shared/interfaces/activity-sync';
import { identity } from '@iptvnator/tv/util';
import {
    source,
    data,
    etag,
    entry,
    response,
    resetSeries,
} from './activity-resume-fixture';

const verified = (
    value: unknown,
    previous?: ReturnType<typeof verifyResumePage>
) => verifyResumePage(value, source, 'instance', 'shared', etag, 12, previous);

test('preview validates exact scope, source incarnation, ETag, revision cursor and deduplicated eligible series', () => {
    const first = verified(response());
    assert.equal(first.entries.length, 1);
    const second = verified(
        { ...response([entry('301', '13')]), cursor: undefined },
        first
    );
    assert.equal(second.entries.length, 2);
    for (const invalid of [
        { ...response(), scope: 'profile:foreign' },
        { ...response(), sourceEtag: '"other"' },
        {
            ...response(),
            context: { ...response().context, sourceIncarnation: 'foreign' },
        },
        { ...response(), entries: [entry(), entry('202')] },
        {
            ...response(),
            entries: [
                { ...entry(), state: { ...entry().state, resume: null } },
            ],
        },
    ])
        assert.throws(() => verified(invalid));
    assert.throws(() =>
        verified(
            { ...response([entry('301', '13')]), revision: 'b'.repeat(64) },
            first
        )
    );
    assert.throws(() => verified(response([entry('301', '13')]), first));
});

test('source proof, cancellation and unsupported server never return a preview', async () => {
    const c = new AbortController();
    let calls = 0;
    const client = {
        supportsResumePreview: async () => true,
        catalogueSource: async () => ({ source, etag }),
        resumePreview: async () => {
            calls++;
            return response();
        },
    };
    assert.equal(
        (
            await readResumePage(
                client,
                source,
                'instance',
                'shared',
                12,
                c.signal
            )
        ).entries.length,
        1
    );
    await assert.rejects(
        readResumePage(
            {
                ...client,
                catalogueSource: async () => ({
                    source: { ...source, password: 'changed' },
                    etag,
                }),
            },
            source,
            'instance',
            'shared',
            12,
            c.signal
        )
    );
    assert.equal(calls, 1);
    await assert.rejects(
        readResumePage(
            {
                ...client,
                resumePreview: async () => {
                    throw Error('unsupported');
                },
            },
            source,
            'instance',
            'shared',
            12,
            c.signal
        )
    );
    await assert.rejects(
        readResumePage(
            {
                ...client,
                resumePreview: async () => {
                    c.abort();
                    return response();
                },
            },
            source,
            'instance',
            'shared',
            12,
            c.signal
        )
    );
});

test('real browser resume entrypoint refuses a replaced instance before sending any saved token', async (t) => {
    const original = globalThis.fetch;
    const calls: { path: string; token: string | null }[] = [];
    globalThis.fetch = async (input, init = {}) => {
        calls.push({
            path: new URL(String(input)).pathname,
            token: new Headers(init.headers).get('Authorization'),
        });
        return Response.json({
            service: 'iptvnator',
            apiVersion: 1,
            storage: 'server',
            auth: 'token',
            instanceId: 'replacement',
            capabilities: ['activity-resume-preview-v1'],
        });
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    await assert.rejects(
        readResumePage(
            new ActivityResumeLibrary(
                data.library!.url,
                'synthetic-private-token',
                'instance'
            ),
            source,
            'instance',
            'shared',
            12,
            new AbortController().signal
        ),
        /changed/
    );
    assert.deepEqual(calls, [{ path: '/api/v1/instance', token: null }]);
});

test('a fast playback clock cannot revive a series reset after the server committed the resume', async () => {
    const remote = entry();
    remote.state.positionMetadata = {
        contentXtreamId: 201,
        playedAt: '2026-03-01T00:00:00.000Z',
    };
    const local = resetSeries(data);
    const page = verified(response([remote]));
    assert.deepEqual(await visibleResumeEntries(local, source, page), []);
    assert.deepEqual(
        activityResumePreviews(local, {
            started: local,
            sources: [{ source, entries: [remote] }],
        }),
        []
    );
});

test('newer local series reset and exact owned pending intent suppress remote peek, foreign intent cannot', async () => {
    const page = verified(response());
    assert.equal(
        activityResumePreviews(resetSeries(data), {
            started: data,
            sources: [{ source, entries: [entry()] }],
        }).length,
        0
    );
    const item = {
        id: identity(source, 'episode', '12:season:204'),
        kind: 'episode' as const,
        parentId: identity(source, 'series', '12'),
        sourceId: source.id,
        providerId: '204',
        title: 'Synthetic',
        raw: {},
    };
    const reset = {
        item,
        updated: Date.parse('2026-02-01T00:00:00Z'),
        duration: 100,
        seconds: 0,
        reset: true,
    };
    assert.equal(
        (
            await visibleResumeEntries(
                { ...data, positions: { [item.id]: reset } },
                source,
                page
            )
        ).length,
        0
    );
    const pending = {
        address: entry('202').address,
        record: {
            state: entry().state,
            pending: [
                {
                    address: entry('202').address,
                    consentGeneration: data.activityReadConsent!.generation,
                    operation: {
                        kind: 'reset',
                        deviceId: 'device',
                        operationId: 'op',
                        expectedRevision: 3,
                    },
                },
            ],
        },
    } as Awaited<ReturnType<ActivityLocalStore['entries']>>[number];
    const store = (row: typeof pending) =>
        ({ entries: async () => [row] }) as Pick<ActivityLocalStore, 'entries'>;
    assert.equal(
        (await visibleResumeEntries(data, source, page, store(pending))).length,
        0
    );
    assert.equal(
        (
            await visibleResumeEntries(
                data,
                source,
                page,
                store({
                    ...pending,
                    address: { ...pending.address, sourceIncarnation: 'old' },
                })
            )
        ).length,
        1
    );
    assert.equal(
        (
            await visibleResumeEntries(
                data,
                source,
                page,
                store({
                    ...pending,
                    address: {
                        ...pending.address,
                        scope: 'profile:00000000-0000-0000-0000-000000000000',
                    },
                })
            )
        ).length,
        1
    );
});
test('full display and compact projection agree that latest reset commit supersedes older capture metadata', () => {
    const resume = {
        ...entry(),
        state: { ...entry().state, updatedAt: '2026-02-01T00:00:00.000Z' },
    };
    const reset = {
        ...entry('202'),
        state: {
            ...entry().state,
            resume: null,
            updatedAt: '2026-03-01T00:00:00.000Z',
            positionMetadata: {
                contentXtreamId: 202,
                playedAt: '2025-01-01T00:00:00.000Z',
            },
        },
    };
    assert.equal(
        activityResumePreviews(data, {
            started: data,
            sources: [{ source, entries: [resume, reset] }],
        }).length,
        0
    );
});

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

test('first visible artwork survives cursor and authoritative activity replacement but not source/consent change', () => {
    const url = 'https://art.test/12.jpg';
    const posters = new Map([[identity(source, 'series', '12'), url]]);
    const first = { ...verified(response()), artwork: posters };
    const second = verified(
        { ...response([entry('301', '13')]), cursor: undefined },
        first
    );
    assert.deepEqual(second.artwork, posters);
    const preview: ActivitySnapshot = {
        started: data,
        sources: [
            {
                source,
                entries: [],
                artwork: posters,
                artworkIncarnation: 'incarnation',
            },
        ],
    };
    const full: ActivitySnapshot = {
        started: data,
        sources: [{ source, entries: [entry()] }],
    };
    assert.deepEqual(selectedArtwork(data, preview, full), posters);
    assert.equal(
        selectedArtwork(
            { ...data, activityReadConsent: undefined },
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
        selectedArtwork(data, preview, {
            started: data,
            sources: [{ source, entries: [changed] }],
        }).size,
        0
    );
});
