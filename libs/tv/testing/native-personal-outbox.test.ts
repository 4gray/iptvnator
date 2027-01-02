import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NativeActivityOutbox } from '@iptvnator/tv/data-access/native-activity-outbox';
import { NativeHistoryOutbox } from '@iptvnator/tv/data-access/native-history-outbox';
import { ActivitySyncClient } from '@iptvnator/shared/sync/activity';
import { HistorySyncClient } from '@iptvnator/shared/sync/history';
import {
    activityAddressKey,
    emptyActivityState,
    applyActivityOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    emptyHistoryRecord,
    applyHistoryOperation,
    historyScopeKey,
    retainLocalHistory,
} from '@iptvnator/shared/interfaces/history-sync';
import type {
    ActivityReadConsent,
    HistoryReadConsent,
} from '@iptvnator/tv/util';

import {
    scope,
    consent,
    ctx,
    historyScope,
    address,
    memory,
    activity,
    history,
    historyList,
    touch,
} from './native-personal-outbox-fixture';
test('295 activity rows and 42 history rows project through real shared clients without 337 native writes', async () => {
    const fixture = memory(),
        db = fixture.reopen(),
        a = activity(db),
        h = history(db);
    const entries = Array.from({ length: 295 }, (_, i) => ({
        address: address(i + 1),
        state: {
            ...emptyActivityState(),
            positionMetadata: {
                title: 'SYNTHETIC_ACTIVITY_MIRROR_ONLY_' + i,
                contentXtreamId: i + 1,
            },
        },
    }));
    const client = new ActivitySyncClient(a, {
        instanceId: consent.instanceId,
        deviceId: 'device',
        scope,
        consent: () => consent.generation,
        profileActive: () => true,
        changed: () => undefined,
        status: () => undefined,
        request: async (request) => {
            if (request.operation === 'activity-context')
                return { status: 200, body: ctx };
            if (request.operation === 'activity-list') {
                const start = Number(request.cursor ?? 0);
                return {
                    status: 200,
                    body: {
                        entries: entries.slice(start, start + 100),
                        ...(start + 100 < entries.length
                            ? { cursor: String(start + 100) }
                            : {}),
                    },
                };
            }
            throw new Error('Unexpected operation');
        },
    });
    const hc = new HistorySyncClient(h, {
        instanceId: consent.instanceId,
        deviceId: 'device',
        scope,
        consent: () => consent.generation,
        active: () => true,
        changed: () => undefined,
        remember: () => undefined,
        request: async () => ({
            status: 200,
            body: { scope: historyScope, state: historyList },
        }),
    });
    await client.refresh('source');
    await hc.refresh('source');
    assert.equal((await a.entries('source')).length, 295);
    assert.equal((await h.read(historyScope))?.base.items.length, 42);
    assert.equal(
        fixture.writes,
        2,
        'one migration marker per kind, no bulk writes'
    );
    assert.ok(fixture.reads < 10, 'no per-row DB8 read');
    assert.doesNotMatch(fixture.raw!, /SYNTHETIC_(HISTORY|ACTIVITY)_MIRROR/);
    assert.equal(
        (await activity(fixture.reopen()).entries('source')).length,
        0,
        'remote projection is not falsely persisted'
    );
    assert.equal(await history(fixture.reopen()).read(historyScope), null);
});

test('acknowledged touches cannot exhaust the private outbox with duplicate archive entries', async () => {
    const fixture = memory();
    const store = history(fixture.reopen());
    const local = { ...touch, operationId: 'refused' };
    await store.mutate(historyScope, () => ({
        ...emptyHistoryRecord(),
        local: [local],
        archive: [touch],
        hideArchive: true,
    }));
    for (let n = 100; n < 300; n++) {
        const operation = {
            ...touch,
            operationId: 'synthetic-' + n,
            reference: { ...touch.reference!, id: String(n) },
            snapshot: { title: '測'.repeat(460) },
        };
        const queued = await store.mutate(historyScope, (row) => ({
            ...row!,
            archive: retainLocalHistory(row!.archive!, operation),
            pending: [{ operation, consent: consent.generation }],
        }));
        assert.deepEqual(queued.pending[0].operation, operation);
        await store.mutate(historyScope, (row) => ({
            ...row!,
            base: { ...row!.base, revision: n },
            pending: [],
        }));
    }
    const record = await history(fixture.reopen()).read(historyScope);
    assert.deepEqual(record?.pending, []);
    assert.deepEqual(record?.local, [local]);
    assert.equal(record?.hideArchive, true);
    assert.deepEqual(record?.archive?.[0], touch);
    assert.equal(record?.base.revision, 299);
    assert.ok(new Blob([fixture.raw!]).size < 32 * 1024);
});

