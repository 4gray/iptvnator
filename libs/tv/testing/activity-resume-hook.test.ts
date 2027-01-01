import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import { useResumePreview } from '@iptvnator/tv/feature';
import {
    ActivityResumeLibrary,
    type ActivitySnapshot,
} from '@iptvnator/tv/data-access';
import { type Source, type UserData } from '@iptvnator/tv/util';
import {
    source,
    initial,
    data,
    etag,
    entry,
    response,
    resetSeries,
} from './activity-resume-fixture';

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
    const originalAuthority =
        ActivityResumeLibrary.prototype.supportsResumePreview;
    ActivityResumeLibrary.prototype.supportsResumePreview = async () => true;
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
        complete,
        playing,
    }: {
        complete: boolean;
        playing: boolean;
    }) {
        const user = {
            data: repo.current.data,
            repo,
            storageReady: true,
            viewSignal: controller.signal,
            ownsView: () => owns,
        } as unknown as Parameters<typeof useResumePreview>[0];
        requestMore = useResumePreview(
            user,
            playing,
            complete,
            undefined,
            (value) => published.push(value)
        );
        return null;
    }
    const show = async (complete = false, playing = false) => {
        await act(async () => {
            render(h(Harness, { complete, playing }), root);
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
    await show(false, true);
    assert.equal(
        published[published.length - 1]?.sources[0]?.entries.length,
        2
    );
    requestMore?.(6);
    assert.equal(calls.length, 2);
    await show(true);
    repo.current.data = resetSeries(data);
    await show();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls.slice(2), [
        { limit: 12, cursor: undefined },
        { limit: 12, cursor: 'next' },
    ]);
    assert.equal(
        published[published.length - 1]?.sources[0]?.entries.length,
        1
    );
    assert.equal(
        published[published.length - 1]?.sources[0]?.entries[0]?.address.content
            .id,
        '301'
    );
    await show(true);
    requestMore?.(6);
    assert.equal(calls.length, 4);
});
