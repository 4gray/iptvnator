import { ActivitySyncClient } from './activity-sync-client';
import { MemoryActivityStore } from './test-stubs/memory-activity-store';
import {
    applyActivityOperation,
    emptyActivityState,
    type ActivityAddress,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type {
    PlaybackPositionData,
    SourceServerRequest,
} from '@iptvnator/shared/interfaces';

const KIDS: PersonalScope = 'profile:11111111-1111-4111-8111-111111111111';
const context = {
    sourceId: 'source',
    provider: 'xtream' as const,
    sourceIncarnation: 'original',
};
const content = { provider: 'xtream' as const, kind: 'vod' as const, id: '42' };
const address = (scope: PersonalScope): ActivityAddress => ({
    instanceId: 'nas',
    scope,
    sourceId: 'source',
    sourceIncarnation: 'original',
    content,
});
const record = (seconds: number) => ({
    state: emptyActivityState(),
    position: {
        playlistId: 'source',
        contentXtreamId: 42,
        contentType: 'vod',
        positionSeconds: seconds,
        durationSeconds: 100,
    } as PlaybackPositionData,
    pending: [],
});

function build(scope?: PersonalScope, listed: ActivityAddress[] = []) {
    const store = new MemoryActivityStore();
    const request = jest.fn(async (input: SourceServerRequest) =>
        input.operation === 'activity-list'
            ? {
                  status: 200,
                  body: {
                      entries: listed.map((a) => ({
                          address: a,
                          state: { ...emptyActivityState(), revision: 1 },
                      })),
                  },
              }
            : { status: 200, body: context }
    );
    const status = jest.fn();
    const client = new ActivitySyncClient(store, {
        instanceId: 'nas',
        deviceId: 'device',
        contexts: [context],
        consent: () => 'consent',
        request,
        changed: () => undefined,
        status,
        ...(scope ? { scope } : {}),
    });
    return { client, store, request, status };
}

describe('activity scope', () => {
    it('addresses writes to the Default profile unless a scope is given', async () => {
        const position = { contentXtreamId: 42, contentType: 'vod' as const };
        expect((await build().client.address('source', position)).scope).toBe(
            'shared'
        );
        expect(
            (await build(KIDS).client.address('source', position)).scope
        ).toBe(KIDS);
    });

    it('asks for the scope on a profile list and adds nothing for the Default profile', async () => {
        const kids = build(KIDS);
        await kids.client.refresh('source');
        expect(
            kids.request.mock.calls.find(
                ([r]) => r.operation === 'activity-list'
            )![0].scope
        ).toBe(KIDS);
        const home = build();
        await home.client.refresh('source');
        const list = home.request.mock.calls.find(
            ([r]) => r.operation === 'activity-list'
        )![0];
        expect('scope' in list).toBe(false);
    });

    it('rejects conflict choices from another profile before touching its data', async () => {
        const { client, request, store } = build(KIDS);
        const previous = address('shared');
        await store.mutate(previous, () => record(10));
        const before = await store.entries('source');
        await expect(client.resolve(previous, false)).rejects.toThrow(
            'Activity conflict belongs to a different profile'
        );
        expect(request).not.toHaveBeenCalled();
        expect(await store.entries('source')).toEqual(before);
    });

    it('refuses a list entry from another scope', async () => {
        const { client, store, status } = build(KIDS, [address('shared')]);
        await client.refresh('source');
        expect(status).toHaveBeenCalledWith('offline');
        expect(await store.entries('source')).toEqual([]);
    });

    it('returns only its own scope from positions', async () => {
        const { client, store } = build(KIDS);
        await store.mutate(address('shared'), () => record(10));
        await store.mutate(address(KIDS), () => record(55));
        const rows = await client.positions('source');
        expect(rows.map((r) => r.position.positionSeconds)).toEqual([55]);
        const home = build();
        await home.store.mutate(address('shared'), () => record(10));
        await home.store.mutate(address(KIDS), () => record(55));
        expect(
            (await home.client.positions('source')).map(
                (r) => r.position.positionSeconds
            )
        ).toEqual([10]);
    });
});

describe('activity delivery across scopes', () => {
    const reset = (id: string) => ({
        kind: 'reset' as const,
        operationId: id,
        deviceId: 'device',
        expectedRevision: 0,
    });
    async function queue(refusal: 'profile_missing' | 'profiles_disabled') {
        const store = new MemoryActivityStore();
        const status = jest.fn();
        const request = jest.fn(async (input: SourceServerRequest) => {
            if (input.operation !== 'activity-apply')
                return { status: 200, body: context };
            const { address, operation } = input.activity!;
            return address.scope === KIDS
                ? { status: 409, body: { code: refusal } }
                : {
                      status: 200,
                      body: applyActivityOperation(
                          emptyActivityState(),
                          operation!
                      ),
                  };
        });
        const client = new ActivitySyncClient(store, {
            instanceId: 'nas',
            deviceId: 'device',
            contexts: [context],
            consent: () => 'consent',
            request,
            changed: () => undefined,
            status,
        });
        for (const scope of [KIDS, 'shared'] as const)
            await store.mutate(address(scope), () => ({
                ...record(1),
                pending: [
                    {
                        address: address(scope),
                        operation: reset(`op-${scope}`),
                        consentGeneration: 'consent',
                    },
                ],
            }));
        await client.flush();
        return { store, status };
    }

    it('drops a deleted profile queue and still delivers the others', async () => {
        const { store, status } = await queue('profile_missing');
        expect(await store.pending()).toEqual([]);
        expect(status).not.toHaveBeenCalledWith('offline');
        expect(status).toHaveBeenLastCalledWith('ready');
    });

    it('keeps a switched-off scope queue, unleased, and still delivers the others', async () => {
        const { store, status } = await queue('profiles_disabled');
        const left = await store.pending();
        expect(left.map((p) => p.address.scope)).toEqual([KIDS]);
        expect(left[0].deliveryLease).toBeUndefined();
        expect(status).not.toHaveBeenCalledWith('offline');
        expect(status).toHaveBeenLastCalledWith('ready');
    });

    it('asks the server once per refused scope in a pass, not once per queued title', async () => {
        const store = new MemoryActivityStore();
        const request = jest.fn(async (input: SourceServerRequest) => {
            if (input.operation !== 'activity-apply')
                return { status: 200, body: context };
            const { address, operation } = input.activity!;
            return address.scope === KIDS
                ? { status: 409, body: { code: 'profiles_disabled' } }
                : {
                      status: 200,
                      body: applyActivityOperation(
                          emptyActivityState(),
                          operation!
                      ),
                  };
        });
        const client = new ActivitySyncClient(store, {
            instanceId: 'nas',
            deviceId: 'device',
            contexts: [context],
            consent: () => 'consent',
            request,
            changed: () => undefined,
            status: jest.fn(),
        });
        const kidsTitles = ['42', '43', '44'].map((id) => ({
            ...address(KIDS),
            content: { ...content, id },
        }));
        for (const target of [...kidsTitles, address('shared')])
            await store.mutate(target, () => ({
                ...record(1),
                pending: [
                    {
                        address: target,
                        operation: reset(
                            `op-${target.scope}-${target.content.id}`
                        ),
                        consentGeneration: 'consent',
                    },
                ],
            }));
        await client.flush();
        const kidsCalls = request.mock.calls.filter(
            ([input]) =>
                input.operation === 'activity-apply' &&
                input.activity!.address.scope === KIDS
        );
        expect(kidsCalls).toHaveLength(1);
        // Every KIDS title stays queued for when the scope is allowed again.
        expect(
            (await store.pending()).filter((p) => p.address.scope === KIDS)
        ).toHaveLength(3);
    });
});

it.each([
    ['profile_missing', false],
    ['profile_missing', true],
    ['profiles_disabled', false],
] as const)(
    'handles %s across all activity outboxes (retired: %s)',
    async (refusal, retire) => {
        const { client, store } = build(KIDS);
        const rows: ActivityAddress[] = [
            address(KIDS),
            { ...address(KIDS), content: { ...content, id: '43' } },
            { ...address(KIDS), content: { ...content, id: '44' } },
            { ...address(KIDS), sourceIncarnation: 'retired' },
            { ...address(KIDS), sourceId: 'other-source' },
            { ...address(KIDS), instanceId: 'other-nas' },
            address('shared'),
            address('profile:22222222-2222-4222-8222-222222222222'),
        ];
        for (const [i, target] of rows.entries())
            await store.mutate(target, () => ({
                ...record(10),
                ...(i === 2 ? { conflict: emptyActivityState() } : {}),
                pending: [
                    {
                        address: target,
                        consentGeneration:
                            i === 1 || i >= 6 ? 'old-consent' : 'consent',
                        operation: {
                            kind: 'reset',
                            operationId: `synthetic-${i}`,
                            deviceId: 'device',
                            expectedRevision: 0,
                        },
                    },
                ],
            }));
        let active = true;
        const request = jest.fn(async (_input: SourceServerRequest) => {
            if (retire) active = false;
            return { status: 409, body: { code: refusal } };
        });
        const sending = new ActivitySyncClient(store, {
            ...client.options,
            request,
            consent: () => (active ? 'consent' : null),
        });
        for (let i = 0; i < rows.length; i++)
            sending.delivery.begins.set(`synthetic-${i}`, 'consent');
        try {
            await sending.flush();
            expect((await store.pending()).map((p) => p.address)).toEqual(
                refusal === 'profile_missing' ? rows.slice(5) : rows
            );
            expect(request).toHaveBeenCalledTimes(1);
            if (refusal === 'profile_missing') {
                for (let i = 0; i < 5; i++)
                    expect(sending.delivery.begins.has(`synthetic-${i}`)).toBe(
                        false
                    );
            }
        } finally {
            await sending.delivery.release();
        }
    }
);
