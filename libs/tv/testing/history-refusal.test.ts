import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import {
    ServerLibrary,
    UserDataRepository,
    UserDataStorage,
    TvHistoryWriter,
    tvHistoryStore,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    type Source,
    type HistoryReadConsent,
} from '@iptvnator/tv/util';
import { type PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import {
    emptyHistoryRecord,
    emptyHistoryState,
    type HistoryScope,
    type HistoryOperation,
    type HistoryRecord,
} from '@iptvnator/shared/interfaces/history-sync';
import { a, aId, b, signal } from './profile-runtime-fixture';
import { fakeIndexedDb } from './fake-idb';
import { history, memory } from './native-personal-outbox-fixture';

type LinkedSource = Source & { libraryId: string };
const sources: LinkedSource[] = ['first', 'second'].map((id) => ({
    id: `local-${id}`,
    libraryId: `server-${id}`,
    name: `Synthetic ${id}`,
    provider: 'xtream',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
}));
const binding = (source: LinkedSource) => ({
    localId: source.id,
    sourceId: source.libraryId,
    sourceIncarnation: `inc-${source.id}`,
});
const historyScope = (
    source: LinkedSource,
    personalScope: PersonalScope
): HistoryScope => ({
    ...binding(source),
    instanceId: 'synthetic-instance',
    provider: 'xtream',
    ...(personalScope === 'shared' ? {} : { personalScope }),
});
const operation: HistoryOperation = {
    kind: 'touch',
    operationId: 'synthetic-operation',
    deviceId: 'synthetic-device',
    baseRevision: 0,
    reference: { provider: 'xtream', kind: 'movie', id: '101' },
    viewedAt: 10,
};
const rawDetail = 'synthetic-private-response-detail';
type Failure =
    | 'read-missing'
    | 'apply-missing'
    | 'disabled'
    | 'outage'
    | 'unknown'
    | 'malformed'
    | 'healthy';

function replyHistory(
    mode: Failure,
    source: LinkedSource,
    reply: (body: unknown, status?: number) => void,
    response: ServerResponse
) {
    if (mode === 'read-missing')
        return reply(
            {
                code: 'profile_missing',
                message: rawDetail,
                credentials: rawDetail,
            },
            409
        );
    if (mode === 'disabled')
        return reply({ code: 'profiles_disabled', message: rawDetail }, 409);
    if (mode === 'outage')
        return reply({ code: 'profile_missing', message: rawDetail }, 503);
    if (mode === 'unknown')
        return reply({ code: 'unknown_refusal', message: rawDetail }, 409);
    if (mode === 'malformed') {
        response.writeHead(409, { 'Content-Type': 'text/plain' });
        return response.end(rawDetail);
    }
    return reply({
        scope: historyScope(source, a.scope),
        state: emptyHistoryState(),
    });
}

async function refusalServer(t: TestContext, failure: Failure) {
    let mode = failure;
    const errors: string[] = [];
    let readRequests = 0,
        applyRequests = 0;
    const server = createServer(async (request, response) => {
        const reply = (body: unknown, status = 200) => {
            response.writeHead(status, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(body));
        };
        try {
            if (!request.url) throw new Error('Missing synthetic request URL');
            const path = new URL(request.url, 'http://localhost');
            if (path.pathname.endsWith('/instance')) {
                assert.equal(request.headers.authorization, undefined);
                return reply({
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    instanceId: 'synthetic-instance',
                    auth: 'token',
                    capabilities: ['profiles-v1', 'history-v1'],
                });
            }
            assert.equal(
                request.headers.authorization,
                'Bearer synthetic-token'
            );
            assert.equal(
                request.headers['x-iptvnator-instance-id'],
                'synthetic-instance'
            );
            if (path.pathname.endsWith('/profiles'))
                return reply({
                    enabled: true,
                    revision: 1,
                    profiles: [
                        {
                            ...a,
                            id: 'default',
                            scope: 'shared',
                            name: 'Household',
                            hasPin: false,
                            sortOrder: 0,
                        },
                        { ...a, hasPin: false },
                        b,
                    ],
                });
            if (path.pathname.endsWith('/history/operations')) {
                applyRequests++;
                const chunks: Buffer[] = [];
                for await (const chunk of request) chunks.push(chunk);
                const payload = JSON.parse(Buffer.concat(chunks).toString());
                assert.equal(payload.scope.personalScope, a.scope);
                assert.equal(payload.scope.instanceId, 'synthetic-instance');
                assert.equal(payload.operation.deviceId, operation.deviceId);
                if (mode === 'apply-missing') {
                    // Keep subsequent synthetic reads healthy so the read
                    // refusal cannot mask failure to handle the apply refusal.
                    return reply(
                        {
                            code: 'profile_missing',
                            message: rawDetail,
                            credentials: rawDetail,
                        },
                        409
                    );
                }
                return reply({ applied: true, state: emptyHistoryState() });
            }
            if (
                path.pathname.endsWith(
                    '/favorites/sources/synthetic-refusal'
                ) ||
                (path.pathname.includes('/history/sources/') &&
                    !path.searchParams.has('scope'))
            ) {
                return reply(
                    { code: 'profile_missing', message: rawDetail },
                    409
                );
            }
            const source = sources.find((s) =>
                path.pathname.endsWith('/' + s.libraryId)
            );
            assert.ok(source);
            if (path.pathname.includes('/playlists/'))
                return reply({
                    _id: source.libraryId,
                    title: source.name,
                    serverUrl: source.url,
                    username: source.username,
                    password: source.password,
                });
            if (path.pathname.includes('/favorites/sources/'))
                return reply({
                    sourceId: source.libraryId,
                    sourceIncarnation: binding(source).sourceIncarnation,
                    provider: 'xtream',
                });
            assert.ok(path.pathname.includes('/history/sources/'));
            assert.equal(path.searchParams.get('scope'), a.scope);
            readRequests++;
            return replyHistory(mode, source, reply, response);
        } catch {
            errors.push('Synthetic server received unexpected request');
            reply({}, 500);
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    t.after(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        assert.deepEqual(errors, []);
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const library = {
        url: `http://127.0.0.1:${addr.port}/api`,
        token: 'synthetic-token',
        instanceId: 'synthetic-instance',
        lastSync: 0,
        originals: {},
    };
    return {
        library,
        setMode: (value: Failure) => {
            mode = value;
        },
        requests: () => ({ readRequests, applyRequests }),
    };
}

async function fixture(t: TestContext, failure: Failure, native = false) {
    fakeIndexedDb(t);
    const { library, setMode, requests } = await refusalServer(t, failure);
    const consent = (scope: PersonalScope): HistoryReadConsent => ({
        url: library.url,
        instanceId: library.instanceId,
        scope,
        mode: 'write',
        generation: 'synthetic-consent',
        contexts: sources.map(binding),
    });
    const storage = new UserDataStorage();
    await storage.write({
        ...initialData(),
        library,
        sources,
        historyDeviceId: operation.deviceId,
    });
    const repo = new UserDataRepository(storage, () => undefined);
    await repo.load();
    await repo.activateProfile(aId, '', signal(), () => undefined);
    await repo.update((data) => ({
        ...data,
        historyReadConsent: consent(a.scope),
    }));
    assert.equal(repo.activeProfile?.id, aId);
    const record: HistoryRecord = {
        ...emptyHistoryRecord(),
        pending: [{ consent: 'synthetic-consent', operation }],
        local: [{ ...operation, operationId: 'synthetic-local' }],
    };
    // The actual TV stores partition their IndexedDB namespaces by scope and
    // consent. Put the same source/operation keys in all three profiles.
    const profiles = [a.scope, b.scope, 'shared'] as const;
    const stores = profiles.map((scope) => tvHistoryStore(consent(scope)));
    for (const [index, scope] of profiles.entries())
        for (const source of sources)
            await stores[index].mutate(
                historyScope(source, scope),
                () => record
            );
    const owner = repo.owner;
    const statuses: string[] = [];
    const writer = new TvHistoryWriter(
        {
            started: repo.data,
            current: () => repo.data,
            owns: () => repo.owns(owner),
            signal: signal(),
            changed: () => undefined,
            status: (value) => statuses.push(value),
            remember: async () => undefined,
        },
        native ? history(memory().reopen(), consent(a.scope)) : stores[0]
    );
    t.after(() => writer.dispose());
    return {
        writer,
        stores,
        profiles,
        record,
        statuses,
        library,
        repo,
        setMode,
        requests,
    };
}

test('native history retries a local-only first checkpoint once its snapshot is verified', async (t) => {
    const { writer, requests, statuses } = await fixture(t, 'healthy', true);
    const item = {
        id: 'synthetic',
        kind: 'movie' as const,
        title: 'Synthetic item',
        sourceId: sources[0].id,
        providerId: '202',
        raw: {},
    };
    const playback = writer.playback(item, {
        owns: () => true,
        save: async (_, afterLocal) => {
            await afterLocal?.();
        },
    });
    const save = (seconds: number) =>
        playback.save({
            item,
            seconds,
            duration: 120,
            updated: seconds * 1000,
        });
    await save(1);
    assert.equal(statuses.at(-1), 'local-only');
    assert.equal(requests().applyRequests, 0);
    await writer.refresh();
    await save(2);
    await writer.refresh();
    await save(3);
    await writer.refresh();
    assert.equal(requests().applyRequests, 1);
});

for (const mode of ['read-missing', 'apply-missing'] as const) {
    test(`TV history ${mode} drops only deleted profile queues through actual HTTP transport`, async (t) => {
        const { writer, stores, profiles, record, requests } = await fixture(
            t,
            mode
        );
        await writer.refresh();
        assert.ok(requests().readRequests > 0);
        assert.equal(
            requests().applyRequests,
            mode === 'apply-missing' ? 1 : 0
        );
        for (const [index, scope] of profiles.entries())
            for (const source of sources) {
                const expected =
                    scope === a.scope ? { ...record, pending: [] } : record;
                assert.deepEqual(
                    await stores[index].read(historyScope(source, scope)),
                    expected
                );
            }
        await writer.refresh();
        assert.equal(
            requests().applyRequests,
            mode === 'apply-missing' ? 1 : 0,
            'deleted intents are never replayed'
        );
    });
}

for (const mode of ['disabled', 'outage', 'unknown', 'malformed'] as const) {
    test(`TV history ${mode} retains its pending writes for a later valid retry`, async (t) => {
        const { writer, stores, profiles, record, requests, setMode, library } =
            await fixture(t, mode);
        const client = new ServerLibrary(
            library.url,
            library.token,
            library.instanceId
        );
        await assert.rejects(
            client.historyState(sources[0].libraryId, a.scope, signal()),
            (error: Error & { code?: string }) => {
                assert.equal(
                    error.code,
                    mode === 'disabled' ? 'profiles_disabled' : undefined
                );
                assert.ok(!error.message.includes(rawDetail));
                assert.ok(!JSON.stringify(error).includes(rawDetail));
                return true;
            }
        );
        await writer.refresh();
        assert.equal(requests().applyRequests, 0);
        for (const [index, scope] of profiles.entries())
            for (const source of sources)
                assert.deepEqual(
                    await stores[index].read(historyScope(source, scope)),
                    record
                );
        setMode('healthy');
        await writer.refresh();
        assert.equal(requests().applyRequests, sources.length);
        for (const [index, scope] of profiles.entries())
            for (const source of sources)
                assert.deepEqual(
                    await stores[index].read(historyScope(source, scope)),
                    scope === a.scope ? { ...record, pending: [] } : record
                );
    });
}

test('only named history endpoints expose a sanitized scope-refusal code', async (t) => {
    const { library } = await fixture(t, 'read-missing');
    const client = new ServerLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    await assert.rejects(
        client.historyState(sources[0].libraryId, a.scope, signal()),
        (error: Error & { code?: string }) => {
            assert.equal(error.code, 'profile_missing');
            assert.ok(!error.message.includes(rawDetail));
            assert.ok(!JSON.stringify(error).includes(rawDetail));
            return true;
        }
    );
    for (const call of [
        () => client.historyState(sources[0].libraryId, 'shared', signal()),
        () => client.historyContext('synthetic-refusal', signal()),
    ]) {
        await assert.rejects(call(), (error: Error & { code?: string }) => {
            assert.equal(error.code, undefined);
            assert.ok(!error.message.includes(rawDetail));
            return true;
        });
    }
});
