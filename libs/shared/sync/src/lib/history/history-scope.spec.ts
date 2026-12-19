import { HistorySyncClient } from './history-client';
import {
    emptyHistoryState,
    type HistoryRecord,
    type HistoryScope,
    type HistoryStore,
} from '@iptvnator/shared/interfaces/history-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';

const KIDS: PersonalScope = 'profile:11111111-1111-4111-8111-111111111111';
const base: HistoryScope = {
    instanceId: 'nas',
    sourceId: 'source',
    sourceIncarnation: 'first',
    provider: 'xtream',
};
const store: HistoryStore = {
    read: async () => null as HistoryRecord | null,
    mutate: async (_s, update) => update(null),
} as HistoryStore;

function build(scope?: PersonalScope, answered?: HistoryScope) {
    const request = jest.fn(async () => ({
        status: 200,
        body: { scope: answered ?? base, state: emptyHistoryState() },
    }));
    const client = new HistorySyncClient(store, {
        instanceId: 'nas',
        deviceId: 'device',
        consent: () => 'consent',
        active: () => true,
        request,
        changed: jest.fn(),
        remember: jest.fn(),
        ...(scope ? { scope } : {}),
    });
    return { client, request };
}

describe('history scope', () => {
    it('reads the profile history with its scope', async () => {
        const { client, request } = build(KIDS, {
            ...base,
            personalScope: KIDS,
        });
        await client.refresh('source');
        expect(request).toHaveBeenCalledWith({
            operation: 'history-read',
            id: 'source',
            scope: KIDS,
        });
    });

    it('sends nothing extra for the Default profile', async () => {
        const { client, request } = build();
        await client.refresh('source');
        expect(request).toHaveBeenCalledWith({
            operation: 'history-read',
            id: 'source',
        });
    });

    it('refuses an answer for another scope', async () => {
        await expect(build(KIDS).client.refresh('source')).rejects.toThrow(
            'History response scope mismatch'
        );
        await expect(
            build(undefined, { ...base, personalScope: KIDS }).client.refresh(
                'source'
            )
        ).rejects.toThrow('History response scope mismatch');
    });
});

