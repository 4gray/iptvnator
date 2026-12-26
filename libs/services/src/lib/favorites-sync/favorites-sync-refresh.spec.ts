import { webcrypto } from 'node:crypto';
import {
    assertFavoriteLocalRecord,
    favoriteAddressKey,
    type FavoriteAddress,
    type FavoriteEntry,
    type FavoriteLocalRecord,
    type FavoriteLocalStore,
    type FavoriteState,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { SourceServerRequest } from '@iptvnator/shared/interfaces';
import {
    FavoritesSyncClient,
    FavoriteSupersededError,
} from './favorites-sync-client';

const source = {
    sourceId: 'source',
    sourceIncarnation: 'first',
    provider: 'xtream' as const,
};
const movie = (id: string) => ({
    provider: 'xtream' as const,
    kind: 'movie' as const,
    id,
});
const addressOf = (id: string): FavoriteAddress => ({
    instanceId: 'nas',
    scope: 'shared',
    sourceId: source.sourceId,
    sourceIncarnation: source.sourceIncarnation,
    content: movie(id),
});

class CountingStore implements FavoriteLocalStore {
    readonly rows = new Map<string, FavoriteEntry>();
    readonly calls = { read: 0, entries: 0, mutate: 0 };
    /** Runs once, after the snapshot is taken and before the caller gets it. */
    duringEntries?: () => void | Promise<void>;
    async read(address: FavoriteAddress) {
        this.calls.read++;
        return this.record(address);
    }
    async entries(sourceId: string) {
        this.calls.entries++;
        const rows = structuredClone(
            [...this.rows.values()].filter(
                (row) => row.address.sourceId === sourceId
            )
        );
        const during = this.duringEntries;
        this.duringEntries = undefined;
        await during?.();
        return rows;
    }
    async pending() {
        return [...this.rows.values()].flatMap((row) =>
            structuredClone(row.record.pending)
        );
    }
    async mutate(
        address: FavoriteAddress,
        change: (current: FavoriteLocalRecord | null) => FavoriteLocalRecord
    ) {
        this.calls.mutate++;
        const record = change(this.record(address));
        assertFavoriteLocalRecord(address, record);
        this.rows.set(
            favoriteAddressKey(address),
            structuredClone({ address, record })
        );
        return record;
    }
    record(address: FavoriteAddress): FavoriteLocalRecord | null {
        return structuredClone(
            this.rows.get(favoriteAddressKey(address))?.record ?? null
        );
    }
    reset() {
        Object.assign(this.calls, { read: 0, entries: 0, mutate: 0 });
    }
}

type Listed = { id: string; state: FavoriteState };

/** A server whose listing the test sets directly; deliveries stay queued. */
function fixture(...pages: Listed[][]) {
    const store = new CountingStore();
    let consent: string | null = 'consent-1';
    const server = { pages };
    const changed = jest.fn();
    const client = new FavoritesSyncClient(store, {
        instanceId: 'nas',
        deviceId: 'device',
        consent: () => consent,
        remember: () => undefined,
        changed,
        request: async (request: SourceServerRequest) => {
            if (request.operation === 'favorites-context')
                return { status: 200, body: { ...source } };
            if (request.operation !== 'favorites-list') return { status: 503 };
            const index = Number(request.cursor ?? 0);
            return {
                status: 200,
                body: structuredClone({
                    entries: server.pages[index].map(({ id, state }) => ({
                        address: addressOf(id),
                        state,
                    })),
                    ...(index + 1 < server.pages.length
                        ? { cursor: String(index + 1) }
                        : {}),
                }),
            };
        },
    });
    return {
        store,
        client,
        server,
        changed,
        poll: () => client.refresh('source', false),
        consent: (value: string | null) => (consent = value),
    };
}
const member = (revision: number): FavoriteState => ({
    revision,
    member: true,
    snapshot: { title: 'Synthetic movie' },
});
const removed = (revision: number): FavoriteState => ({
    revision,
    member: false,
});

beforeAll(() =>
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: webcrypto,
    })
);

