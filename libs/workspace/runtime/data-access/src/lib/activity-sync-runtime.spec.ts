import { fileURLToPath } from 'node:url';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    PlaybackPositionRuntimeBridgeService,
} from '@iptvnator/services';
import * as actualSourceApi from '@iptvnator/services/source-sync';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    PwaXtreamDataSource,
    type IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import {
    ActivitySupersededError,
    type ActivitySyncClient,
} from '@iptvnator/shared/sync/activity';
import {
    activityAddressKey,
    emptyActivityState,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { createActivityRuntimeClient } from './activity-runtime-client';
import type { ActivityPositionAdapter } from './activity-position-adapter';

const createClient = jest.fn() as jest.MockedFunction<
    typeof createActivityRuntimeClient
>;
jest.unstable_mockModule(
    fileURLToPath(new URL('./activity-runtime-client.ts', import.meta.url)),
    () => ({ createActivityRuntimeClient: createClient })
);
jest.unstable_mockModule('@iptvnator/services/source-sync', () => ({
    ...actualSourceApi,
    requestSourceServer: jest.fn(async () => ({
        status: 200,
        body: { capabilities: ['activity-v1'] },
    })),
}));
const { ActivitySyncRuntime } = await import('./activity-sync-runtime');
const consentKey = 'iptvnator-server:synthetic-nas:activity-consent-v1';
const address: ActivityAddress = {
    instanceId: 'synthetic-nas',
    scope: 'shared',
    sourceId: 'synthetic-source',
    sourceIncarnation: 'synthetic-current',
    content: { provider: 'xtream', kind: 'vod', id: '42' },
};
const position: PlaybackPositionData = {
    playlistId: address.sourceId,
    contentType: 'vod',
    contentXtreamId: 42,
    positionSeconds: 25,
    durationSeconds: 100,
};

function fixture() {
    let events!: Parameters<typeof createActivityRuntimeClient>[2];
    const entries: { address: ActivityAddress; record: ActivityLocalRecord }[] =
        [];
    const store: ActivityLocalStore = {
        read: async (target) =>
            entries.find(
                (e) =>
                    activityAddressKey(e.address) === activityAddressKey(target)
            )?.record ?? null,
        entries: async (sourceId) =>
            entries.filter((e) => e.address.sourceId === sourceId),
        pending: async () => entries.flatMap((e) => e.record.pending),
        mutate: async (target, update) => {
            const entry = entries.find(
                (e) =>
                    activityAddressKey(e.address) === activityAddressKey(target)
            );
            const value = update(entry?.record ?? null);
            if (entry) entry.record = value;
            else entries.push({ address: target, record: value });
            return value;
        },
    };
    const refresh = jest.fn(async (_sourceId: string) => {
        events.status('ready');
    });
    const begin = jest.fn(
        async (_id: string, _position: PlaybackPositionData) => ({
            address,
            generation: 1,
        })
    );
    const resolve = jest.fn(
        async (_address: ActivityAddress, _local: boolean) => undefined
    );
    const client = {
        scope: 'shared',
        contexts: new Map([
            [
                address.sourceId,
                {
                    sourceId: address.sourceId,
                    sourceIncarnation: address.sourceIncarnation,
                    provider: 'xtream',
                },
            ],
            [
                'synthetic-removed',
                {
                    sourceId: 'synthetic-removed',
                    sourceIncarnation: 'old',
                    provider: 'xtream',
                },
            ],
        ]),
        store,
        options: { instanceId: address.instanceId },
        refresh,
        begin,
        resolve,
        register: jest.fn(),
        importPosition: jest.fn(
            async (_id: string, _position: PlaybackPositionData) => undefined
        ),
        flush: jest.fn(async () => undefined),
        stopDelivery: jest.fn(async () => undefined),
    } as unknown as ActivitySyncClient;
    client.forgetContext = (id) => {
        client.contexts.delete(id);
    };
    const adapter = {
        invoke: jest.fn(
            async (
                _raw: unknown,
                _method: string,
                _args: unknown[],
                _local?: boolean
            ): Promise<unknown> => undefined
        ),
        exportPositions: jest.fn(
            async (_id: string, local: PlaybackPositionData[]) => local
        ),
        keepLocal: jest.fn(async () => undefined),
        protectLocal: jest.fn(),
        supersede: jest.fn(),
    };
    createClient.mockImplementation((_cap, _bridge, callbacks) => {
        events = callbacks;
        return {
            client,
            adapter: adapter as unknown as ActivityPositionAdapter,
        };
    });
    const raw = {
        getAllPlaybackPositions: jest.fn(async (id: string) => [
            { ...position, playlistId: id },
        ]),
        getCategories: jest.fn(async () => []),
    };
    const sourceRefresh = jest.fn(async () => undefined);
    const sourceSync = {
        refresh: sourceRefresh,
        inventory: null as readonly actualSourceApi.SyncedSource[] | null,
    };
    const getAllPlaylists = jest.fn(() =>
        of([
            {
                _id: address.sourceId,
                serverUrl: 'http://synthetic.invalid',
            },
            {
                _id: 'synthetic-stalker',
                portalUrl: 'http://synthetic.invalid/portal',
            },
            {
                _id: 'synthetic-m3u',
                url: 'http://synthetic.invalid/list',
            },
        ])
    );
    TestBed.configureTestingModule({
        providers: [
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    supportsActivityStorage: true,
                    supportsXtreamSqliteDataSource: false,
                },
            },
            {
                provide: actualSourceApi.SourceSyncService,
                useValue: sourceSync,
            },
            { provide: PlaybackPositionRuntimeBridgeService, useValue: {} },
            {
                provide: PlaylistsService,
                useValue: { getAllPlaylists },
            },
            { provide: PwaXtreamDataSource, useValue: raw },
        ],
    });
    const runtime = TestBed.inject(ActivitySyncRuntime);
    const activate = () => {
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: true,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        runtime.enabled.set(true);
    };
    return {
        runtime,
        client,
        adapter,
        raw,
        sourceRefresh,
        sourceSync,
        getAllPlaylists,
        entries,
        activate,
        refresh,
        begin,
        resolve,
        events: () => events,
    };
}

