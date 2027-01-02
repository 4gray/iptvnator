import {
    emptyHistoryRecord,
    type HistoryScope,
    type HistoryState,
    type HistoryRecord,
    type HistoryStore,
} from '@iptvnator/shared/interfaces/history-sync';

/** An older or identical server state leaves the stored record as it is. */
function replacesHistoryBase(
    { base }: HistoryRecord,
    state: HistoryState
): boolean {
    return (
        state.revision >= base.revision &&
        JSON.stringify(state) !== JSON.stringify(base)
    );
}

/** Native clients mirror complete verified reads without writing bulk snapshots. */
export async function receiveHistoryBase(
    store: HistoryStore,
    scope: HistoryScope,
    state: HistoryState,
    assertOwner: () => void
) {
    const stored = await store.read(scope);
    assertOwner();
    if (store.receive && stored && state.revision < stored.base.revision)
        throw new Error('History server revision is stale.');
    let changed = false;
    if (store.receive || !stored || replacesHistoryBase(stored, state))
        await (store.receive ?? store.mutate).call(store, scope, (current) => {
            assertOwner();
            if (
                store.receive &&
                current &&
                state.revision < current.base.revision
            )
                throw new Error('History server revision is stale.');
            if (current && !replacesHistoryBase(current, state)) return current;
            changed = true;
            return { ...(current ?? emptyHistoryRecord()), base: state };
        });
    return changed;
}
