import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialData, type Media, type Progress } from '@iptvnator/tv/util';
import { mergeVisibleResumes } from '../feature/src/use-home-feature';
import {
    previewStillOwned,
    resolveSourcePreview,
    type PreviewAction,
} from '../feature/src/source-preview-action';
import { sourceJob } from '../feature/src/source-action-intent';
import type { TvModel } from '@iptvnator/tv/feature';
import { source } from './favorites-fixture';

const item: Media = {
    id: 'display-only',
    activityPreviewKey: 'exact-remote-address',
    sourceId: source.id,
    providerId: '51',
    kind: 'episode',
    parentId: 'parent',
    title: 'Saved episode',
    raw: {},
};
const canonical = { ...item, id: 'canonical', activityPreviewKey: undefined };
const progress = (item: Media, updated: number): Progress => ({
    item,
    updated,
    seconds: 15,
    duration: 100,
});

test('visible resumes merge by newest exact source and series, canonical wins equal recency, with every candidate retained', () => {
    const previews = Array.from({ length: 12 }, (_, index) =>
        progress(
            { ...item, id: String(index), parentId: 'series-' + index },
            index
        )
    );
    const tied = mergeVisibleResumes(
        [progress(canonical, 50)],
        [progress(item, 50), ...previews]
    );
    assert.equal(tied.length, 13);
    assert.equal(tied[0].item.id, canonical.id);
    assert.equal(
        tied.some((entry) => entry.item.id === item.id),
        false
    );
    assert.deepEqual(
        tied.slice(1).map((entry) => entry.updated),
        [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
    );
    const newer = mergeVisibleResumes(
        [progress(canonical, 50)],
        [progress(item, 51)]
    );
    assert.equal(newer.length, 1);
    assert.equal(newer[0].item.id, item.id);
    assert.equal(
        mergeVisibleResumes(
            [progress(canonical, 50)],
            [progress({ ...item, sourceId: 'other' }, 51)]
        ).length,
        2
    );
});

function fixture(
    resolve: (item: Media, signal: AbortSignal) => Promise<Media>
) {
    const view = new AbortController();
    const tv = {
        route: { view: 'home' },
        data: { ...initialData(), activeId: source.id, sources: [source] },
        viewSignal: view.signal,
        ownsView: () => true,
        activitySync: { resolvePreview: resolve },
    } as unknown as TvModel;
    const job = sourceJob(
        item,
        'play',
        { focus: 'resume', scroll: 0 },
        source,
        tv,
        1,
        'view'
    );
    const owned: PreviewAction = {
        job,
        controller: new AbortController(),
        viewSignal: view.signal,
    };
    return {
        tv,
        owned,
        view,
        owns: () => previewStillOwned(owned, tv, 'view', 1),
    };
}

test('selected resume resolves one exact canonical episode; preview and cross-parent results cannot play', async () => {
    for (const returned of [
        canonical,
        item,
        { ...canonical, parentId: 'other' },
        { ...canonical, providerId: '52' },
    ]) {
        let reads = 0;
        const { tv, owned, owns } = fixture(async (value, signal) => {
            assert.equal(value, item);
            assert.equal(signal.aborted, false);
            reads++;
            return returned;
        });
        let accepted: Media | undefined;
        let refused = false;
        await resolveSourcePreview(
            tv,
            owned,
            owns,
            (media) => {
                accepted = media;
            },
            () => {
                refused = true;
            }
        );
        assert.equal(reads, 1);
        assert.equal(accepted, returned === canonical ? canonical : undefined);
        assert.equal(refused, returned !== canonical);
    }
});

test('cancelled or replaced owner, source, view and generation never launch or show stale errors', async () => {
    for (const invalidate of [
        'cancel',
        'view',
        'route',
        'source',
        'generation',
    ] as const) {
        let complete!: (value: Media) => void;
        const { tv, owned, view } = fixture(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        let context = 'view';
        let generation = 1;
        let calls = 0;
        const promise = resolveSourcePreview(
            tv,
            owned,
            () => previewStillOwned(owned, tv, context, generation),
            () => {
                calls++;
            },
            () => {
                calls++;
            }
        );
        if (invalidate === 'cancel') owned.controller.abort();
        if (invalidate === 'view') view.abort();
        if (invalidate === 'route') context = 'other';
        if (invalidate === 'source')
            tv.data.sources = [{ ...source, password: 'replacement' }];
        if (invalidate === 'generation') generation++;
        complete(canonical);
        await promise;
        assert.equal(calls, 0);
    }
});
