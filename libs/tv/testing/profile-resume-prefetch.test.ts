import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useProfileSession } from '@iptvnator/tv/feature';
import {
    ActivityResumeLibrary,
    chooseProfileSync,
    chooseResumePrefetch,
    validResumePrefetchGrant,
} from '@iptvnator/tv/data-access';
import { tvStorageKey, type Source } from '@iptvnator/tv/util';
import { browser } from './dom';
import { settle } from './catalog-fixtures';
import { a, b, bId, server, setup, signal } from './profile-runtime-fixture';

const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic',
    password: 'synthetic',
};
const etag = '"revision"';
const scenarios = [
    'enabled',
    'legacy grant',
    'missing capability',
    'standalone',
    'explicit off',
    'global rollback',
    'revision changed',
    'source changed',
    'immediate selection',
    'prefetch removed at selection',
] as const;
for (const scenario of scenarios) {
    test(`cold picker ${scenario}: exact eligible page prepared before choice, no unauthorized read`, async (t) => {
        const {
            library,
            requests,
            permits,
            bumpRevision,
            changeSource,
            personalReads,
            capabilities,
        } = await prepare(t, scenario);
        let result!: ReturnType<typeof useProfileSession>;
        const root = document.createElement('div');
        function Session() {
            result = useProfileSession(
                scenario === 'standalone'
                    ? undefined
                    : 'synthetic-server-client'
            );
            return h(
                'div',
                null,
                result.pickerOpen
                    ? 'picker'
                    : result.renderView
                      ? 'home'
                      : 'boot'
            );
        }
        t.after(() => render(null, root));
        const wait = async (check: () => boolean) => {
            for (let n = 0; n < 100 && !check(); n++)
                await act(async () => {
                    await settle();
                });
            assert.ok(check());
        };
        await act(() => render(h(Session, {}), root));
        await wait(() => root.textContent === 'picker');
        const prepares = [
            'enabled',
            'revision changed',
            'source changed',
            'immediate selection',
            'prefetch removed at selection',
        ].includes(scenario);
        if (prepares) {
            await wait(() => requests.length === 2);
            assert.equal(root.textContent, 'picker');
            assert.deepEqual([...requests].sort(), ['default', bId].sort());
            assert.equal(result.renderView, false);
        } else {
            assert.deepEqual(personalReads, []);
        }
        if (prepares && scenario !== 'immediate selection') {
            await act(async () => {
                permits.forEach((resolve) => resolve());
                await settle();
            });
        }
        await wait(() => root.textContent === 'picker');
        if (scenario === 'revision changed') bumpRevision();
        if (scenario === 'source changed') changeSource();
        if (scenario === 'prefetch removed at selection')
            capabilities.splice(
                capabilities.indexOf('activity-resume-prefetch-v1'),
                1
            );
        await act(async () => {
            await result.select(bId, '', signal());
        });
        assert.equal(root.textContent, 'home');
        const pending = result.resumePrefetch.take(
            source,
            () => result.repo.current!.data,
            signal()
        );
        if (scenario === 'immediate selection') {
            assert.equal(root.textContent, 'home');
            permits.forEach((resolve) => resolve());
        }
        const page = await pending;
        if (scenario === 'enabled' || scenario === 'immediate selection') {
            assert.equal(page?.entries[0].address.scope, b.scope);
            assert.equal(page?.entries[0].state.resume?.positionSeconds, 42);
        } else assert.equal(page, undefined);
        assert.equal(
            await result.resumePrefetch.take(
                source,
                () => result.repo.current!.data,
                signal()
            ),
            undefined
        );
        if (scenario === 'enabled') {
            await act(async () => result.openPicker());
            assert.equal(root.textContent, 'picker');
            assert.ok(result.profiles?.profiles.length);
            await wait(() => requests.length === 4);
            assert.equal(root.textContent, 'picker');
            await act(async () => {
                permits.slice(2).forEach((resolve) => resolve());
                await settle();
            });
            await act(async () => result.select('default', '', signal()));
            assert.equal(root.textContent, 'home');
            const next = await result.resumePrefetch.take(
                source,
                () => result.repo.current!.data,
                signal()
            );
            assert.equal(next?.entries[0].address.scope, 'shared');
        }
        assert.equal(requests.includes(a.id), false);
        if (!prepares) assert.deepEqual(requests, []);
        else
            assert.equal(
                validResumePrefetchGrant(library)?.generation,
                validResumePrefetchGrant(result.data.library)?.generation
            );
    });
}

