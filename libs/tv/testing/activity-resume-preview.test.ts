import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import { useResumePreview } from '../feature/src/use-resume-preview';
import type { useUserData } from '../feature/src/user-data';
import {
    createActivityReadConsent,
    activityResumePreviews,
    ActivityResumeLibrary,
    type ActivitySnapshot,
    readResumePage,
    verifyResumePage,
    visibleResumeEntries,
    type ActivityEntry,
} from '@iptvnator/tv/data-access';
import type {
    ActivityLocalStore,
    ActivityResumePreviewResponse,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
    initialData,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';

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

test('newer local series reset and exact owned pending intent suppress remote peek, foreign intent cannot', async () => {
    const page = verified(response());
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
test('actual preview hook waits for selected ownership/consent, pages only on demand and retires on full result', async (t) => {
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
    const controller = new AbortController();
    const published: (ActivitySnapshot | undefined)[] = [];
    const calls: { limit: number; cursor?: string }[] = [];
    const repo = { current: { data: initial as UserData } };
    let owns = false;
    let requestMore: ((count?: number) => void) | undefined;
    const originalSource = ActivityResumeLibrary.prototype.catalogueSource;
    const originalPreview = ActivityResumeLibrary.prototype.resumePreview;
    Object.defineProperty(ActivityResumeLibrary.prototype, 'catalogueSource', {
        configurable: true,
        writable: true,
        value: async () => ({ source, etag }),
    });
    Object.defineProperty(ActivityResumeLibrary.prototype, 'resumePreview', {
        configurable: true,
        writable: true,
        value: async (
            _source: Source,
            _etag: string,
            _scope: string,
            limit: number,
            _signal: AbortSignal,
            cursor?: string
        ) => {
            calls.push({ limit, cursor });
            return cursor
                ? { ...response([entry('301', '13')]), cursor: undefined }
                : response();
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
            'resumePreview',
            { configurable: true, writable: true, value: originalPreview }
        );
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    function Harness({ complete }: { complete: boolean }) {
        const user = {
            data: repo.current.data,
            repo,
            storageReady: true,
            viewSignal: controller.signal,
            ownsView: () => owns,
        } as unknown as ReturnType<typeof useUserData>;
        requestMore = useResumePreview(
            user,
            false,
            complete,
            undefined,
            (value) => published.push(value)
        );
        return null;
    }
    const show = async (complete = false) => {
        await act(async () => {
            render(h(Harness, { complete }), root);
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        });
    };
    await show();
    assert.deepEqual(calls, []);
    repo.current.data = data;
    owns = true;
    await show();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, [{ limit: 12, cursor: undefined }]);
    assert.equal(
        published[published.length - 1]?.sources[0]?.entries.length,
        1
    );
    await act(async () => {
        requestMore?.(6);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(calls, [
        { limit: 12, cursor: undefined },
        { limit: 6, cursor: 'next' },
    ]);
    assert.equal(
        published[published.length - 1]?.sources[0]?.entries.length,
        2
    );
    await show(true);
    assert.equal(published[published.length - 1], undefined);
    requestMore?.(6);
    assert.equal(calls.length, 2);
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
