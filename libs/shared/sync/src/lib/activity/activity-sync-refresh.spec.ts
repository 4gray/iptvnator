import { ActivitySyncClient } from './activity-sync-client';
import { MemoryActivityStore } from './test-stubs/memory-activity-store';
import {
    activityAddressKey,
    applyActivityOperation,
    emptyActivityState,
    type ActivityAddress,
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
const movie = (id: number, session: string, seconds = 20) =>
    ({
        playlistId: 'source',
        contentXtreamId: id,
        contentType: 'vod',
        activitySessionId: session,
        positionSeconds: seconds,
        durationSeconds: 100,
    }) as PlaybackPositionData;

/** A synthetic server shared by two devices, with per-device store counters. */
function harness() {
    const states = new Map<string, ActivityState>();
    const addresses = new Map<string, ActivityAddress>();
    let secondPageFails = false;
    let served = context;
    const request = jest.fn(async (input: SourceServerRequest) => {
        if (input.operation === 'activity-context')
            return { status: 200, body: served };
        if (input.operation === 'activity-list') {
            if (secondPageFails && input.cursor) throw new Error('offline');
            return {
                status: 200,
                body: {
                    entries: [...states].map(([key, state]) => ({
                        address: addresses.get(key),
                        state,
                    })),
                    ...(secondPageFails ? { cursor: 'second-page' } : {}),
                },
            };
        }
        const address = input.activity!.address;
        const key = activityAddressKey(address);
        addresses.set(key, address);
        if (input.operation === 'activity-read')
            return {
                status: 200,
                body: states.get(key) ?? emptyActivityState(),
            };
        const result = applyActivityOperation(
            states.get(key) ?? emptyActivityState(),
            input.activity!.operation!
        );
        if (result.status === 'applied')
            states.set(key, structuredClone(result.state));
        return { status: 200, body: structuredClone(result) };
    });
    function device(deviceId: string) {
        const store = new MemoryActivityStore();
        const read = jest.spyOn(store, 'read');
        const mutate = jest.spyOn(store, 'mutate');
        const changed = jest.fn();
        const client = new ActivitySyncClient(store, {
            instanceId: 'nas',
            deviceId,
            contexts: [context],
            consent: () => 'consent',
            request,
            changed,
            status: () => undefined,
        });
        const reset = () =>
            [read, mutate, changed].forEach((mock) => mock.mockClear());
        return { client, read, mutate, changed, reset };
    }
    return {
        device,
        failSecondPage: (value: boolean) => (secondPageFails = value),
        replaceAccount: () => {
            served = { ...context, sourceIncarnation: 'replacement' };
            states.clear();
        },
    };
}

describe('activity refresh', () => {
    it('leaves the local store untouched and stays silent when the server has nothing new', async () => {
        const h = harness();
        const a = h.device('a');
        const b = h.device('b');
        for (const id of [1, 2, 3]) {
            const position = movie(id, `session-${id}`, 30 + id);
            await a.client.begin('source', position);
            await a.client.save('source', position);
        }
        await a.client.flush();

        await b.client.refresh('source');
        expect(b.mutate).toHaveBeenCalledTimes(3);
        expect(b.changed).toHaveBeenCalledTimes(1);
        expect(await b.client.positions('source')).toHaveLength(3);

        b.reset();
        await b.client.refresh('source');
        expect(b.read).not.toHaveBeenCalled();
        expect(b.mutate).not.toHaveBeenCalled();
        expect(b.changed).not.toHaveBeenCalled();

        // The device that produced the entries is equally idle.
        a.reset();
        await a.client.refresh('source');
        expect(a.mutate).not.toHaveBeenCalled();
        expect(a.changed).not.toHaveBeenCalled();
    });

    it('applies and announces only the entry the server moved ahead', async () => {
        const h = harness();
        const a = h.device('a');
        const b = h.device('b');
        for (const id of [1, 2]) {
            const position = movie(id, `session-${id}`);
            await a.client.begin('source', position);
            await a.client.save('source', position);
        }
        await a.client.flush();
        await b.client.refresh('source');

        await a.client.save('source', movie(2, 'session-2', 55));
        await a.client.flush();
        b.reset();
        await b.client.refresh('source');
        expect(b.mutate).toHaveBeenCalledTimes(1);
        expect(b.changed).toHaveBeenCalledTimes(1);
        const positions = await b.client.positions('source');
        expect(
            positions.map((entry) => entry.position.positionSeconds).sort()
        ).toEqual([20, 55]);
    });

    it('still delivers a queued local intent found during a refresh', async () => {
        const h = harness();
        const a = h.device('a');
        const position = movie(1, 'session-1', 40);
        await a.client.begin('source', position);
        await a.client.flush();
        // Queue without sending: the next refresh owns the delivery.
        jest.spyOn(a.client, 'flush').mockResolvedValueOnce(undefined);
        await a.client.save('source', position);
        expect(await a.client.store.pending()).not.toHaveLength(0);
        a.reset();
        await a.client.refresh('source');
        expect(await a.client.store.pending()).toHaveLength(0);
        expect(a.changed).toHaveBeenCalled();
    });

    it('announces entries committed before a later page fails', async () => {
        const h = harness();
        const a = h.device('a');
        const b = h.device('b');
        const position = movie(1, 'session-1');
        await a.client.begin('source', position);
        await a.client.save('source', position);
        await a.client.flush();

        h.failSecondPage(true);
        await b.client.refresh('source');
        expect(b.mutate).toHaveBeenCalledTimes(1);
        expect(b.changed).toHaveBeenCalledTimes(1);

        // The retry finds those entries current and has nothing to announce.
        h.failSecondPage(false);
        b.reset();
        await b.client.refresh('source');
        expect(b.changed).not.toHaveBeenCalled();
    });

    it('announces a replaced account even when its listing is empty', async () => {
        const h = harness();
        const a = h.device('a');
        const b = h.device('b');
        const position = movie(1, 'session-1');
        await a.client.begin('source', position);
        await a.client.save('source', position);
        await a.client.flush();
        await b.client.refresh('source');
        expect(await b.client.positions('source')).toHaveLength(1);

        h.replaceAccount();
        b.reset();
        await b.client.refresh('source');
        expect(await b.client.positions('source')).toHaveLength(0);
        expect(b.mutate).not.toHaveBeenCalled();
        expect(b.changed).toHaveBeenCalledTimes(1);

        b.reset();
        await b.client.refresh('source');
        expect(b.changed).not.toHaveBeenCalled();
    });
});
