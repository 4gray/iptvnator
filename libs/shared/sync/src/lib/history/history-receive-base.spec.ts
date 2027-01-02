import { receiveHistoryBase } from './history-receive-base';
import {
    emptyHistoryRecord,
    emptyHistoryState,
    type HistoryRecord,
    type HistoryScope,
    type HistoryStore,
} from '@iptvnator/shared/interfaces/history-sync';

const scope: HistoryScope = {
    instanceId: 'nas',
    sourceId: 'source',
    sourceIncarnation: 'first',
    provider: 'xtream',
};
const state = (revision: number) => ({
    ...emptyHistoryState(),
    revision,
});

function nativeStore(initial: HistoryRecord | null) {
    let current = initial;
    const mutate = jest.fn(async () => {
        throw new Error('Remote mirror must not write the durable store');
    });
    const receive = jest.fn(
        async (
            _scope: HistoryScope,
            update: (v: HistoryRecord | null) => HistoryRecord
        ) => {
            current = update(current);
            return current;
        }
    );
    const store: HistoryStore = {
        read: async () => current,
        mutate,
        receive,
    };
    return {
        store,
        receive,
        mutate,
        current: () => current,
        advance: (v: HistoryRecord) => (current = v),
    };
}

describe('native history base receive', () => {
    it('mirrors equal verified state without claiming a change or writing durably', async () => {
        const record = { ...emptyHistoryRecord(), base: state(3) };
        const native = nativeStore(record);
        expect(
            await receiveHistoryBase(
                native.store,
                scope,
                state(3),
                () => undefined
            )
        ).toBe(false);
        expect(native.receive).toHaveBeenCalledTimes(1);
        expect(native.mutate).not.toHaveBeenCalled();
        expect(native.current()).toBe(record);
    });

    it('rejects a stale server revision before opening the native receive', async () => {
        const record = { ...emptyHistoryRecord(), base: state(3) };
        const native = nativeStore(record);
        await expect(
            receiveHistoryBase(native.store, scope, state(2), () => undefined)
        ).rejects.toThrow('History server revision is stale');
        expect(native.receive).not.toHaveBeenCalled();
        expect(native.current()).toBe(record);
    });

    it('rejects an accepted newer local revision that races the receive callback', async () => {
        const native = nativeStore({ ...emptyHistoryRecord(), base: state(1) });
        const newer = { ...emptyHistoryRecord(), base: state(4) };
        native.receive.mockImplementationOnce(async (_scope, update) => {
            native.advance(newer);
            return update(newer);
        });
        await expect(
            receiveHistoryBase(native.store, scope, state(2), () => undefined)
        ).rejects.toThrow('History server revision is stale');
        expect(native.current()).toBe(newer);
        expect(native.mutate).not.toHaveBeenCalled();
    });

    it('rechecks the active owner before publishing a received base', async () => {
        const initial = { ...emptyHistoryRecord(), base: state(1) };
        const native = nativeStore(initial);
        const owner = jest
            .fn()
            .mockImplementationOnce(() => undefined)
            .mockImplementationOnce(() => {
                throw new Error('Owner retired');
            });
        await expect(
            receiveHistoryBase(native.store, scope, state(2), owner)
        ).rejects.toThrow('Owner retired');
        expect(native.current()).toBe(initial);
        expect(native.mutate).not.toHaveBeenCalled();
    });
});