test('activity begin/checkpoint intent and exact receipt survive restart, quota abort preserves prior pending', async () => {
    const fixture = memory(),
        a = activity(fixture.reopen()),
        id = address(42),
        base = emptyActivityState();
    await a.receive(id, () => ({ state: base, pending: [] }));
    const begin = {
        kind: 'begin' as const,
        operationId: 'begin',
        deviceId: 'device',
        expectedRevision: base.revision,
        sessionId: 'session',
        positionMetadata: { contentXtreamId: 42 },
    };
    const started = applyActivityOperation(base, begin).state;
    await a.mutate(id, () => ({
        state: started,
        pending: [
            {
                address: id,
                consentGeneration: consent.generation,
                operation: begin,
            },
        ],
    }));
    const reopened = activity(fixture.reopen());
    assert.equal((await reopened.pending()).length, 1);
    const oldRaw = fixture.raw;
    fixture.fail(true);
    await assert.rejects(
        reopened.mutate(id, (current) => ({ ...current!, pending: [] })),
        (error: Error) => error.name === 'QuotaExceededError'
    );
    assert.equal(fixture.raw, oldRaw);
    assert.equal((await reopened.pending()).length, 1);
    fixture.fail(false);
    await reopened.mutate(id, (current) => ({
        ...current!,
        pending: [],
        state: started,
    }));
    assert.equal((await activity(fixture.reopen()).pending()).length, 0);
    assert.deepEqual(
        (await activity(fixture.reopen()).read(id))?.state,
        started
    );
    await assert.rejects(
        activity(fixture.reopen(), { ...consent, generation: 'other' }).mutate(
            id,
            () => ({
                state: started,
                pending: [
                    {
                        address: id,
                        consentGeneration: consent.generation,
                        operation: begin,
                    },
                ],
            })
        ),
        /consent/
    );
    assert.equal(
        (
            await activity(fixture.reopen(), {
                ...consent,
                generation: 'other',
            }).pending()
        ).length,
        0
    );
});

test('history pending, archive and receipt revision survive restart without persisting full server list', async () => {
    const fixture = memory(),
        h = history(fixture.reopen());
    await h.receive(historyScope, () => ({
        ...emptyHistoryRecord(),
        base: historyList,
    }));
    await h.mutate(historyScope, (current) => ({
        ...current!,
        pending: [{ consent: consent.generation, operation: touch }],
        archive: [touch],
        local: [],
        hideArchive: true,
    }));
    assert.doesNotMatch(fixture.raw!, /SYNTHETIC_HISTORY_MIRROR/);
    const reopened = history(fixture.reopen());
    const queued = await reopened.read(historyScope);
    assert.equal(queued?.base.revision, 42);
    assert.equal(queued?.base.items.length, 0);
    assert.deepEqual(queued?.pending, [
        { consent: consent.generation, operation: touch },
    ]);
    assert.deepEqual(queued?.archive, [touch]);
    const ack = applyHistoryOperation(historyList, touch).state;
    fixture.fail(true);
    await assert.rejects(
        reopened.mutate(historyScope, (current) => ({
            ...current!,
            base: ack,
            pending: [],
        })),
        (error: Error) => error.name === 'QuotaExceededError'
    );
    assert.equal((await reopened.read(historyScope))?.pending.length, 1);
    fixture.fail(false);
    await reopened.mutate(historyScope, (current) => ({
        ...current!,
        base: ack,
        pending: [],
    }));
    const saved = await history(fixture.reopen()).read(historyScope);
    assert.equal(saved?.base.revision, ack.revision);
    assert.equal(saved?.base.items.length, 0);
    assert.equal(saved?.pending.length, 0);
    assert.deepEqual(saved?.archive, [touch]);
    assert.equal(saved?.hideArchive, true);
});

test('legacy pending activity and history archive are imported once, without rewriting old IDB or replaying across consent', async () => {
    const fixture = memory(),
        id = address(5),
        state = emptyActivityState();
    const begin = {
        kind: 'begin' as const,
        operationId: 'old-begin',
        deviceId: 'device',
        expectedRevision: 0,
        sessionId: 'old',
    };
    const row = {
        address: id,
        record: {
            state,
            pending: [
                {
                    address: id,
                    consentGeneration: consent.generation,
                    operation: begin,
                },
            ],
        },
    };
    const old = {
        ...emptyHistoryRecord(),
        base: historyList,
        pending: [{ consent: consent.generation, operation: touch }],
        archive: [touch],
    };
    let legacyReads = 0;
    const a = () =>
        new NativeActivityOutbox(
            fixture.reopen(),
            consent as ActivityReadConsent,
            async (_name, select) => {
                legacyReads++;
                return [select(activityAddressKey(id), row)!];
            }
        );
    const h = () =>
        new NativeHistoryOutbox(
            fixture.reopen(),
            consent as HistoryReadConsent,
            async (_name, select) => {
                legacyReads++;
                return [select(historyScopeKey(historyScope), old)!];
            }
        );
    assert.equal((await a().pending()).length, 1);
    assert.equal((await h().read(historyScope))?.pending.length, 1);
    assert.equal((await a().pending()).length, 1);
    assert.equal((await h().read(historyScope))?.archive?.length, 1);
    assert.equal(legacyReads, 2);
    assert.equal(old.base.items.length, 42);
    assert.equal(row.record.pending.length, 1);
});
