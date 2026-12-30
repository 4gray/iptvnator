import {
    CategorySelectionClient,
    CategorySelectionConflictError,
    CategorySelectionSupersededError,
    type CategorySelectionAddress,
    type CategorySelectionRequest,
    type CategorySelectionResponse,
    type CategorySelectionSnapshot,
} from '../../category-selection';

const household: CategorySelectionAddress = {
    instanceId: 'nas',
    sourceId: 'source',
    sourceIncarnation: 'old',
    provider: 'xtream',
    section: 'movie',
    scope: 'shared',
};
const profile: CategorySelectionAddress = {
    ...household,
    scope: 'profile:11111111-2222-3333-4444-555555555555',
};
const state = (
    address = profile,
    baselineRevision = 1,
    overrideRevision = 1,
    etag = '"revision"'
): CategorySelectionSnapshot => ({
    version: 1,
    address,
    baseline: { revision: baselineRevision, defaultEnabled: true, choices: [] },
    overrides:
        address.scope === 'shared'
            ? null
            : { revision: overrideRevision, choices: [] },
    etag,
});
const response = (snapshot = state()): CategorySelectionResponse => ({
    status: 200,
    etag: snapshot.etag,
    body: snapshot,
});
const edit = {
    sourceIncarnation: 'old',
    changes: [{ categoryId: '10', enabled: false }],
} as const;

function requireSnapshot(
    client: CategorySelectionClient
): CategorySelectionSnapshot {
    const value = client.snapshot;
    if (!value) throw new Error('Missing active category selection');
    return value;
}
function fixture() {
    const calls: {
        request: CategorySelectionRequest;
        resolve(value: CategorySelectionResponse): void;
        reject(error: unknown): void;
    }[] = [];
    const client = new CategorySelectionClient(
        (request) =>
            new Promise((resolve, reject) =>
                calls.push({ request, resolve, reject })
            )
    );
    client.activate(profile);
    return { client, calls };
}

