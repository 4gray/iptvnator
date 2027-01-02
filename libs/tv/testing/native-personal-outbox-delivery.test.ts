import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActivitySyncClient } from '@iptvnator/shared/sync/activity';
import { HistorySyncClient } from '@iptvnator/shared/sync/history';
import {
    emptyActivityState,
    applyActivityOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import { applyHistoryOperation } from '@iptvnator/shared/interfaces/history-sync';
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
test('real client playback and history touch deliver durable queued operations after a restart', async () => {
    const fixture = memory();
    let online = true,
        remote = emptyActivityState(),
        remoteHistory = historyList;
    const delivered: string[] = [];
    const ownerOptions = {
        instanceId: consent.instanceId,
        deviceId: 'device',
        scope,
        consent: () => consent.generation,
        profileActive: () => true,
        changed: () => undefined,
        status: () => undefined,
        contexts: [ctx],
    };
    const makeActivity = () =>
        new ActivitySyncClient(activity(fixture.reopen()), {
            ...ownerOptions,
            request: async (request) => {
                if (!online) throw new Error('offline');
                if (request.operation === 'activity-context')
                    return { status: 200, body: ctx };
                if (request.operation === 'activity-list')
                    return {
                        status: 200,
                        body: {
                            entries: [{ address: address(42), state: remote }],
                        },
                    };
                if (request.operation === 'activity-apply') {
                    const operation = request.activity!.operation;
                    assert.ok(operation);
                    delivered.push(operation.kind);
                    const response = applyActivityOperation(remote, operation);
                    remote = response.state;
                    return { status: 200, body: response };
                }
                throw new Error('unexpected activity route');
            },
        });
    const makeHistory = () =>
        new HistorySyncClient(history(fixture.reopen()), {
            ...ownerOptions,
            active: () => true,
            contexts: [historyScope],
            remember: () => undefined,
            request: async (request) => {
                if (!online) throw new Error('offline');
                if (request.operation === 'history-read')
                    return {
                        status: 200,
                        body: { scope: historyScope, state: remoteHistory },
                    };
                if (request.operation === 'history-apply') {
                    delivered.push(request.history!.operation.kind);
                    const response = applyHistoryOperation(
                        remoteHistory,
                        request.history!.operation
                    );
                    remoteHistory = response.state;
                    return { status: 200, body: response };
                }
                throw new Error('unexpected history route');
            },
        });
    const first = makeActivity(),
        hFirst = makeHistory();
    try {
        await first.refresh('source');
        await hFirst.refresh('source');
        online = false;
        const position = {
            contentXtreamId: 42,
            contentType: 'vod' as const,
            positionSeconds: 6,
            durationSeconds: 30,
            activitySessionId: 'session',
            activityIdentity: address(42).content,
            activityTitle: 'Synthetic test',
        };
        await first.begin('source', position);
        await first.save('source', position);
        await first.flush();
        await hFirst.command('source', {
            kind: 'touch',
            reference: touch.reference,
            snapshot: touch.snapshot,
            viewedAt: touch.viewedAt,
        });
        await hFirst.flush('source').catch(() => undefined);
        assert.deepEqual(delivered, []);
        assert.deepEqual(
            (await first.store.pending()).map((p) => p.operation.kind),
            ['begin', 'checkpoint']
        );
        assert.equal(
            (await hFirst.store.read(historyScope))?.pending.length,
            1
        );
        // Exact previous client releases any native activity lease before retiring.
        await first.stopDelivery();
        online = true;
        const next = makeActivity(),
            hNext = makeHistory();
        try {
            await next.refresh('source');
            await hNext.refresh('source');
            await hNext.flush('source');
            assert.deepEqual(delivered, ['begin', 'checkpoint', 'touch']);
            assert.equal(remote.resume?.positionSeconds, 6);
            assert.equal((await next.store.pending()).length, 0);
            assert.equal(
                (await hNext.store.read(historyScope))?.pending.length,
                0
            );
            assert.equal(
                (await hNext.store.read(historyScope))?.archive?.length,
                1
            );
            assert.doesNotMatch(fixture.raw!, /SYNTHETIC_HISTORY_MIRROR/);
        } finally {
            await next.stopDelivery();
        }
    } finally {
        await first.stopDelivery();
    }
});
