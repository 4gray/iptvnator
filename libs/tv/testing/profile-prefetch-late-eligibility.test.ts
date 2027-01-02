import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    ProfileResumePrefetch,
    useProfileResumePrefetch,
} from '@iptvnator/tv/feature';
import {
    chooseProfileSync,
    chooseResumePrefetch,
    validResumePrefetchGrant,
    type ResumePrefetchEligibility,
    type UserDataStorage,
} from '@iptvnator/tv/data-access';
import { initialData, type Source, type UserData } from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import { browser } from './dom';

const sync = chooseProfileSync(
    {
        url: 'https://fixture.test/api',
        token: 'fixture',
        instanceId: 'fixture',
        lastSync: 0,
        originals: {},
    },
    'all',
    true
);
const library = chooseResumePrefetch(sync, true);
const source: Source = {
    id: 'fixture-local',
    libraryId: 'fixture-server',
    provider: 'xtream',
    name: 'Fixture',
    url: 'https://fixture-provider.test/',
    username: 'fixture',
    password: 'fixture',
};
const data: UserData = {
    ...initialData(),
    library,
    activeId: source.id,
    sources: [source],
};
const list: ServerProfileList = {
    enabled: true,
    revision: 1,
    profiles: [
        {
            id: 'default',
            scope: 'shared',
            name: 'Fixture',
            colour: '#ffffff',
            hasPin: false,
            kids: false,
            sortOrder: 0,
        },
    ],
};
const grant = validResumePrefetchGrant(library)!;
const entry: ResumePrefetchEligibility = {
    profileId: 'default',
    profilesRevision: 1,
    scope: 'shared',
    instanceId: library.instanceId,
    consentGeneration: 'fixture-consent',
    grantGeneration: grant.grantGeneration,
    prefetchGeneration: grant.generation,
    libraryUrl: grant.url,
    ownerBinding: grant.ownerBinding,
};
const fixturePage = {
    etag: '"fixture"',
    revision: 'a'.repeat(64),
    incarnation: 'fixture',
    entries: [],
    artwork: new Map<string, string>(),
};

test('a late authenticated list, explicit grant and active source start background prefetch on the same picker', async (t) => {
    browser(t);
    let calls = 0;
    const storage = {
        readResumePrefetchEligibility: async () => {
            calls++;
            return [];
        },
    } as unknown as UserDataStorage;
    let current: UserData = { ...data, library: undefined, sources: [] };
    const root = document.createElement('div');
    function View({
        opened,
        discovered,
    }: {
        opened: boolean;
        discovered: boolean;
    }) {
        useProfileResumePrefetch({
            storage,
            list: discovered ? list : undefined,
            current: () => current,
            pickerOpen: opened,
            ready: true,
        });
        return null;
    }
    t.after(() => render(null, root));
    await act(() =>
        render(h(View, { opened: false, discovered: false }), root)
    );
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(calls, 0);
    current = { ...data, sources: [] };
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(calls, 0);
    current = { ...data, library: sync };
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(calls, 0, 'all-profile sync alone is insufficient');
    current = data;
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(
        calls,
        1,
        'same list becoming eligible starts background prefetch'
    );
});

for (const scenario of [
    'verified',
    'aborted',
    'route changed',
    'no receipt',
    'revision changed',
])
    test(`rapid selection while eligibility is pending: ${scenario}`, async () => {
        let currentData = data;
        let release!: (entries: readonly ResumePrefetchEligibility[]) => void;
        let created = 0,
            takes = 0;
        const pool = new ProfileResumePrefetch((_context, current) => {
            created++;
            return {
                ready: async () => undefined,
                discard: () => undefined,
                take: async () => {
                    takes++;
                    return current() ? fixturePage : undefined;
                },
            };
        });
        const preparing = pool.prepare(
            {
                readResumePrefetchEligibility: () =>
                    new Promise((resolve) => {
                        release = resolve;
                    }),
            },
            list,
            () => currentData,
            () => true
        );
        pool.accept(
            scenario === 'no receipt'
                ? undefined
                : {
                      id: 'default',
                      revision: scenario === 'revision changed' ? 2 : 1,
                  }
        );
        const signal = new AbortController();
        const result = pool.take(source, () => currentData, signal.signal);
        assert.equal(created, 0);
        if (scenario === 'aborted') signal.abort();
        if (scenario === 'route changed')
            currentData = {
                ...data,
                sources: [{ ...source, searchBrowsing: 'tv' }],
            };
        release([entry]);
        await preparing;
        const verified = scenario === 'verified';
        assert.deepEqual(await result, verified ? fixturePage : undefined);
        assert.equal(created, verified ? 1 : 0);
        assert.equal(takes, verified ? 1 : 0);
    });

test('a retired picker aborts a pending claim before the transport completes', async () => {
    let release!: () => void;
    let discarded = false;
    const pool = new ProfileResumePrefetch(() => ({
        ready: async () => undefined,
        discard: () => {
            discarded = true;
        },
        take: async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return fixturePage;
        },
    }));
    await pool.prepare(
        { readResumePrefetchEligibility: async () => [entry] },
        list,
        () => data,
        () => true
    );
    pool.accept({ id: 'default', revision: 1 });
    const result = pool.take(source, () => data, new AbortController().signal);
    pool.discard();
    assert.equal(discarded, true);
    release();
    assert.equal(await result, undefined);
});