describe('favorites refresh against the local snapshot', () => {
    it('costs one local read and no writes per idle poll, across pages', async () => {
        const f = fixture(
            [
                { id: '1', state: member(1) },
                { id: '2', state: removed(3) },
            ],
            [{ id: '3', state: member(2) }]
        );
        await f.poll();
        expect(f.store.rows.size).toBe(3);
        f.store.reset();
        f.changed.mockClear();

        await f.poll();
        expect(f.store.calls).toEqual({ read: 0, entries: 1, mutate: 0 });
        expect(f.changed).not.toHaveBeenCalled();

        f.store.reset();
        f.server.pages[1][0].state = removed(3);
        await f.poll();
        expect(f.store.calls).toEqual({ read: 0, entries: 1, mutate: 1 });
        expect(f.store.record(addressOf('3'))?.state).toEqual(removed(3));
        expect(f.changed).toHaveBeenCalledTimes(1);
    });
    it('reads nothing locally for an empty listing', async () => {
        const f = fixture([]);
        await f.poll();
        expect(f.store.calls).toEqual({ read: 0, entries: 0, mutate: 0 });
    });
    it('replaces an edit made while opted out after sync is enabled again', async () => {
        const f = fixture([{ id: '1', state: member(1) }]);
        await f.poll();
        f.consent(null);
        await f.client.setLocal('source', movie('1'), false);
        expect(f.store.record(addressOf('1'))?.state).toEqual(removed(1));

        f.consent('consent-2');
        await f.poll();
        const saved = f.store.record(addressOf('1'));
        expect(saved?.state).toEqual(member(1));
        expect(saved?.local).toEqual(removed(1));
    });
    it('takes a different state published under the same revision', async () => {
        const f = fixture([{ id: '1', state: member(1) }]);
        await f.poll();
        f.server.pages = [[{ id: '1', state: removed(1) }]];
        await f.poll();
        expect(f.store.record(addressOf('1'))?.state).toEqual(removed(1));
    });
    it('compares a repeated address with what this refresh already wrote', async () => {
        const f = fixture([{ id: '1', state: member(1) }]);
        await f.poll();
        f.server.pages = [
            [{ id: '1', state: removed(1) }],
            [{ id: '1', state: member(1) }],
        ];
        await f.poll();
        expect(f.store.record(addressOf('1'))?.state).toEqual(member(1));
    });
    it('keeps the newer record when the listing is older', async () => {
        const f = fixture([{ id: '1', state: removed(2) }]);
        await f.poll();
        f.store.reset();
        f.server.pages = [[{ id: '1', state: member(1) }]];
        await f.poll();
        expect(f.store.calls.mutate).toBe(0);
        expect(f.store.record(addressOf('1'))?.state).toEqual(removed(2));
    });
    it.each([
        { listed: member(1), entry: 'skipped' },
        { listed: member(2), entry: 'written' },
    ])(
        'keeps an edit racing the snapshot when its entry is $entry',
        async ({ listed }) => {
            const f = fixture([{ id: '1', state: member(1) }]);
            await f.poll();
            f.server.pages = [[{ id: '1', state: listed }]];
            f.store.duringEntries = () =>
                f.client.set('source', movie('1'), false);
            await f.poll();
            const saved = f.store.record(addressOf('1'));
            expect(saved?.state.member).toBe(false);
            expect(saved?.pending).toHaveLength(1);
            expect(saved?.base).toEqual(listed);
        }
    );
    it.each(['consent', 'source'])(
        'rejects when the %s changed during the snapshot, even with nothing to write',
        async (owner) => {
            const f = fixture([{ id: '1', state: member(1) }]);
            await f.poll();
            f.store.reset();
            f.changed.mockClear();
            f.store.duringEntries = () => {
                if (owner === 'consent') f.consent('consent-2');
                else
                    f.client.contexts.set('source', {
                        ...source,
                        sourceIncarnation: 'second',
                    });
            };
            await expect(f.poll()).rejects.toBeInstanceOf(
                FavoriteSupersededError
            );
            expect(f.store.calls.mutate).toBe(0);
            expect(f.changed).not.toHaveBeenCalled();
        }
    );
    it.each(['consent', 'source'])(
        'rejects at a skipped entry when the %s changed after the previous write',
        async (owner) => {
            const f = fixture([
                { id: '1', state: member(1) },
                { id: '2', state: member(1) },
            ]);
            await f.poll();
            f.store.reset();
            f.server.pages[0][0].state = removed(2);
            const mutate = f.store.mutate.bind(f.store);
            f.store.mutate = async (address, change) => {
                const record = await mutate(address, change);
                if (owner === 'consent') f.consent('consent-2');
                else f.client.contexts.delete('source');
                return record;
            };
            await expect(f.poll()).rejects.toBeInstanceOf(
                FavoriteSupersededError
            );
            expect(f.store.calls.mutate).toBe(1);
        }
    );
    it('advances a parked conflict to a newer base and then stays idle', async () => {
        const f = fixture([{ id: '1', state: member(1) }]);
        await f.poll();
        await f.client.set('source', movie('1'), false);
        await f.store.mutate(addressOf('1'), (current) => ({
            ...current!,
            base: member(2),
            conflict: member(2),
        }));
        f.server.pages = [[{ id: '1', state: member(3) }]];
        await f.poll();
        const saved = f.store.record(addressOf('1'));
        expect(saved).toMatchObject({ base: member(3), conflict: member(3) });
        expect(saved?.state.member).toBe(false);
        expect(saved?.pending).toHaveLength(1);

        f.store.reset();
        await f.poll();
        expect(f.store.calls.mutate).toBe(0);
    });
});