async function prepare(t: TestContext, scenario: (typeof scenarios)[number]) {
    const dom = browser(t);
    if (scenario === 'global rollback')
        Object.defineProperty(dom.window, 'localStorage', {
            value: {
                getItem: (key: string) =>
                    key ===
                    tvStorageKey('iptvnator.tv.disableLibraryReadOptimizations')
                        ? '1'
                        : null,
            },
        });
    const capabilities = [
        'profiles-v1',
        'activity-resume-prefetch-v1',
        'favorites-v1',
        'activity-v1',
        ...(scenario === 'missing capability' ? [] : ['history-v1']),
    ];
    server(t, undefined, capabilities);
    const { storage, library: base, db } = await setup(t);
    const sync = chooseProfileSync(base, 'all', true);
    const library =
        scenario === 'legacy grant'
            ? sync
            : chooseResumePrefetch(sync, scenario !== 'explicit off');
    const prefs = {
        appliedGeneration: sync.profileSync!.generation,
        activity: 'server' as const,
    };
    const consent = (scope: typeof b.scope) => ({
        url: sync.profileSync!.url,
        instanceId: library.instanceId,
        scope,
        generation: 'consent-' + scope,
    });
    await storage.write({
        ...(await storage.read()),
        library,
        sources: [source],
        activeId: source.id,
        profileSyncPreferences: prefs,
        activityReadConsent: consent('shared'),
    });
    for (const profile of [a, b])
        await storage.updateProfileState(library, profile, (s) => ({
            ...s,
            profileSyncPreferences: prefs,
            activityReadConsent: consent(profile.scope),
        }));
    const personalReads: string[] = [];
    db.holdRequest = (operation, key) => {
        if (operation === 'get' && typeof key === 'string' && key.includes(bId))
            personalReads.push(key);
        return false;
    };
    let currentEtag = etag;
    const prevSource = ActivityResumeLibrary.prototype.catalogueSource;
    Object.defineProperty(ActivityResumeLibrary.prototype, 'catalogueSource', {
        configurable: true,
        writable: true,
        value: async () => ({ source, etag: currentEtag }),
    });
    const original = globalThis.fetch;
    const requests: string[] = [];
    let revision = 1;
    const permits: (() => void)[] = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/resume-prefetch')) {
            const profileId = url.searchParams.get('profileId')!;
            const scope = url.searchParams.get('scope')!;
            requests.push(profileId);
            assert.equal(url.searchParams.get('limit'), '12');
            assert.equal(url.searchParams.get('profilesRevision'), '1');
            await new Promise<void>((resolve) => permits.push(resolve));
            return Response.json({
                instanceId: library.instanceId,
                scope,
                sourceEtag: etag,
                context: {
                    provider: 'xtream',
                    sourceId: 'source',
                    sourceIncarnation: 'incarnation',
                },
                revision: 'a'.repeat(64),
                profileId,
                profilesRevision: 1,
                entries: [
                    {
                        address: {
                            scope,
                            instanceId: library.instanceId,
                            sourceId: 'source',
                            sourceIncarnation: 'incarnation',
                            content: {
                                provider: 'xtream',
                                kind: 'episode',
                                id: '201',
                                seriesId: '12',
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
                    },
                ],
            });
        }
        const response = await original(input, init);
        if (url.pathname.endsWith('/profiles'))
            return Response.json({ ...(await response.json()), revision });
        return response;
    };
    t.after(() => {
        permits.forEach((resolve) => resolve());
        globalThis.fetch = original;
        Object.defineProperty(
            ActivityResumeLibrary.prototype,
            'catalogueSource',
            { configurable: true, writable: true, value: prevSource }
        );
        storage.close();
    });
    return {
        library,
        requests,
        permits,
        bumpRevision: () => revision++,
        changeSource: () => {
            currentEtag = '"replacement"';
        },
        personalReads,
        capabilities,
    };
}
