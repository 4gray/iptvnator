import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    ProfileResumePrefetch,
    useProfileResumePrefetch,
} from '../feature/src/profile-resume-prefetch';
import {
    chooseProfileSync,
    validResumePrefetchGrant,
    type ResumePrefetchEligibility,
    type UserDataStorage,
} from '@iptvnator/tv/data-access';
import { initialData, type Source, type UserData } from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import { browser } from './dom';

const library = chooseProfileSync(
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

test('late authenticated list, grant, and active source still start background prefetch after intro deadline without hiding picker', async (t) => {
    browser(t);
    let now = 100;
    t.mock.method(Date, 'now', () => now);
    let calls = 0;
    const storage = {
        readResumePrefetchEligibility: async () => {
            calls++;
            return [];
        },
    } as unknown as UserDataStorage;
    let result!: ReturnType<typeof useProfileResumePrefetch>;
    let current: UserData = { ...data, library: undefined, sources: [] };
    const root = document.createElement('div');
    function View({
        opened,
        discovered,
    }: {
        opened: boolean;
        discovered: boolean;
    }) {
        result = useProfileResumePrefetch({
            storage,
            list: discovered ? list : undefined,
            current: () => current,
            startup: true,
            pickerOpen: opened,
            ready: true,
        });
        return null;
    }
    t.after(() => render(null, root));
    await act(() =>
        render(h(View, { opened: false, discovered: false }), root)
    );
    now += 6000;
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(calls, 0);
    current = { ...data, sources: [] };
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(calls, 0);
    current = data;
    await act(() => render(h(View, { opened: true, discovered: true }), root));
    assert.equal(result.preparing, false, 'expired intro stays dismissed');
    assert.equal(
        calls,
        1,
        'same list becoming eligible starts prefetch despite expired deadline'
    );
});

for (const cancelled of [false, true])
    test(`rapid selected claim ${cancelled ? 'retires on abort' : 'waits for exact in-flight eligibility without restarting'}`, async () => {
        let release!: (entries: readonly ResumePrefetchEligibility[]) => void;
        let created = 0,
            takes = 0;
        const pool = new ProfileResumePrefetch((_context, current) => {
            created++;
            return {
                ready: async () => undefined,
                settled: () => true,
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
            () => data,
            () => true
        );
        pool.accept({ id: 'default', revision: 1 });
        const signal = new AbortController();
        const result = pool.take(source, () => data, signal.signal);
        assert.equal(created, 0);
        if (cancelled) signal.abort();
        release([entry]);
        await preparing;
        assert.deepEqual(await result, cancelled ? undefined : fixturePage);
        assert.equal(created, cancelled ? 0 : 1);
        assert.equal(takes, cancelled ? 0 : 1);
    });
