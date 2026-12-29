import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CategorySelectionLibrary } from '@iptvnator/tv/data-access';
import { fixture, source, library } from './server-catalog-fixture';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';

const scope = 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' as const;
const signal = new AbortController().signal;
const snapshot: CategorySelectionSnapshot = {
    version: 1,
    address: {
        instanceId: library.instanceId,
        sourceId: source.libraryId,
        sourceIncarnation: 'synthetic-incarnation',
        provider: 'xtream',
        section: 'movie',
        scope,
    },
    baseline: {
        revision: 1,
        defaultEnabled: true,
        choices: [{ categoryId: '1', enabled: false }],
    },
    overrides: { revision: 0, choices: [] },
    etag: '"synthetic-preference-1"',
};

test('linked TV category preferences verify source/account and exact response scope/ETag; writes only explicit conditional patch', async (t) => {
    const original = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = original;
    });
    let saved = snapshot,
        password = source.password,
        malformed = false;
    const patches: RequestInit[] = [];
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/instance'))
            return Response.json({
                service: 'iptvnator',
                storage: 'server',
                apiVersion: 1,
                instanceId: library.instanceId,
                auth: 'token',
                capabilities: ['category-selection-v1'],
            });
        assert.equal(
            new Headers(init?.headers).get('x-iptvnator-instance-id'),
            library.instanceId
        );
        if (url.pathname.endsWith('/playlists/stored-source'))
            return Response.json(
                {
                    _id: source.libraryId,
                    title: source.name,
                    serverUrl: source.url,
                    username: source.username,
                    password,
                },
                { headers: { ETag: '"source-revision"' } }
            );
        assert.ok(url.pathname.endsWith('/category-selection'));
        assert.equal(url.searchParams.get('scope'), scope);
        assert.equal(url.searchParams.get('section'), 'movie');
        if (init?.method === 'PATCH') {
            patches.push(init);
            assert.equal(new Headers(init.headers).get('If-Match'), saved.etag);
            assert.deepEqual(JSON.parse(String(init.body)), {
                sourceIncarnation: saved.address.sourceIncarnation,
                changes: [{ categoryId: '1', enabled: true }],
            });
            saved = {
                ...saved,
                etag: '"synthetic-preference-2"',
                overrides: {
                    revision: 1,
                    choices: [{ categoryId: '1', enabled: true }],
                },
            };
        }
        return Response.json(saved, {
            headers: { ETag: malformed ? '"wrong"' : saved.etag },
        });
    };
    const client = new CategorySelectionLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    assert.equal(await client.supportsSelection(signal), true);
    assert.equal(
        await client.verifySource(source, signal),
        '"source-revision"'
    );
    const read = await client.selection(source, 'movie', scope, signal);
    assert.equal(read.etag, snapshot.etag);
    assert.equal(patches.length, 0);
    const written = await client.saveSelection(
        source,
        read,
        [{ categoryId: '1', enabled: true }],
        signal
    );
    assert.equal(written.overrides?.revision, 1);
    assert.equal(patches.length, 1);
    password = 'different-account';
    await assert.rejects(
        client.saveSelection(
            source,
            written,
            [{ categoryId: '1', enabled: true }],
            signal
        ),
        /Source changed/
    );
    assert.equal(patches.length, 1);
    password = source.password;
    malformed = true;
    await assert.rejects(
        client.selection(source, 'movie', scope, signal),
        /ETag mismatch/
    );
});

test('saving categories rechecks the instance and capability before sending credentials', async (t) => {
    const server = fixture(t);
    const client = new CategorySelectionLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    const save = () =>
        client.saveSelection(
            source,
            snapshot,
            [{ categoryId: '1', enabled: true }],
            signal
        );
    server.setInstance('synthetic-replacement');
    await assert.rejects(save(), /library has changed/);
    server.setInstance(library.instanceId);
    await assert.rejects(save(), /Category selections are unavailable/);
    assert.deepEqual(
        server.requests.map(({ url, headers }) => [
            url.pathname,
            headers.has('authorization'),
        ]),
        [
            ['/api/v1/instance', false],
            ['/api/v1/instance', false],
        ]
    );
});
