import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Source } from '@iptvnator/tv/util';

export const source = {
    id: 'synthetic-tv-source',
    provider: 'xtream',
    libraryId: 'stored-source',
    name: 'Synthetic source',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
    searchBrowsing: 'server',
} satisfies Source;
export const library = {
    url: 'https://library.test/api',
    instanceId: 'synthetic-instance',
    token: 'synthetic-token',
    originals: {},
    lastSync: 0,
};
export const fixture = (t: TestContext) => {
    const requests: {
        url: URL;
        headers: Headers;
        signal?: AbortSignal | null;
    }[] = [];
    const original = globalThis.fetch;
    let capability = true,
        account = source.password,
        instance = library.instanceId;
    let tag = 1;
    const etag = () => '"generation-' + tag + '"';
    let revision = 1,
        fail = false;
    let selectionResponse: string | undefined;
    let selectionConflict = false;
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        requests.push({
            url,
            headers: new Headers(init?.headers),
            signal: init?.signal,
        });
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                storage: 'server',
                apiVersion: 1,
                instanceId: instance,
                auth: 'token',
                capabilities: capability
                    ? [
                          'xtream-catalogue-v1',
                          ...(selectionResponse
                              ? ['category-selection-catalogue-v1']
                              : []),
                      ]
                    : [],
            });
        if (url.pathname.endsWith('/playlists/stored-source'))
            return Response.json(
                {
                    _id: 'stored-source',
                    title: source.name,
                    serverUrl: source.url,
                    username: source.username,
                    password: account,
                },
                { headers: { ETag: etag() } }
            );
        if (fail) return new Response(null, { status: 503 });
        if (selectionConflict)
            return Response.json(
                { code: 'category_selection_conflict' },
                { status: 412 }
            );
        assert.ok(url.pathname.endsWith('/playlists/stored-source/catalog'));
        assert.equal(new Headers(init?.headers).get('if-match'), etag());
        const page = Number(url.searchParams.get('page'));
        const kind = url.searchParams.get('kind');
        const ids = JSON.parse(url.searchParams.get('ids') || 'null') as
            string[] | null;
        if (ids)
            return Response.json({
                items: ids.map((id) => ({
                    [kind === 'series' ? 'series_id' : 'stream_id']: id,
                    name: 'Different provider title',
                    stream_icon:
                        id === '2'
                            ? 'https://art.test/cover?token=secret'
                            : 'https://art.test/' + id + '.jpg',
                })),
                lookup: true,
                total: ids.length,
                page: 0,
                limit: 40,
                revision,
                sourceEtag: etag(),
                categories: [],
            });
        return Response.json({
            items: Array.from({ length: 40 }, (_, i) => ({
                [kind === 'series' ? 'series_id' : 'stream_id']:
                    40 * page +
                    (kind === 'live' &&
                    url.searchParams.get('sort') !== 'provider'
                        ? 40 - i
                        : i + 1),
                name: 'Synthetic title ' + i,
                category_id: '7',
            })),
            total: 120,
            page,
            limit: 40,
            revision,
            sourceEtag: etag(),
            categories: [{ id: '7', name: 'Synthetic category' }],
            categorySelectionEtag: selectionResponse,
        });
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    return {
        requests,
        setCapability: (value: boolean) => {
            capability = value;
        },
        setAccount: (value: string) => {
            account = value;
            tag++;
        },
        setInstance: (value: string) => {
            instance = value;
        },
        setRevision: (value: number) => {
            revision = value;
        },
        setSelectionConflict: (value: boolean) => {
            selectionConflict = value;
        },
        setSelectionResponse: (value?: string) => {
            selectionResponse = value;
        },
        setFail: (value: boolean) => {
            fail = value;
        },
    };
};