describe('activity runtime lifecycle and settings orchestration', () => {
    it('reads named-profile local Resume after opt-out without using raw storage', async () => {
        const f = fixture();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        Object.assign(f.client, {
            scope: 'profile:11111111-1111-4111-8111-111111111111',
        });
        f.adapter.invoke.mockResolvedValue([position]);
        try {
            await expect(
                f.runtime.invoke(f.raw as never, 'getAllPlaybackPositions', [
                    address.sourceId,
                ])
            ).resolves.toEqual([position]);
            expect(f.adapter.invoke).toHaveBeenCalled();
            expect(f.raw.getAllPlaybackPositions).not.toHaveBeenCalled();
            expect(f.refresh).not.toHaveBeenCalled();
            await expect(
                f.runtime.invoke(f.raw as never, 'savePlaybackPosition', [
                    address.sourceId,
                    position,
                ])
            ).rejects.toThrow();
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('rebuilds an activity client whose ownership is invalid even with the same scope', async () => {
        const f = fixture();
        f.activate();
        await f.runtime.invoke(f.raw as never, 'getAllPlaybackPositions', [
            address.sourceId,
        ]);
        const calls = createClient.mock.calls.length;
        Object.assign(f.client.options, { profileActive: () => false });
        await f.runtime.invoke(f.raw as never, 'getAllPlaybackPositions', [
            address.sourceId,
        ]);
        expect(createClient.mock.calls.length).toBe(calls + 1);
    });

    beforeEach(async () => {
        localStorage.clear();
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify({
                apiUrl: 'http://synthetic.invalid/api',
                instanceId: address.instanceId,
            })
        );
        await prepareSourceConnection();
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: false,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        jest.useFakeTimers();
    });
    afterEach(async () => {
        TestBed.resetTestingModule();
        jest.clearAllTimers();
        jest.useRealTimers();
        jest.restoreAllMocks();
        jest.clearAllMocks();
        localStorage.clear();
        await prepareSourceConnection();
    });

    it('stays local without consent and cleans up its listeners on destruction', async () => {
        const f = fixture();
        await f.runtime.start();
        await f.runtime.refresh();
        expect(createClient).not.toHaveBeenCalled();
        expect(f.runtime.stateKey()).toBe('ACTIVITY_SYNC.STATE_disabled');
        f.runtime.state.set('synthetic-unknown-state');
        expect(f.runtime.stateKey()).toBe('ACTIVITY_SYNC.ERROR');
        const remove = jest.spyOn(window, 'removeEventListener');
        TestBed.resetTestingModule();
        expect(remove.mock.calls.map(([name]) => name)).toEqual(
            expect.arrayContaining(['online', 'focus', 'storage'])
        );
        expect(jest.getTimerCount()).toBe(0);
    });

    it('restores enabled consent on startup and reacts to connectivity and sibling changes', async () => {
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: true,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        const f = fixture();
        jest.runAllTicks();
        await f.runtime.refresh();
        expect(f.runtime.state()).toBe('ready');
        expect(f.refresh).toHaveBeenCalledTimes(2);
        for (const name of ['online', 'focus', 'storage']) {
            window.dispatchEvent(new Event(name));
            await f.runtime.refresh();
        }
        expect(f.refresh).toHaveBeenCalledTimes(8);
        TestBed.resetTestingModule();
        window.dispatchEvent(new Event('focus'));
        expect(f.refresh).toHaveBeenCalledTimes(8);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('announces what a refresh applied, never an idle poll', async () => {
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: true,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        const f = fixture();
        jest.runAllTicks();
        const announced = jest.fn();
        window.addEventListener('iptvnator-activity-changed', announced);
        try {
            // The first pass retires the removed source's context.
            await f.runtime.refresh();
            expect(announced).toHaveBeenCalledTimes(1);
            await f.runtime.refresh();
            await f.runtime.refresh();
            expect(announced).toHaveBeenCalledTimes(1);
            expect(f.runtime.state()).toBe('ready');
            f.events().changed();
            expect(announced).toHaveBeenCalledTimes(2);
        } finally {
            window.removeEventListener('iptvnator-activity-changed', announced);
        }
    });

    it('polls and summarizes checkpoints from the source inventory, reading stored playlists only for the opt-out mirror', async () => {
        const f = fixture();
        f.activate();
        f.sourceSync.inventory = [
            { id: address.sourceId, title: 'Portal', portal: true },
            { id: 'synthetic-m3u', title: 'List', portal: false },
        ];
        const read = jest.spyOn(f.client.store, 'entries');
        await f.runtime.start();
        await f.runtime.refresh();
        expect(f.refresh.mock.calls).toEqual([
            [address.sourceId],
            [address.sourceId],
        ]);
        expect(f.client.contexts.has('synthetic-removed')).toBe(false);
        expect(f.runtime.state()).toBe('ready');
        read.mockClear();
        // A stored checkpoint and its delivery both end in this callback.
        f.events().changed();
        await jest.advanceTimersByTimeAsync(0);
        expect(read.mock.calls).toEqual([[address.sourceId]]);
        expect(f.getAllPlaylists).not.toHaveBeenCalled();
        // Another of this window's sources waits for the next inventory.
        f.sourceSync.inventory = null;
        await f.runtime.refresh();
        expect(f.refresh).toHaveBeenLastCalledWith('synthetic-stalker');
        expect(f.getAllPlaylists).toHaveBeenCalledTimes(1);
        f.sourceSync.inventory = [];
        await f.runtime.setEnabled(false);
        expect(f.adapter.keepLocal).toHaveBeenCalledTimes(2);
        expect(f.getAllPlaylists).toHaveBeenCalledTimes(2);
    });

    it('stops polling and clears ready status when a sibling disables consent', async () => {
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: true,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        const f = fixture();
        jest.runAllTicks();
        await f.runtime.refresh();
        expect(f.runtime.state()).toBe('ready');
        expect(jest.getTimerCount()).toBeGreaterThan(0);
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: false,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        window.dispatchEvent(new Event('storage'));
        expect(f.runtime.enabled()).toBe(false);
        expect(f.runtime.state()).toBe('disabled');
        expect(jest.getTimerCount()).toBe(0);
    });

    it('enables only after server capability approval and previews local activity without importing it', async () => {
        const f = fixture();
        await f.runtime.setEnabled(true);
        expect(f.sourceRefresh).toHaveBeenCalledTimes(1);
        expect(f.runtime.enabled()).toBe(true);
        expect(f.client.contexts.has('synthetic-removed')).toBe(false);
        expect(f.refresh.mock.calls.map(([id]) => id)).toEqual([
            address.sourceId,
            'synthetic-stalker',
        ]);
        expect(f.runtime.lastSync()).toBeInstanceOf(Date);
        const preview = await f.runtime.previewImport();
        expect(preview.map((e) => e.sourceId)).toEqual([
            address.sourceId,
            'synthetic-stalker',
        ]);
        expect(f.client.importPosition).not.toHaveBeenCalled();
        jest.spyOn(f.client, 'importPosition').mockRejectedValueOnce(
            new Error('Synthetic unmapped source')
        );
        await expect(f.runtime.importPositions(preview)).resolves.toBe(1);
        expect(f.client.importPosition).toHaveBeenCalledTimes(2);
        await f.runtime.setEnabled(false);
        expect(f.adapter.keepLocal).toHaveBeenCalledTimes(2);
        expect(f.runtime.enabled()).toBe(false);
        expect(f.runtime.state()).toBe('disabled');
        expect(jest.getTimerCount()).toBe(0);
    });

    it('mirrors Default when a different profile disables device-wide activity sync', async () => {
        const f = fixture();
        const kids = 'profile:11111111-1111-4111-8111-111111111111';
        setActivePersonalScope(kids);
        try {
            Object.assign(f.client, { scope: kids });
            f.activate();
            await f.runtime.start();
            const keepDefault = jest.fn(async () => undefined);
            createClient.mockReturnValueOnce({
                client: f.client,
                adapter: {
                    keepLocal: keepDefault,
                } as unknown as ActivityPositionAdapter,
            });
            await f.runtime.setEnabled(false);
            expect(createClient.mock.lastCall?.[4]).toBe('shared');
            expect(keepDefault).toHaveBeenCalledWith(f.raw, address.sourceId);
            expect(f.adapter.keepLocal).not.toHaveBeenCalled();
            expect(f.runtime.enabled()).toBe(false);
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('coalesces refreshes, polls only visible clients and releases the interval on destroy', async () => {
        const f = fixture();
        f.activate();
        await f.runtime.start();
        let release!: () => void;
        f.refresh.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const first = f.runtime.refresh();
        const second = f.runtime.refresh();
        expect(first).toBe(second);
        for (let i = 0; i < 10; i++) await Promise.resolve();
        release();
        await first;
        const before = f.refresh.mock.calls.length;
        jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        jest.advanceTimersByTime(5000);
        await f.runtime.refresh();
        expect(f.refresh.mock.calls.length).toBe(before + 2);
        jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        jest.advanceTimersByTime(5000);
        expect(f.refresh.mock.calls.length).toBe(before + 2);
        TestBed.resetTestingModule();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('forwards playback ownership and reports storage failure without losing the raw local path', async () => {
        const f = fixture();
        f.activate();
        await f.runtime.begin(
            {
                ...position,
                playlistId: address.sourceId,
                activitySessionId: 'synthetic-player',
            },
            17
        );
        expect(f.begin).toHaveBeenCalledWith(
            address.sourceId,
            expect.objectContaining({ positionSeconds: 17 })
        );
        f.runtime.register(address.sourceId, [position]);
        expect(f.client.register).toHaveBeenCalledWith(address.sourceId, [
            position,
        ]);
        await expect(
            f.runtime.exportPositions(address.sourceId, [position])
        ).resolves.toEqual([position]);
        await f.runtime.invoke(
            f.raw as unknown as IXtreamDataSource,
            'getCategories',
            [address.sourceId]
        );
        expect(f.raw.getCategories).toHaveBeenCalled();
        expect(f.adapter.supersede).toHaveBeenCalledWith('getCategories', [
            address.sourceId,
        ]);
        f.adapter.invoke.mockRejectedValueOnce(
            new Error('Synthetic local write failure')
        );
        await f.runtime.checkpoint(position);
        expect(f.runtime.state()).toBe('offline');
        localStorage.setItem(
            consentKey,
            JSON.stringify({
                enabled: 2,
                generation: 'synthetic-consent',
                deviceId: 'synthetic-device',
            })
        );
        f.adapter.invoke.mockRejectedValueOnce(
            new Error('Synthetic paused write failure')
        );
        await f.runtime.checkpoint(position);
        expect(f.adapter.invoke).toHaveBeenLastCalledWith(
            f.raw,
            'savePlaybackPosition',
            [address.sourceId, position],
            true
        );
        expect(f.runtime.state()).toBe('disabling');
        expect(f.runtime.error()).toBe(true);
    });

    it('keeps a profile off the household positions while activity sync is off', async () => {
        const f = fixture();
        localStorage.removeItem(consentKey);
        setActivePersonalScope('profile:00000000-0000-4000-8000-000000000001');
        try {
            const raw = f.raw as unknown as IXtreamDataSource;
            await expect(
                f.runtime.invoke(raw, 'getAllPlaybackPositions', ['s'])
            ).resolves.toEqual([]);
            await expect(
                f.runtime.invoke(raw, 'savePlaybackPosition', ['s', position])
            ).rejects.toThrow('sync turned on');
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('drops a late checkpoint of a session that began in another profile', async () => {
        const f = fixture();
        f.activate();
        const kids = 'profile:11111111-1111-4111-8111-111111111111';
        const late = { ...position, activitySessionId: 'synthetic-session' };
        try {
            setActivePersonalScope(kids);
            await f.runtime.begin(late as never);
            setActivePersonalScope('shared');
            await f.runtime.checkpoint(late);
            await expect(
                f.runtime.invoke(f.raw as never, 'savePlaybackPosition', [
                    address.sourceId,
                    late,
                ])
            ).rejects.toThrow('The profile has changed');
            expect(f.adapter.invoke).not.toHaveBeenCalledWith(
                f.raw,
                'savePlaybackPosition',
                expect.anything(),
                expect.anything()
            );
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it.each([true, false])(
        'rejects late position writes to Default with sync off (enabled at launch: %s)',
        async (enabledAtLaunch) => {
            const f = fixture();
            f.activate();
            const late = {
                ...position,
                activitySessionId: 'synthetic-late-session',
            };
            const raw = {
                savePlaybackPosition: jest.fn(),
                savePlaybackPositionsBatch: jest.fn(),
            };
            try {
                setActivePersonalScope(
                    'profile:11111111-1111-4111-8111-111111111111'
                );
                if (!enabledAtLaunch) localStorage.removeItem(consentKey);
                await f.runtime.begin(late as never);
                localStorage.removeItem(consentKey);
                setActivePersonalScope('shared');
                await expect(
                    f.runtime.invoke(raw as never, 'savePlaybackPosition', [
                        address.sourceId,
                        late,
                    ])
                ).rejects.toThrow('The profile has changed');
                await expect(
                    f.runtime.invoke(
                        raw as never,
                        'savePlaybackPositionsBatch',
                        [address.sourceId, [position, late]]
                    )
                ).rejects.toThrow('The profile has changed');
                expect(raw.savePlaybackPosition).not.toHaveBeenCalled();
                expect(raw.savePlaybackPositionsBatch).not.toHaveBeenCalled();
            } finally {
                setActivePersonalScope('shared');
            }
        }
    );

    it('keeps a healthy connection status when an older launch is superseded', async () => {
        const f = fixture();
        f.activate();
        f.runtime.state.set('ready');
        f.begin.mockRejectedValueOnce(
            new ActivitySupersededError('Activity launch superseded')
        );
        await f.runtime.begin({
            ...position,
            playlistId: address.sourceId,
            activitySessionId: 'synthetic-superseded',
        });
        expect(f.runtime.state()).toBe('ready');
        expect(f.runtime.error()).toBe(false);
    });

    it('summarizes conflicts, retries failed choices and keeps parked changes local unless explicitly sent', async () => {
        const f = fixture();
        f.activate();
        await f.runtime.start();
        const state = emptyActivityState();
        f.entries.push({
            address,
            record: {
                state,
                position,
                conflict: state,
                pending: [
                    {
                        address,
                        consentGeneration: 'synthetic-old',
                        operation: {
                            kind: 'reset',
                            operationId: 'synthetic-reset',
                            deviceId: 'synthetic-device',
                            expectedRevision: 0,
                        },
                    },
                ],
            },
        });
        const otherAddress: ActivityAddress = {
            ...address,
            scope: 'profile:11111111-1111-4111-8111-111111111111',
        };
        const intent = {
            ...f.entries[0].record.pending[0],
            address: otherAddress,
        };
        f.entries.push({
            address: otherAddress,
            record: { state, conflict: state, position, pending: [intent] },
        });
        await f.runtime.refresh();
        expect(f.runtime.pending()).toBe(1);
        expect(f.runtime.conflicts()).toHaveLength(1);
        f.resolve.mockRejectedValueOnce(
            new Error('Synthetic offline conflict choice')
        );
        await f.runtime.resolve(address, true);
        expect(f.runtime.error()).toBe(true);
        expect(f.runtime.busy()).toBe(false);
        await f.runtime.resolve(address, true);
        expect(f.runtime.error()).toBe(false);
        await f.runtime.parked(false);
        expect(f.adapter.keepLocal).toHaveBeenCalledTimes(2);
        expect(f.adapter.protectLocal).toHaveBeenCalledWith(
            address.sourceId,
            position
        );
        expect(f.resolve).toHaveBeenLastCalledWith(address, false, true);
        expect(f.adapter.protectLocal).toHaveBeenCalledTimes(1);
        await f.runtime.parked(true);
        expect(f.entries[0].record.pending[0].consentGeneration).toBe(
            'synthetic-consent'
        );
        expect(f.entries[0].record.pending[0].deliveryLease).toBeUndefined();
        expect(f.entries[1].record.pending).toEqual([intent]);
        expect(f.client.flush).toHaveBeenCalledTimes(2);
    });
});
