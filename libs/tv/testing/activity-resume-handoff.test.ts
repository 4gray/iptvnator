import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { JSDOM } from 'jsdom';
import { activityAddressKey } from '@iptvnator/shared/interfaces/activity-sync';
import {
    activityResumePreviews,
    filterSupersededSeriesResumes,
    carryVerifiedResumeMappings,
    createActivityReadConsent,
    projectServerActivity,
    type ActivityEntry,
    type ActivitySnapshot,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    resumeSeconds,
    type Media,
    type Progress,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { useActivitySnapshot, type TvModel } from '@iptvnator/tv/feature';
import { useHomeFeature } from '@iptvnator/tv/feature/use-home-feature';

const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const initial: UserData = {
    ...initialData(),
    sources: [source],
    activeId: source.id,
    library: {
        url: 'https://library.test/api',
        token: 'synthetic',
        instanceId: 'instance',
        lastSync: 0,
        originals: {},
    },
};
const selected: UserData = {
    ...initial,
    activityReadConsent: createActivityReadConsent(initial),
};
const episode = (id: string, series = '12'): Media => ({
    id: identity(source, 'episode', series + ':1:' + id),
    sourceId: source.id,
    providerId: id,
    parentId: identity(source, 'series', series),
    kind: 'episode',
    title: 'Synthetic episode',
    raw: {},
});
function entry(id: string, watched = false, series = '12'): ActivityEntry {
    return {
        address: {
            instanceId: 'instance',
            scope: 'shared',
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
            watched,
            watchedOrigin: watched ? 'manual' : null,
            resume: watched
                ? null
                : { positionSeconds: 42, durationSeconds: 100 },
            updatedAt: watched
                ? '2026-02-01T00:00:00Z'
                : '2026-01-01T00:00:00Z',
        },
    };
}
function browser(t: TestContext) {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://tv.test' });
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
    });
    const root = dom.window.document.getElementById('root')!;
    t.after(() => {
        render(null, root);
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    return root;
}
test('Home never revives older unfinished known episode after later remote completion with unresolved media', async (t) => {
    const root = browser(t);
    const old: Progress = {
        item: episode('201'),
        updated: Date.parse('2026-01-01T00:00:00Z'),
        seconds: 42,
        duration: 100,
    };
    const data = {
        ...selected,
        history: [old],
        positions: { [old.item.id]: old },
    };
    const snapshot: ActivitySnapshot = {
        started: data,
        sources: [{ source, entries: [entry('201'), entry('202', true)] }],
    };
    const view = {
        data: projectServerActivity(data, snapshot),
        home: [],
        favoriteItems: () => [],
        activitySync: {
            snapshot,
            previewResumes: activityResumePreviews(data, snapshot),
        },
    } as unknown as TvModel;
    let history: Progress[] = [];
    function Harness() {
        history = useHomeFeature(view).history;
        return null;
    }
    await act(async () => render(h(Harness, {}), root));
    assert.deepEqual(history, []);
    assert.equal(
        data.positions[old.item.id].seconds,
        42,
        'no durable state mutation'
    );
});
test('a later compact page and full snapshot retain an already verified episode and saved position', async (t) => {
    const root = browser(t);
    const repo = { current: { data: selected } };
    let hook!: ReturnType<typeof useActivitySnapshot>;
    const user = {
        data: selected,
        repo,
        ownsView: () => true,
        viewSignal: new AbortController().signal,
    } as unknown as Parameters<typeof useActivitySnapshot>[0];
    function Harness() {
        hook = useActivitySnapshot(user);
        return null;
    }
    await act(async () => render(h(Harness, {}), root));
    const remote = entry('201'),
        item = episode('201');
    const early: ActivitySnapshot = {
        started: selected,
        sources: [
            {
                source,
                entries: [remote],
                resolvedEpisodes: new Map([
                    [
                        activityAddressKey(remote.address),
                        { item, checkedAt: Date.now() },
                    ],
                ]),
            },
        ],
    };
    await act(async () => hook.replacePreview(early));
    assert.equal(
        resumeSeconds(hook.projection(selected).positions[item.id]),
        42
    );
    // Right at the edge, another page can land between exact episode
    // resolution and the player reading its starting position.
    await act(async () =>
        hook.replacePreview({
            started: selected,
            sources: [{ source, entries: [remote, entry('301', false, '13')] }],
        })
    );
    assert.equal(
        resumeSeconds(hook.projection(selected).positions[item.id]),
        42,
        'pagination must preserve an already verified episode'
    );
    await act(async () =>
        hook.replace({
            started: selected,
            sources: [{ source, entries: [remote] }],
        })
    );
    assert.equal(
        resumeSeconds(hook.projection(selected).positions[item.id]),
        42
    );

    // A refresh started before the mapping existed. It owns the progress,
    // while the resolution completed on the current full snapshot stays valid.
    const refreshed = entry('201');
    refreshed.state.revision++;
    refreshed.state.resume!.positionSeconds = 58;
    await act(async () =>
        hook.replace({
            started: selected,
            sources: [{ source, entries: [refreshed] }],
        })
    );
    assert.equal(
        resumeSeconds(hook.projection(selected).positions[item.id]),
        58,
        'a delayed full refresh must keep the verified episode with the incoming position'
    );
    await act(async () => hook.clear());
    assert.equal(hook.projection(selected).positions[item.id], undefined);
});

test('unresolved later reset suppresses older same-series candidates but preserves newer local and unrelated scopes', () => {
    const old: Progress = {
        item: episode('201'),
        updated: Date.parse('2026-01-01'),
        seconds: 42,
        duration: 100,
    };
    const other: Progress = { ...old, item: episode('301', '13') };
    const reset = entry('202', true);
    reset.state = { ...reset.state, watched: false, watchedOrigin: null };
    const data = {
        ...selected,
        history: [old, other],
        positions: { [old.item.id]: old, [other.item.id]: other },
    };
    const snap: ActivitySnapshot = {
        started: data,
        sources: [{ source, entries: [entry('201'), reset] }],
    };
    assert.deepEqual(filterSupersededSeriesResumes(data, snap, [old, other]), [
        other,
    ]);
    const local = { ...old, activityLocalModifiedAt: Date.parse('2026-03-01') };
    const newer = {
        ...data,
        positions: { ...data.positions, [old.item.id]: local },
    };
    assert.deepEqual(filterSupersededSeriesResumes(newer, snap, [old, other]), [
        old,
        other,
    ]);
    const foreign = {
        ...snap,
        sources: [
            {
                source,
                entries: [
                    {
                        ...reset,
                        address: {
                            ...reset.address,
                            scope: 'profile:11111111-1111-4111-8111-111111111111' as const,
                        },
                    },
                ],
            },
        ],
    };
    assert.deepEqual(
        filterSupersededSeriesResumes(data, foreign, [old, other]),
        [old, other]
    );
    const changed = {
        ...snap,
        sources: [
            { source: { ...source, password: 'different' }, entries: [reset] },
        ],
    };
    assert.deepEqual(
        filterSupersededSeriesResumes(data, changed, [old, other]),
        [old, other]
    );
});
test('handoff uses full state and rejects a different incarnation, consent or source identity', () => {
    const remote = entry('201'),
        item = episode('201');
    const early: ActivitySnapshot = {
        started: selected,
        sources: [
            {
                source,
                entries: [remote],
                resolvedEpisodes: new Map([
                    [
                        activityAddressKey(remote.address),
                        { item, checkedAt: Date.now() },
                    ],
                ]),
            },
        ],
    };
    const full: ActivitySnapshot = {
        started: selected,
        sources: [
            {
                source,
                entries: [
                    {
                        ...remote,
                        state: {
                            ...remote.state,
                            revision: 4,
                            resume: {
                                positionSeconds: 75,
                                durationSeconds: 100,
                            },
                        },
                    },
                ],
            },
        ],
    };
    assert.equal(
        resumeSeconds(
            projectServerActivity(
                selected,
                carryVerifiedResumeMappings(selected, full, early)
            ).positions[item.id]
        ),
        75
    );
    const wrongIncarnation = {
        ...full,
        sources: [
            {
                source,
                entries: [
                    {
                        ...remote,
                        address: {
                            ...remote.address,
                            sourceIncarnation: 'other',
                        },
                    },
                ],
            },
        ],
    };
    assert.equal(
        carryVerifiedResumeMappings(selected, wrongIncarnation, early)
            ?.sources[0].resolvedEpisodes?.size,
        undefined
    );
    const wrongConsent = {
        ...early,
        started: {
            ...selected,
            activityReadConsent: {
                ...selected.activityReadConsent!,
                generation: 'other',
            },
        },
    };
    assert.equal(
        carryVerifiedResumeMappings(selected, full, wrongConsent),
        full
    );
    const wrongSource = {
        ...early,
        sources: [
            { ...early.sources[0], source: { ...source, password: 'changed' } },
        ],
    };
    assert.equal(
        carryVerifiedResumeMappings(selected, full, wrongSource)?.sources[0]
            .resolvedEpisodes?.size,
        undefined
    );
});