describe('explicit category selection client', () => {
    it('requires activation and keeps the accepted household revision across server and transport failures', async () => {
        const { client, calls } = fixture();
        client.invalidate();
        await expect(client.read()).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        expect(calls).toHaveLength(0);

        client.activate(household);
        const first = client.read();
        calls[0].resolve(response(state(household)));
        const accepted = await first;
        const unavailable = client.read();
        calls[1].resolve({ status: 503 });
        await expect(unavailable).rejects.toThrow('unavailable');
        const offline = client.read();
        const failure = new Error('Offline');
        calls[2].reject(failure);
        await expect(offline).rejects.toBe(failure);
        expect(client.snapshot).toEqual(accepted);

        const saved = client.patch(accepted, edit);
        const next = state(household, 2, 0, '"next"');
        calls[3].resolve(response(next));
        await expect(saved).resolves.toEqual(next);
        expect(client.snapshot?.overrides).toBeNull();
    });

    it('reads without upload and writes exactly one explicit patch with the user-observed opaque ETag', async () => {
        const { client, calls } = fixture();
        const pending = client.read();
        expect(calls[0].request).toEqual({
            operation: 'read',
            address: profile,
        });
        calls[0].resolve(response());
        const accepted = await pending;
        expect(client.snapshot).toEqual(accepted);
        expect(calls).toHaveLength(1);
        const writing = client.patch(accepted, edit);
        expect(calls[1].request).toEqual({
            operation: 'patch',
            address: profile,
            ifMatch: accepted.etag,
            patch: edit,
        });
        const committed = {
            ...state(profile, 1, 2, '"new"'),
            overrides: { revision: 2, choices: [...edit.changes] },
        };
        calls[1].resolve(response(committed));
        expect(await writing).toEqual(committed);
        expect(client.snapshot).toEqual(committed);
        expect(calls).toHaveLength(2);
    });
    it('refuses stale displayed revision after a newer read without emitting a patch', async () => {
        const { client, calls } = fixture();
        const first = client.read();
        calls[0].resolve(response());
        const old = await first;
        const second = client.read();
        calls[1].resolve(response(state(profile, 2, 1, '"new"')));
        await second;
        await expect(client.patch(old, edit)).rejects.toBeInstanceOf(
            CategorySelectionConflictError
        );
        expect(calls).toHaveLength(2);
    });
    it.each([409, 412])(
        'does not silently retry a server refusal %i or rewrite the ETag',
        async (status) => {
            const { client, calls } = fixture();
            const read = client.read();
            calls[0].resolve(response());
            const old = await read;
            const pending = client.patch(old, edit);
            calls[1].resolve({ status, body: { etag: '"replacement"' } });
            await expect(pending).rejects.toMatchObject({ status });
            expect(client.snapshot).toBeUndefined();
            expect(calls).toHaveLength(2);
            await expect(client.patch(old, edit)).rejects.toBeInstanceOf(
                CategorySelectionSupersededError
            );
            expect(calls).toHaveLength(2);
        }
    );
    it('retires late A results after A to B to A profile transitions even for the identical address', async () => {
        const { client, calls } = fixture();
        const first = client.read();
        client.activate(household);
        client.activate(profile);
        const second = client.read();
        calls[1].resolve(response(state(profile, 3, 1, '"current"')));
        await second;
        calls[0].resolve(response());
        await expect(first).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        expect(client.snapshot?.etag).toBe('"current"');
    });
    it('retains no old cache or late write result for replacement source incarnation', async () => {
        const { client, calls } = fixture();
        const read = client.read();
        calls[0].resolve(response());
        const old = await read;
        const writing = client.patch(old, edit);
        const replacement = { ...profile, sourceIncarnation: 'new' };
        client.activate(replacement);
        expect(client.snapshot).toBeUndefined();
        const newRead = client.read();
        calls[2].resolve(response(state(replacement, 0, 0, '"replacement"')));
        await newRead;
        calls[1].resolve(response(state(profile, 1, 2, '"late"')));
        await expect(writing).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        await expect(
            client.patch(requireSnapshot(client), edit)
        ).rejects.toBeInstanceOf(CategorySelectionSupersededError);
        expect(client.snapshot?.address.sourceIncarnation).toBe('new');
        expect(calls).toHaveLength(3);
    });
    it('rejects mismatched response address, missing/mismatched ETag and lower revisions', async () => {
        const { client, calls } = fixture();
        const first = client.read();
        calls[0].resolve(response(state(profile, 3, 2)));
        await first;
        const bad = [
            response(state(household)),
            { status: 200, body: state(profile, 3, 2) },
            { ...response(state(profile, 3, 2)), etag: '"wrong"' },
            response(state(profile, 2, 2)),
            response(state(profile, 3, 1)),
        ];
        for (const value of bad) {
            const pending = client.read();
            calls[calls.length - 1].resolve(value);
            await expect(pending).rejects.toThrow();
        }
        expect(client.snapshot?.baseline.revision).toBe(3);
    });
    it('retire concurrent earlier reads regardless of returned revision and ignores obsolete network failures', async () => {
        const { client, calls } = fixture();
        const earlier = client.read();
        const latest = client.read();
        calls[1].resolve(response(state(profile, 2, 1)));
        await latest;
        calls[0].reject(new Error('old network error'));
        await expect(earlier).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        expect(client.snapshot?.baseline.revision).toBe(2);
    });
    it('aborted request cannot publish even if the transport ignored cancellation', async () => {
        const { client, calls } = fixture();
        const abort = new AbortController();
        const pending = client.read(abort.signal);
        abort.abort();
        calls[0].resolve(response());
        await expect(pending).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        await expect(client.read(abort.signal)).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        expect(calls).toHaveLength(1);
        expect(client.snapshot).toBeUndefined();
    });
    it('transport cannot substitute a different address through its request object', async () => {
        const { client, calls } = fixture();
        const pending = client.read();
        Object.assign(calls[0].request.address, household);
        calls[0].resolve(response(state(household)));
        await expect(pending).rejects.toThrow('address mismatch');
        expect(client.snapshot).toBeUndefined();
        const next = client.read();
        expect(calls[1].request.address).toEqual(profile);
        calls[1].resolve(response());
        await expect(next).resolves.toEqual(state());
    });
    it('does not expose internal snapshot mutations or accept fresh writes on invalidated views', async () => {
        const { client, calls } = fixture();
        const read = client.read();
        calls[0].resolve(response());
        await read;
        const external = client.snapshot;
        if (!external) throw new Error('Missing current snapshot');
        Object.assign(external.baseline, { revision: 99 });
        expect(client.snapshot?.baseline.revision).toBe(1);
        client.invalidate();
        await expect(client.patch(external, edit)).rejects.toBeInstanceOf(
            CategorySelectionSupersededError
        );
        expect(calls).toHaveLength(1);
    });
});