describe('history delivery', () => {
    it.each(['read', 'delivery'])(
        'cleans the captured deleted profile after a late %s refusal even after Default fallback',
        async (operation) => {
            const key = (scope: HistoryScope) =>
                JSON.stringify([
                    scope.instanceId,
                    scope.personalScope ?? 'shared',
                    scope.sourceId,
                ]);
            const records = new Map<string, HistoryRecord>();
            const memory: HistoryStore = {
                read: async (scope) => records.get(key(scope)) ?? null,
                mutate: async (scope, update) => {
                    const next = update(records.get(key(scope)) ?? null);
                    records.set(key(scope), next);
                    return next;
                },
            };
            const contexts = ['source', 'other-source'].map((sourceId) => ({
                ...base,
                sourceId,
                personalScope: KIDS,
            }));
            let active = true;
            let response!: (value: {
                status: number;
                body: { code: string };
            }) => void;
            let delayed = false;
            const remember = jest.fn(() => {
                if (!active) throw new Error('old profile inactive');
            });
            const forgetDeletedProfile = jest.fn();
            const options = {
                instanceId: 'nas',
                scope: KIDS,
                deviceId: 'device',
                contexts,
                active: () => active,
                consent: () => (active ? 'consent' : null),
                remember,
                forgetDeletedProfile,
                changed: jest.fn(),
                request: jest.fn(async () =>
                    delayed
                        ? new Promise<{
                              status: number;
                              body: { code: string };
                          }>((done) => (response = done))
                        : { status: 503, body: { code: 'offline' } }
                ),
            };
            const client = new HistorySyncClient(memory, options);
            for (const context of contexts)
                await client.command(context.sourceId, {
                    kind: 'touch',
                    reference: { provider: 'xtream', kind: 'movie', id: '7' },
                });
            await Promise.all(
                contexts.map((context) =>
                    client.flush(context.sourceId).catch(() => undefined)
                )
            );
            const original = (await memory.read(contexts[0]))!;
            const household = { ...base };
            const otherInstance = {
                ...contexts[0],
                instanceId: 'another-nas',
                sourceId: 'foreign-source',
            };
            client.contexts.set(otherInstance.sourceId, otherInstance);
            records.set(key(household), {
                ...original,
                pending: [...original.pending],
            });
            records.set(key(otherInstance), {
                ...original,
                pending: [...original.pending],
            });
            delayed = true;
            const pending = (
                operation === 'read'
                    ? client.refresh('source')
                    : client.flush('source')
            ).catch(() => undefined);
            while (!response) await Promise.resolve();
            active = false;
            response({ status: 409, body: { code: 'profile_missing' } });
            await pending;
            for (const context of contexts)
                expect((await memory.read(context))?.pending).toHaveLength(0);
            expect((await memory.read(household))?.pending).toHaveLength(1);
            expect((await memory.read(otherInstance))?.pending).toHaveLength(1);
            expect(forgetDeletedProfile).toHaveBeenCalledTimes(1);
            expect(remember).not.toHaveBeenCalled();
            expect(client.contexts.size).toBe(0);
        }
    );

    it('retains a disabled profile history context until deletion can clear its queue', async () => {
        let record = null as HistoryRecord | null;
        const memory: HistoryStore = {
            read: async () => record,
            mutate: async (_scope, update) => {
                record = update(record);
                return record;
            },
        };
        let code = 'profiles_disabled';
        const context = { ...base, personalScope: KIDS };
        const client = new HistorySyncClient(memory, {
            instanceId: 'nas',
            deviceId: 'device',
            consent: () => 'consent',
            active: () => true,
            request: async () => ({ status: 409, body: { code } }),
            changed: jest.fn(),
            remember: jest.fn(),
            scope: KIDS,
            contexts: [context],
        });
        await client.command('source', {
            kind: 'touch',
            reference: { provider: 'xtream', kind: 'movie', id: '7' },
        });
        await client.flush('source').catch(() => undefined);
        await expect(client.refresh('source')).rejects.toThrow();
        expect(client.contexts.get('source')).toEqual(context);
        expect((await memory.read(context))?.pending).toHaveLength(1);
        code = 'profile_missing';
        await expect(client.refresh('source')).rejects.toThrow();
        expect((await memory.read(context))?.pending).toHaveLength(0);
    });

    it.each(['read', 'delivery'])(
        'clears every deleted-profile source queue after %s refusal, keeping Default untouched',
        async (refusal) => {
            const key = (scope: HistoryScope) =>
                JSON.stringify([
                    scope.personalScope ?? 'shared',
                    scope.sourceId,
                ]);
            const records = new Map<string, HistoryRecord>();
            const memory: HistoryStore = {
                read: async (scope) => records.get(key(scope)) ?? null,
                mutate: async (scope, update) => {
                    const next = update(records.get(key(scope)) ?? null);
                    records.set(key(scope), next);
                    return next;
                },
            };
            const contexts = ['source', 'other-source'].map((sourceId) => ({
                ...base,
                sourceId,
                personalScope: KIDS,
            }));
            const otherTab = { ...contexts[0], sourceId: 'other-tab-source' };
            let deleted = false;
            const options = {
                instanceId: 'nas',
                deviceId: 'device',
                consent: () => 'consent',
                active: () => true,
                request: jest.fn(async () =>
                    deleted
                        ? { status: 409, body: { code: 'profile_missing' } }
                        : { status: 503, body: {} }
                ),
                changed: jest.fn(),
                remember: jest.fn(),
                scope: KIDS,
                contexts,
                storedContexts: () => [otherTab, base],
            };
            const client = new HistorySyncClient(memory, options);
            const command = {
                kind: 'touch' as const,
                reference: {
                    provider: 'xtream' as const,
                    kind: 'movie' as const,
                    id: '7',
                },
            };
            for (const context of contexts)
                await client.command(context.sourceId, command);
            const household = new HistorySyncClient(memory, {
                ...options,
                scope: 'shared',
                contexts: [base],
            });
            await household.command(base.sourceId, command);
            await Promise.all([
                ...contexts.map((context) =>
                    client.flush(context.sourceId).catch(() => undefined)
                ),
                household.flush(base.sourceId).catch(() => undefined),
            ]);
            const secondTab = new HistorySyncClient(memory, {
                ...options,
                contexts: [otherTab],
            });
            await secondTab.command(otherTab.sourceId, command);
            deleted = true;
            if (refusal === 'read')
                await client.refresh('source').catch(() => undefined);
            else await client.flush('source');
            for (const context of [...contexts, otherTab])
                expect((await memory.read(context))?.pending).toHaveLength(0);
            expect((await memory.read(base))?.pending).toHaveLength(1);
            expect(client.contexts.size).toBe(0);
            expect(options.remember).toHaveBeenLastCalledWith([]);
        }
    );

    it('drops the queue of a deleted profile instead of failing forever', async () => {
        const records = new Map<string, HistoryRecord>();
        const memory: HistoryStore = {
            read: async () => records.get('r') ?? null,
            mutate: async (_s, update) => {
                const next = update(records.get('r') ?? null);
                records.set('r', next);
                return next;
            },
        } as HistoryStore;
        const request = jest.fn(async (input: { operation: string }) =>
            input.operation === 'history-read'
                ? {
                      status: 200,
                      body: {
                          scope: { ...base, personalScope: KIDS },
                          state: emptyHistoryState(),
                      },
                  }
                : { status: 409, body: { code: 'profile_missing' } }
        );
        const client = new HistorySyncClient(memory, {
            instanceId: 'nas',
            deviceId: 'device',
            consent: () => 'consent',
            active: () => true,
            request: request as never,
            changed: jest.fn(),
            remember: jest.fn(),
            scope: KIDS,
        });
        await client.command('source', {
            kind: 'touch',
            reference: { provider: 'xtream', kind: 'movie', id: '42' },
        });
        await expect(client.flush('source')).resolves.toBeUndefined();
        expect(records.get('r')?.pending).toEqual([]);
    });
    it('drops the queue of a profile deleted before the next read', async () => {
        const records = new Map<string, HistoryRecord>();
        const memory: HistoryStore = {
            read: async () => records.get('r') ?? null,
            mutate: async (_s, update) => {
                const next = update(records.get('r') ?? null);
                records.set('r', next);
                return next;
            },
        } as HistoryStore;
        let deleted = false;
        const request = jest.fn(async (input: { operation: string }) => {
            if (deleted)
                return { status: 409, body: { code: 'profile_missing' } };
            if (input.operation === 'history-read')
                return {
                    status: 200,
                    body: {
                        scope: { ...base, personalScope: KIDS },
                        state: emptyHistoryState(),
                    },
                };
            // Delivery is down: the touch stays queued.
            return { status: 503 };
        });
        const remember = jest.fn();
        const client = new HistorySyncClient(memory, {
            instanceId: 'nas',
            deviceId: 'device',
            consent: () => 'consent',
            active: () => true,
            request: request as never,
            changed: jest.fn(),
            remember,
            scope: KIDS,
        });
        await client.refresh('source');
        await client.command('source', {
            kind: 'touch',
            reference: { provider: 'xtream', kind: 'movie', id: '42' },
        });
        await client.flush('source').catch(() => undefined);
        expect(records.get('r')?.pending).toHaveLength(1);

        // Another device deletes the profile; this one reads before it sends.
        deleted = true;
        await expect(client.refresh('source')).rejects.toThrow(
            'History unavailable'
        );
        expect(records.get('r')?.pending).toEqual([]);
        expect(client.contexts.has('source')).toBe(false);
        expect(remember).toHaveBeenLastCalledWith([]);
    });
});
