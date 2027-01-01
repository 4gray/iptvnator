import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
    createActivityReadConsent,
    NativePlayer,
    projectServerActivity,
    type ActivityEntry,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    recordProgress,
    setWatchState,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const source = {
    id: 'synthetic-source',
    libraryId: 'stored-source',
    provider: 'xtream',
    name: 'Synthetic source',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
} satisfies Source;
const item: Media = {
    id: identity(source, 'movie', '101'),
    sourceId: source.id,
    providerId: '101',
    kind: 'movie',
    title: 'Synthetic movie',
    raw: {},
};
const library = {
    url: 'https://library.test/api',
    token: 'synthetic-token',
    instanceId: 'instance',
    originals: {},
    lastSync: 0,
};
function observation(time: number, reset: boolean): ActivityEntry {
    return {
        address: {
            instanceId: library.instanceId,
            scope: 'shared',
            sourceId: source.libraryId,
            sourceIncarnation: 'incarnation',
            content: { provider: 'xtream', kind: 'vod', id: '101' },
        },
        state: {
            revision: 2,
            generation: 1,
            owner: null,
            resume: reset
                ? null
                : { positionSeconds: 42, durationSeconds: 100 },
            watched: false,
            watchedOrigin: null,
            updatedAt: new Date(time).toISOString(),
        },
    };
}

test('confirmed completion after manual watch action yields to newer server reset or resume but preserves local archive and legacy fence', async () => {
    const dom = new JSDOM('<video></video>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    Object.defineProperties(video, {
        paused: { value: false },
        currentSrc: { get: () => video.src },
        load: { value: () => undefined },
        play: { value: async () => undefined },
        pause: { value: () => undefined },
        duration: { value: 100 },
        readyState: { value: 4 },
        currentTime: { value: 0, writable: true },
    });
    const base = { ...initialData(), library, sources: [source] };
    const enabled = {
        ...base,
        activityReadConsent: createActivityReadConsent(base),
    };
    let local = setWatchState(enabled, item, 'reset', Date.now() - 1000);
    const revision = local.positions[item.id].revision;
    let owns = true;
    let saves = 0;
    const player = new NativePlayer(
        video,
        async () => {
            throw new Error('scope must own save');
        },
        () => undefined,
        () => undefined
    );
    try {
        await player.play(
            item,
            { url: 'https://provider.test/sample.mp4' },
            0,
            revision,
            {
                owns: () => owns,
                save: async (progress) => {
                    saves++;
                    local = recordProgress(local, progress);
                },
            }
        );
        player.persist();
        assert.equal(saves, 0, 'unconfirmed play must not stamp activity');
        video.dispatchEvent(new dom.window.Event('playing'));
        video.currentTime = 100;
        video.dispatchEvent(new dom.window.Event('ended'));
        const completed = local.positions[item.id];
        assert.equal(completed.watched, true);
        assert.equal(completed.revision, revision);

        const project = (time: number, reset: boolean) =>
            projectServerActivity(local, {
                started: local,
                sources: [{ source, entries: [observation(time, reset)] }],
            });
        assert.equal(
            project(completed.updated - 1000, true).positions[item.id],
            completed
        );
        const newerReset = project(completed.updated + 1000, true);
        assert.equal(newerReset.positions[item.id].reset, true);
        assert.equal(newerReset.positions[item.id].activityRemote, true);
        const newerResume = project(completed.updated + 2000, false);
        assert.equal(newerResume.positions[item.id].seconds, 42);
        assert.equal(newerResume.positions[item.id].watched, false);
        assert.equal(
            local.positions[item.id],
            completed,
            'remote activity remains an overlay'
        );
        assert.equal(completed.activityLocalModifiedAt, completed.updated);

        // Older manual rows without an intent timestamp still fail closed, since
        // the history ordering timestamp cannot identify when the user decided.
        const legacy = {
            ...local,
            positions: {
                [item.id]: { ...completed, activityLocalModifiedAt: undefined },
            },
        };
        const legacyProjection = projectServerActivity(legacy, {
            started: legacy,
            sources: [
                {
                    source,
                    entries: [observation(completed.updated + 1000, true)],
                },
            ],
        });
        assert.equal(legacyProjection.positions[item.id].watched, true);
        const before = saves;
        owns = false;
        player.persist();
        assert.equal(saves, before, 'retired owner cannot stamp or save');
    } finally {
        player.dispose();
        dom.window.close();
        Object.assign(globalThis, previous);
    }
});
