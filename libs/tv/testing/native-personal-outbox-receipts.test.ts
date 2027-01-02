import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActivitySyncClient } from '@iptvnator/shared/sync/activity';
import {
    emptyActivityState,
    applyActivityOperation,
    type ActivityLocalRecord,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    activity,
    address,
    consent,
    ctx,
    memory,
    scope,
} from './native-personal-outbox-fixture';

const receipt = (id: number): ActivityState => {
    const begin = {
        kind: 'begin' as const,
        operationId: `op-${id}`,
        deviceId: 'device',
        expectedRevision: 0,
        sessionId: `session-${id}`,
        positionMetadata: { contentXtreamId: id },
    };
    return applyActivityOperation(emptyActivityState(), begin).state;
};
const row = (state: ActivityState): ActivityLocalRecord => ({
    state,
    pending: [],
});

test('many equal authoritative settled receipts compact in one write after a complete real client listing, preserving server owners and reset barriers', async () => {
    const fixture = memory(),
        store = activity(fixture.reopen());
    const entries = Array.from({ length: 90 }, (_, index) => {
        const id = index + 1;
        // Reset/watched tombstones remain authoritative, even when they are not resumable.
        const state =
            id % 2
                ? receipt(id)
                : applyActivityOperation(receipt(id), {
                      kind: 'mark-watched',
                      operationId: `watched-${id}`,
                      deviceId: 'device',
                      expectedRevision: 1,
                  }).state;
        return { address: address(id), state };
    });
    for (const entry of entries)
        await store.mutate(entry.address, () => row(entry.state));
    const beforeWrites = fixture.writes;
    const beforeSize = fixture.raw!.length;
    const client = new ActivitySyncClient(store, {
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
            if (request.operation === 'activity-list')
                return { status: 200, body: { entries } };
            throw new Error('no mutation is authorized by this listing');
        },
    });
    await client.refresh('source');
    assert.equal(client.completeRefreshes.has('source'), true);
    assert.equal(fixture.writes, beforeWrites + 1);
    assert.ok(fixture.raw!.length < beforeSize / 10);
    assert.deepEqual(
        (await store.entries('source')).map((x) => x.record.state),
        entries.map((x) => x.state)
    );
    assert.equal(
        (await activity(fixture.reopen()).entries('source')).length,
        0,
        'only authoritative remote states were compacted'
    );
});

test('only complete native listings replace a source mirror, including empty listings after a partial pull', async () => {
    const fixture = memory();
    const store = activity(fixture.reopen());
    const other = { ...address(4), sourceId: 'other' };
    await store.receive(other, () => row(receipt(4)));
    await store.mutate(address(3), () => row(receipt(3)));
    const original = fixture.raw;
    let mode: 'complete' | 'interrupted' | 'duplicate' | 'empty' = 'complete';
    const client = new ActivitySyncClient(store, {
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
            if (request.operation !== 'activity-list')
                throw new Error('unexpected operation');
            if (mode === 'empty') return { status: 200, body: { entries: [] } };
            if (request.cursor && mode === 'interrupted')
                throw new Error('second page unavailable');
            const id =
                mode === 'interrupted' ||
                (request.cursor && mode === 'complete')
                    ? 2
                    : 1;
            return {
                status: 200,
                body: {
                    entries: [{ address: address(id), state: receipt(id) }],
                    cursor: request.cursor ? undefined : 'next',
                },
            };
        },
    });
    const ids = async () =>
        (await store.entries('source')).map(
            (entry) => entry.address.content.id
        );
    await client.refresh('source');
    assert.equal(client.completeRefreshes.has('source'), true);
    assert.deepEqual(await ids(), ['1', '2', '3']);
    await client.refresh('source');
    assert.deepEqual(await ids(), ['1', '2', '3']);
    mode = 'empty';
    await client.refresh('source');
    assert.deepEqual(await ids(), ['3']);
    mode = 'interrupted';
    await client.refresh('source');
    assert.equal(client.completeRefreshes.has('source'), false);
    assert.deepEqual(await ids(), ['3']);
    mode = 'duplicate';
    await client.refresh('source');
    assert.equal(client.completeRefreshes.has('source'), false);
    assert.deepEqual(await ids(), ['3']);
    mode = 'empty';
    await client.refresh('source');
    assert.equal(client.completeRefreshes.has('source'), true);
    assert.deepEqual(await ids(), ['3']);
    assert.deepEqual(await store.read(other), row(receipt(4)));
    assert.equal(fixture.raw, original);
});

test('equal differing state, pending/conflict, local capture or active ownership stay durable; incomplete evidence cannot compact or be reused', async () => {
    const fixture = memory(),
        store = activity(fixture.reopen());
    const state = receipt(1);
    const pending = {
        address: address(2),
        consentGeneration: consent.generation,
        operation: {
            kind: 'begin' as const,
            operationId: 'pending',
            deviceId: 'device',
            expectedRevision: 0,
            sessionId: 'pending',
        },
    };
    const values: ActivityLocalRecord[] = [
        row(state),
        { ...row(state), pending: [pending] },
        { ...row(state), conflict: emptyActivityState() },
        {
            ...row(state),
            position: {
                contentXtreamId: 4,
                contentType: 'vod',
                positionSeconds: 2,
                activitySessionId: 'active-owner',
                nativeCheckpointAt: '2026-01-01T00:00:00.000Z',
            },
        },
        {
            ...row(state),
            position: {
                contentXtreamId: 5,
                contentType: 'vod',
                positionSeconds: 2,
                activityPlayedAt: '2026-01-01T00:00:00.000Z',
            },
        },
        row(state),
    ];
    for (const [i, value] of values.entries())
        await store.mutate(address(i + 1), () => value);
    const before = fixture.raw;
    await store.beginReceive('source');
    store.observeReceive(address(1), row(state)); // interrupted page: no finish
    await store.beginReceive('source'); // next listing must not use that old proof
    await store.finishReceive('source');
    assert.equal(fixture.raw, before);
    await store.beginReceive('source');
    for (let i = 1; i <= 6; i++)
        store.observeReceive(
            address(i),
            row(
                i === 6
                    ? {
                          ...state,
                          owner: {
                              deviceId: 'foreign',
                              sessionId: 'different',
                              sequence: 0,
                          },
                      }
                    : state
            )
        );
    fixture.fail(true);
    await assert.rejects(
        store.finishReceive('source'),
        (error: Error) => error.name === 'QuotaExceededError'
    );
    assert.equal(fixture.raw, before);
    fixture.fail(false);
    await store.beginReceive('source');
    for (let i = 1; i <= 6; i++)
        store.observeReceive(
            address(i),
            row(
                i === 6
                    ? {
                          ...state,
                          owner: {
                              deviceId: 'foreign',
                              sessionId: 'different',
                              sequence: 0,
                          },
                      }
                    : state
            )
        );
    await store.finishReceive('source');
    const durable = await activity(fixture.reopen()).entries('source');
    assert.deepEqual(
        durable.map((x) => x.address.content.id),
        ['2', '3', '4', '5', '6']
    );
    assert.equal(durable[0].record.pending.length, 1);
    assert.equal(durable[2].record.position?.activitySessionId, 'active-owner');
    assert.equal(
        durable[4].record.state.owner?.sessionId,
        state.owner?.sessionId
    );
});
