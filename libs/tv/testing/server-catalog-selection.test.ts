import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrowsingProvider } from '@iptvnator/tv/data-access';
import { fixture, source, library } from './server-catalog-fixture';
test('server catalogue preference fence is sent and selected metadata is checked before rendering', async (t) => {
    const f = fixture(t);
    const signal = new AbortController().signal;
    const provider = createBrowsingProvider(
        source,
        { clear: () => undefined, request: async () => ({}) },
        { library },
        async () => undefined
    );
    const selection = {
        etag: '"pref-1"',
        fence: 'source-scope-pref1',
        scope: 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' as const,
        restricted: true,
        allows: (id: string) => id === '7',
    };
    try {
        f.setSelectionResponse(selection.etag);
        const page = await provider.catalog(
            'movie',
            '',
            0,
            'Synthetic',
            signal,
            'title',
            selection
        );
        assert.equal(page.items.length, 40);
        const call = f.requests.find((r) =>
            r.url.pathname.endsWith('/catalog')
        )!;
        assert.equal(call.url.searchParams.get('scope'), selection.scope);
        assert.equal(
            call.url.searchParams.get('categorySelectionEtag'),
            selection.etag
        );
        f.setSelectionConflict(true);
        let conflicts = 0;
        await assert.rejects(
            provider.catalog('movie', '', 0, 'Synthetic', signal, 'title', {
                ...selection,
                onConflict: () => {
                    conflicts++;
                },
            }),
            /Category selections changed/
        );
        assert.equal(conflicts, 1);
        f.setSelectionConflict(false);
        f.setSelectionResponse('"stale"');
        await assert.rejects(
            provider.catalog(
                'movie',
                '',
                0,
                'Synthetic',
                signal,
                'title',
                selection
            ),
            /Server browsing is unavailable/
        );
        f.setSelectionResponse(undefined);
        const countBefore = f.requests.filter((r) =>
            r.url.pathname.endsWith('/catalog')
        ).length;
        await assert.rejects(
            provider.catalog(
                'movie',
                '',
                0,
                'Synthetic',
                signal,
                'title',
                selection
            ),
            /Server category selection is not supported yet/
        );
        assert.equal(
            f.requests.filter((r) => r.url.pathname.endsWith('/catalog'))
                .length,
            countBefore
        );
        await provider.catalog('movie', '', 0, 'Synthetic', signal, 'title', {
            ...selection,
            restricted: false,
            allows: () => true,
        });
        assert.equal(
            f.requests
                .filter((r) => r.url.pathname.endsWith('/catalog'))
                .at(-1)
                ?.url.searchParams.has('categorySelectionEtag'),
            false
        );
        f.setSelectionResponse(selection.etag);
        await assert.rejects(
            provider.catalog('movie', '', 0, 'Synthetic', signal, 'title', {
                ...selection,
                allows: () => false,
            }),
            /Server browsing is unavailable/
        );
    } finally {
        provider.dispose();
    }
});

for (const mode of ['tv', 'server'] as const) {
    test(`Xtream category editor reports an unavailable inventory in ${mode} browsing`, async () => {
        let offline = true;
        const signal = new AbortController().signal;
        const client = createBrowsingProvider(
            { ...source, searchBrowsing: mode },
            {
                clear: () => undefined,
                request: async (_source, _route, { action }) => {
                    if (action === 'get_vod_streams') return [];
                    assert.equal(action, 'get_vod_categories');
                    if (offline) throw new Error('Synthetic inventory failure');
                    return [{ category_id: '1', category_name: 'Group 1' }];
                },
            },
            { library },
            async () => undefined
        );
        try {
            const categories = () => client.catalogCategories!('movie', signal);
            const expected = [{ id: '1', name: 'Group 1' }];
            await assert.rejects(categories(), /Synthetic inventory failure/);
            offline = false;
            assert.deepEqual(await categories(), expected);
            offline = true;
            await assert.rejects(categories(), /Synthetic inventory failure/);
            if (mode === 'tv') {
                const page = await client.catalog('movie', '', 0, '', signal);
                assert.deepEqual(page.categories, expected);
            }
        } finally {
            client.dispose();
        }
    });
}
