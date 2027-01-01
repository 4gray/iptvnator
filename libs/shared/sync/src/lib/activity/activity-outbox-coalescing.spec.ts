import { ActivitySyncClient } from './activity-sync-client';
import {
    ACTIVITY_OUTBOX_COALESCING_KILL_SWITCH_KEY,
    compactActivityOutbox,
    queueActivityIntent,
} from './activity-outbox-coalescing';
import { MemoryActivityStore } from './test-stubs/memory-activity-store';
import {
    activityAddressKey,
    applyActivityOperation,
    emptyActivityState,
    type ActivityAddress,
    type ActivityOperation,
    type ActivityPendingOperation,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import type {
    PlaybackPositionData,
    SourceServerRequest,
} from '@iptvnator/shared/interfaces';

const context = {
    sourceId: 'source',
    provider: 'xtream' as const,
    sourceIncarnation: 'original',
};
const movie = (seconds: number) =>
    ({
        playlistId: 'source',
        contentXtreamId: 42,
        contentType: 'vod',
        activitySessionId: 'session',
        positionSeconds: seconds,
        durationSeconds: 1000,
    }) as PlaybackPositionData;

function harness() {
    const states = new Map<string, ActivityState>();
    let offline = false;
    const applied: ActivityOperation[] = [];
    const request = jest.fn(async (input: SourceServerRequest) => {
        if (offline) throw new Error('offline');
        if (input.operation === 'activity-context')
            return { status: 200, body: context };
        const key = activityAddressKey(input.activity!.address);
        if (input.operation === 'activity-read')
            return {
                status: 200,
                body: states.get(key) ?? emptyActivityState(),
            };
        const operation = input.activity!.operation!;
        applied.push(operation);
        const result = applyActivityOperation(
            states.get(key) ?? emptyActivityState(),
            operation
        );
        if (result.status === 'applied')
            states.set(key, structuredClone(result.state));
        return { status: 200, body: structuredClone(result) };
    });
    const store = new MemoryActivityStore();
    const client = () =>
        new ActivitySyncClient(store, {
            instanceId: 'nas',
            deviceId: 'device',
            contexts: [context],
            consent: () => 'consent',
            request,
            changed: () => undefined,
            status: () => undefined,
        });
    const record = async () => (await store.entries('source'))[0];
    return {
        client,
        store,
        states,
        applied,
        record,
        offline: (value: boolean) => (offline = value),
    };
}

const address = { sourceId: 'source' } as ActivityAddress;
const intent = (
    operation: Partial<ActivityOperation> & { kind: ActivityOperation['kind'] },
    consentGeneration = 'consent'
) =>
    ({
        address,
        consentGeneration,
        operation: {
            operationId: `op-${Math.random()}`,
            deviceId: 'device',
            ...operation,
        },
    }) as ActivityPendingOperation;
const checkpoint = (
    sequence: number,
    positionSeconds: number,
    sessionId = 'session'
) =>
    intent({
        kind: 'checkpoint',
        generation: 1,
        sessionId,
        sequence,
        resume: { positionSeconds, durationSeconds: 1000 },
    });
const local = () => false;
const positions = (pending: ActivityPendingOperation[]) =>
    pending.map(({ operation }) =>
        operation.kind === 'checkpoint'
            ? operation.resume.positionSeconds
            : operation.kind
    );

/** Recreates the shape written before coalescing: one queued checkpoint per five seconds. */
async function queueLegacyCheckpoints(h: ReturnType<typeof harness>) {
    const entry = await h.record();
    await h.store.mutate(entry.address, (current) => {
        const template = current!.pending[0];
        if (template.operation.kind !== 'checkpoint')
            throw new Error('Expected a checkpoint');
        let state = current!.state;
        const pending = [...current!.pending];
        for (let index = 1; index <= 400; index++) {
            const operation: ActivityOperation = {
                ...template.operation,
                operationId: `legacy-${index}`,
                sequence: template.operation.sequence + index,
                resume: {
                    ...template.operation.resume,
                    positionSeconds: 5 + index,
                },
            };
            state = applyActivityOperation(state, operation).state;
            pending.push({
                ...template,
                operation,
                deliveryLease: { owner: 'previous-run', expiresAt: 0 },
            });
        }
        return { ...current!, state, pending };
    });
}

describe('activity outbox coalescing', () => {
    it('keeps one trailing checkpoint per playback and every other intent in order', () => {
        const queue = [
            intent({
                kind: 'begin',
                expectedRevision: 0,
                sessionId: 'session',
            }),
            checkpoint(1, 10),
            checkpoint(2, 20),
            intent({ kind: 'mark-watched', expectedRevision: 3 }),
            checkpoint(3, 30),
            checkpoint(4, 40),
            checkpoint(1, 5, 'other-session'),
            checkpoint(2, 6, 'other-session'),
        ];
        const compact = compactActivityOutbox(queue, local, 8);
        expect(positions(compact.pending)).toEqual([
            'begin',
            20,
            'mark-watched',
            40,
            6,
        ]);
        expect(compact.removed).toHaveLength(3);
        // One checkpoint was dropped before the mark and two after it.
        expect(compact.pending[2].operation).toMatchObject({
            expectedRevision: 2,
        });
        expect(compact.revision).toBe(5);
        // Revisions that do not chain cannot be shifted safely.
        expect(compactActivityOutbox(queue, local, 9).pending).toBe(queue);
    });

    it('never replaces the head, another consent, another window or a watched threshold', () => {
        expect(
            positions(
                queueActivityIntent(
                    [checkpoint(1, 10)],
                    checkpoint(2, 20),
                    local
                ).pending
            )
        ).toEqual([10, 20]);
        const head = intent({
            kind: 'begin',
            expectedRevision: 0,
            sessionId: 'session',
        });
        const retired = {
            ...checkpoint(1, 10),
            consentGeneration: 'old-consent',
        };
        expect(
            queueActivityIntent([head, retired], checkpoint(2, 20), local)
                .replaced
        ).toBeUndefined();
        expect(
            queueActivityIntent(
                [head, checkpoint(1, 10)],
                checkpoint(2, 20),
                () => true
            ).replaced
        ).toBeUndefined();
        // 950/1000 marks the item watched; a later rewind must not erase that.
        expect(
            positions(
                compactActivityOutbox(
                    [
                        head,
                        checkpoint(1, 500),
                        checkpoint(2, 950),
                        checkpoint(3, 400),
                        checkpoint(4, 410),
                    ],
                    local,
                    5
                ).pending
            )
        ).toEqual(['begin', 950, 410]);
    });

    it('bounds the queue of an offline playback and delivers its last position', async () => {
        const h = harness();
        const client = h.client();
        await client.begin('source', movie(0));
        await client.flush();
        h.offline(true);
        for (let seconds = 5; seconds <= 300; seconds += 5)
            await client.save('source', movie(seconds));
        await client.flush();
        const offline = await h.record();
        expect(offline.record.pending.length).toBeLessThanOrEqual(2);
        expect(offline.record.position?.positionSeconds).toBe(300);

        h.offline(false);
        h.applied.length = 0;
        await client.flush();
        const delivered = await h.record();
        expect(delivered.record.pending).toHaveLength(0);
        expect(delivered.record.conflict).toBeUndefined();
        expect(h.applied.length).toBeLessThanOrEqual(2);
        expect(
            h.states.get(activityAddressKey(delivered.address))?.resume
                ?.positionSeconds
        ).toBe(300);
    });

    it('keeps an offline automatic watched mark through a rewind', async () => {
        const h = harness();
        const client = h.client();
        await client.begin('source', movie(0));
        await client.flush();
        h.offline(true);
        for (const seconds of [100, 200, 950, 300, 310])
            await client.save('source', movie(seconds));
        await client.flush();
        expect(positions((await h.record()).record.pending)).toEqual([
            100, 950, 310,
        ]);
        h.offline(false);
        await client.flush();
        const state = h.states.get(
            activityAddressKey((await h.record()).address)
        );
        expect(state?.watched).toBe(true);
        expect(state?.resume?.positionSeconds).toBe(310);
    });

    it('compacts a queue recorded before coalescing once the app restarts', async () => {
        const h = harness();
        const first = h.client();
        await first.begin('source', movie(0));
        await first.flush();
        h.offline(true);
        await first.save('source', movie(5));
        await queueLegacyCheckpoints(h);
        expect((await h.record()).record.pending).toHaveLength(401);

        const restarted = h.client();
        await restarted.flush();
        expect((await h.record()).record.pending).toHaveLength(2);

        h.offline(false);
        h.applied.length = 0;
        await restarted.flush();
        const delivered = await h.record();
        expect(delivered.record.pending).toHaveLength(0);
        expect(delivered.record.conflict).toBeUndefined();
        expect(h.applied).toHaveLength(2);
        expect(
            h.states.get(activityAddressKey(delivered.address))?.resume
                ?.positionSeconds
        ).toBe(405);
    });

    it('retries the compaction after a storage failure', async () => {
        const h = harness();
        const first = h.client();
        await first.begin('source', movie(0));
        await first.flush();
        h.offline(true);
        await first.save('source', movie(5));
        await queueLegacyCheckpoints(h);
        const restarted = h.client();
        jest.spyOn(h.store, 'entries').mockRejectedValueOnce(
            new Error('storage busy')
        );

        await restarted.flush();
        expect((await h.record()).record.pending).toHaveLength(401);

        await restarted.flush();
        expect((await h.record()).record.pending).toHaveLength(2);
    });

    it.each(['reset', 'begin'] as const)(
        'delivers a %s queued after coalesced offline checkpoints without a conflict',
        async (command) => {
            const h = harness();
            const client = h.client();
            await client.begin('source', movie(0));
            await client.flush();
            h.offline(true);
            for (let seconds = 5; seconds <= 50; seconds += 5)
                await client.save('source', movie(seconds));
            if (command === 'reset') await client.reset('source', movie(50));
            else
                await client.begin('source', {
                    ...movie(0),
                    activitySessionId: 'second-session',
                });
            await client.flush();

            h.offline(false);
            await client.flush();
            const delivered = await h.record();
            expect(delivered.record.conflict).toBeUndefined();
            expect(delivered.record.pending).toHaveLength(0);
            const state = h.states.get(activityAddressKey(delivered.address));
            expect(state?.revision).toBe(delivered.record.state.revision);
            expect(state?.resume?.positionSeconds).toBe(
                command === 'reset' ? undefined : 50
            );
        }
    );

    it('shifts the revision of a command queued behind compacted checkpoints', async () => {
        const h = harness();
        const first = h.client();
        await first.begin('source', movie(0));
        await first.flush();
        h.offline(true);
        await first.save('source', movie(5));
        await queueLegacyCheckpoints(h);
        const entry = await h.record();
        await h.store.mutate(entry.address, (current) => {
            const operation: ActivityOperation = {
                kind: 'reset',
                operationId: 'legacy-reset',
                deviceId: 'device',
                expectedRevision: current!.state.revision,
            };
            return {
                ...current!,
                state: applyActivityOperation(current!.state, operation).state,
                pending: [
                    ...current!.pending,
                    { ...current!.pending[0], operation },
                ],
            };
        });

        h.offline(false);
        const restarted = h.client();
        await restarted.flush();
        const delivered = await h.record();
        expect(delivered.record.conflict).toBeUndefined();
        expect(delivered.record.pending).toHaveLength(0);
        expect(h.applied.filter((op) => op.kind === 'checkpoint').length).toBe(
            2
        );
        expect(
            h.states.get(activityAddressKey(delivered.address))?.resume
        ).toBeNull();
    });

    it('queues every checkpoint and skips compaction when switched off', async () => {
        localStorage.setItem(ACTIVITY_OUTBOX_COALESCING_KILL_SWITCH_KEY, 'off');
        try {
            const h = harness();
            const first = h.client();
            await first.begin('source', movie(0));
            await first.flush();
            h.offline(true);
            for (let seconds = 5; seconds <= 25; seconds += 5)
                await first.save('source', movie(seconds));
            expect((await h.record()).record.pending).toHaveLength(5);

            await h.client().flush();
            expect((await h.record()).record.pending).toHaveLength(5);
        } finally {
            localStorage.removeItem(ACTIVITY_OUTBOX_COALESCING_KILL_SWITCH_KEY);
        }
    });
});
