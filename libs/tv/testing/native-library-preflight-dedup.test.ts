import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createActivityReadConsent,
    createHistoryConsent,
    readServerActivity,
    ServerLibrary,
    libraryFetch,
    TvActivityTransport,
    TvHistoryTransport,
} from '@iptvnator/tv/data-access';
import { initialData } from '@iptvnator/tv/util';
import {
    backend,
    instanceId,
    mockNative,
} from './native-library-fetch-fixture';

test('only exact outstanding opted-in native preflights share a reply and cancellation', async () => {
    let revision = 0;
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 200,
        body: JSON.stringify({ revision: ++revision }),
        headers: { etag: '"synthetic-etag"' },
    }));
    const path = '/v1/playlists/synthetic';
    const get = (token: string, signal?: AbortSignal, coalesceRead = true) =>
        libraryFetch(backend, path, instanceId, {
            headers: { Authorization: 'Bearer ' + token },
            signal,
            coalesceRead,
        });
    try {
        const cancelled = new AbortController();
        const abandoned = get('owner', cancelled.signal);
        const same = get('owner');
        const peer = get('owner');
        const different = get('different-owner');
        cancelled.abort();
        await assert.rejects(abandoned, { name: 'AbortError' });
        const [first, second, third] = await Promise.all([
            same,
            peer,
            different,
        ]);
        assert.deepEqual(await first.json(), await second.json());
        assert.notEqual(await third.text(), '{"revision":1}');
        assert.equal(first.headers.get('etag'), '"synthetic-etag"');
        assert.equal(fixture.calls.length, 2);
        await get('owner');
        assert.equal(fixture.calls.length, 3);
        // Postcondition reads do not join preflight work.
        await Promise.all([get('owner'), get('owner', undefined, false)]);
        assert.equal(fixture.calls.length, 5);
    } finally {
        fixture.restore();
    }
});
test('preflight sharing never crosses source, device, deadline or conditional/personal requests', async () => {
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 200,
        body: '{}',
    }));
    const get = (
        path: string,
        headers: Record<string, string> = {},
        timeout = 15000
    ) =>
        libraryFetch(
            backend,
            path,
            instanceId,
            {
                coalesceRead: true,
                headers: {
                    Authorization: 'Bearer synthetic-owner',
                    ...headers,
                },
            },
            timeout
        );
    try {
        await Promise.all([
            get('/v1/playlists/source-a'),
            get('/v1/playlists/source-b'),
            get('/v1/playlists/source-a', {
                'x-iptvnator-device-key': 'a'.repeat(43),
            }),
            get('/v1/playlists/source-a', {}, 12000),
            get('/v1/playlists/source-a', { 'If-Match': '"synthetic"' }),
            get('/v1/playlists/source-a', { 'If-Match': '"synthetic"' }),
            get('/v1/profiles'),
            get('/v1/profiles'),
            get('/v1/activity/sources/source-a/items?scope=shared'),
            get('/v1/activity/sources/source-a/items?scope=shared'),
        ]);
        assert.equal(fixture.calls.length, 10);
    } finally {
        fixture.restore();
    }
});
for (const kind of [
    'activity-read',
    'activity-context',
    'history-read',
] as const) {
    test(`${kind}: a pending old account document cannot validate a replacement incarnation`, async () => {
        const data = initialData();
        const token = 'synthetic-owner';
        const source = {
            id: 'local',
            libraryId: 'source',
            provider: 'xtream' as const,
            name: 'Synthetic source',
            url: 'https://source.example.test/',
            username: 'account-a',
            password: 'synthetic-password',
        };
        data.library = {
            url: backend,
            instanceId,
            token,
            lastSync: 0,
            originals: {},
        };
        data.sources = [source];
        data.activityDeviceId = 'synthetic-device';
        data.historyDeviceId = 'synthetic-device';
        data.activityReadConsent = createActivityReadConsent(data, true);
        data.historyReadConsent = createHistoryConsent(data, true);
        const context = {
            sourceId: 'source',
            provider: 'xtream',
            sourceIncarnation: 'replacement-incarnation',
        };
        const document = (username: string) => ({
            _id: 'source',
            title: source.name,
            serverUrl: source.url,
            username,
            password: source.password,
        });
        const reply = (value: unknown) => ({
            returnValue: true,
            status: 200,
            body: JSON.stringify(value),
        });
        let release!: (v: Record<string, unknown>) => void;
        const oldDocument = new Promise<Record<string, unknown>>((resolve) => {
            release = resolve;
        });
        let contextSeen!: () => void;
        const seen = new Promise<void>((resolve) => {
            contextSeen = resolve;
        });
        let sourceReads = 0;
        const fixture = mockNative(({ payload }) => {
            const path = String(payload.path);
            if (path === '/v1/playlists/source')
                return ++sourceReads === 1
                    ? oldDocument
                    : reply(document('account-b'));
            if (path === '/v1/instance')
                return reply({
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    auth: 'token',
                    instanceId,
                    capabilities: ['activity-v1', 'history-v1'],
                });
            if (path === '/v1/history/sources/source')
                return reply({
                    scope: { ...context, instanceId, personalScope: 'shared' },
                    state: { revision: 0, cleared: 0, items: [] },
                });
            if (path.includes('/items')) return reply({ entries: [] });
            contextSeen();
            return reply(context);
        });
        const signal = new AbortController().signal;
        try {
            const pending = libraryFetch(
                backend,
                '/v1/playlists/source',
                instanceId,
                {
                    headers: { Authorization: `Bearer ${token}` },
                    coalesceRead: true,
                }
            );
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            const client = new ServerLibrary(backend, token, instanceId);
            const personal =
                kind === 'activity-read'
                    ? readServerActivity(
                          client,
                          source,
                          instanceId,
                          'shared',
                          signal
                      )
                    : kind === 'activity-context'
                      ? new TvActivityTransport(
                            data,
                            () => data,
                            () => true,
                            signal
                        ).request({
                            operation: 'activity-context',
                            id: 'source',
                        })
                      : new TvHistoryTransport(
                            data,
                            () => data,
                            () => true,
                            signal
                        ).request({
                            operation: 'history-read',
                            id: 'source',
                            scope: 'shared',
                        });
            const refusal = assert.rejects(personal, /source changed/i);
            await seen;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            release(reply(document('account-a')));
            await pending;
            await refusal;
            assert.equal(sourceReads, 2);
            assert.equal(
                fixture.calls.some(({ payload }) =>
                    String(payload.path).includes('/items')
                ),
                false
            );
        } finally {
            release(reply(document('account-a')));
            fixture.restore();
        }
    });
}
