import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    ResumePrefetch,
    type ResumePrefetchContext,
} from '@iptvnator/tv/data-access';
import { chooseProfileSync } from '@iptvnator/tv/data-access';
import { markUserDataOwner } from '@iptvnator/tv/data-access';
import {
    initialData,
    identity,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import type { ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';

import {
    source,
    base,
    grant,
    library,
    context,
    etag,
    reply,
    selection,
    client,
} from './resume-prefetch-transport-fixture';

test('prefetch page is one-use and only normally selected matching owner can claim', async () => {
    const selected = selection();
    const handle = new ResumePrefetch(context, () => context, 12, client());
    const page = await handle.take(
        () => selected,
        new AbortController().signal
    );
    assert.equal(page?.etag, etag);
    assert.equal(
        await handle.take(() => selected, new AbortController().signal),
        undefined
    );
    const noSelection = new ResumePrefetch(
        context,
        () => context,
        12,
        client()
    );
    assert.equal(
        await noSelection.take(() => undefined, new AbortController().signal),
        undefined
    );
});

test('a replaced source during profile selection cannot reuse a prepared page or a pending source check', async () => {
    const selected = selection();
    const checks: boolean[] = [];
    const handle = new ResumePrefetch(context, () => context, 12, {
        ...client(),
        catalogueSource: async (_id, _signal, coalesce) => {
            checks.push(!!coalesce);
            return { source, etag: coalesce ? etag : '"replaced"' };
        },
    });
    await handle.ready();
    assert.equal(
        await handle.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.deepEqual(checks, [true, false]);
});

test('no opt-in, stale profile, source or local consent do not allow a payload', async () => {
    let calls = 0;
    const observed = {
        ...client(),
        prefetch: async () => {
            calls++;
            return reply;
        },
    };
    const noGrant = { ...context, library: base };
    const denied = new ResumePrefetch(noGrant, () => noGrant, 12, observed);
    const selected = selection();
    assert.equal(
        await denied.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(calls, 0);
    let current: ResumePrefetchContext | undefined = context;
    const stale = new ResumePrefetch(context, () => current, 12, observed);
    current = {
        ...context,
        eligibility: { ...context.eligibility, profilesRevision: 3 },
    };
    assert.equal(
        await stale.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(calls, 0);
    current = context;
    const invalidConsent = new ResumePrefetch(
        context,
        () => current,
        12,
        observed
    );
    assert.equal(
        await invalidConsent.take(
            () => ({ ...selected, activityReadConsent: undefined }),
            new AbortController().signal
        ),
        undefined
    );
});

test('reject wrong reply binding and discard in-flight data on owner change or abort', async () => {
    for (const bad of [
        { ...reply, profileId: 'other' },
        { ...reply, profilesRevision: 3 },
        { ...reply, sourceEtag: '"other"' },
        { ...reply, scope: 'profile:other' },
    ]) {
        const selected = selection();
        const handle = new ResumePrefetch(
            context,
            () => context,
            12,
            client(bad)
        );
        assert.equal(
            await handle.take(() => selected, new AbortController().signal),
            undefined
        );
    }
    let release!: (v: unknown) => void;
    const deferred = {
        ...client(),
        prefetch: () =>
            new Promise<unknown>((resolve) => {
                release = resolve;
            }),
    };
    let selected = selection();
    const handle = new ResumePrefetch(context, () => context, 12, deferred);
    const result = handle.take(() => selected, new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    selected = selection();
    release(reply);
    assert.equal(await result, undefined);
    const signal = new AbortController();
    const cancelled = new ResumePrefetch(context, () => context, 12, deferred);
    const pending = cancelled.take(() => selected, signal.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal.abort();
    release(reply);
    assert.equal(await pending, undefined);
});

test('pre-profile capability denial never reads a credentialed source document', async () => {
    const selected = selection();
    let sourceReads = 0;
    const denied = new ResumePrefetch(context, () => context, 12, {
        ...client(),
        supportsPrefetch: async () => false,
        catalogueSource: async () => {
            sourceReads++;
            return { source, etag };
        },
    });
    assert.equal(
        await denied.take(() => selected, new AbortController().signal),
        undefined
    );
    assert.equal(sourceReads, 0);
});
