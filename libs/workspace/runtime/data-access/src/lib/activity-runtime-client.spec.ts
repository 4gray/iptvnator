import {
    emptyActivityState,
    type ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import { invokeActivityPositions } from './activity-personal-positions';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import type {
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { createActivityRuntimeClient } from './activity-runtime-client';

afterEach(async () => {
    setActivePersonalScope('shared');
    localStorage.clear();
    await prepareSourceConnection();
});

it('keeps activity clients retired after a named-Default-named round trip', async () => {
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({
            apiUrl: 'https://synthetic.test/api',
            instanceId: 'synthetic-activity-instance',
        })
    );
    await prepareSourceConnection();
    localStorage.setItem(
        'iptvnator-server:synthetic-activity-instance:activity-consent-v1',
        JSON.stringify({
            enabled: true,
            generation: 'synthetic-consent',
            deviceId: 'synthetic-device',
        })
    );
    setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
    const create = () =>
        createActivityRuntimeClient(
            {
                isElectron: true,
                supportsActivityStorage: true,
                supportsXtreamSqliteDataSource: false,
            } as RuntimeCapabilitiesService,
            {} as PlaybackPositionRuntimeBridgeService,
            { changed: jest.fn(), status: jest.fn() }
        ).client;
    const old = create();
    expect(old.options.profileActive?.()).toBe(true);
    setActivePersonalScope('shared');
    setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
    expect(old.options.profileActive?.()).toBe(false);
    expect(old.options.consent()).toBeNull();
    expect(create().options.profileActive?.()).toBe(true);
});

it('reads the retained scoped position after opt-out without raw or remote requests', async () => {
    const instanceId = 'synthetic-local-activity';
    const scope = 'profile:11111111-1111-4111-8111-111111111111' as const;
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({ apiUrl: 'https://synthetic.test/api', instanceId })
    );
    await prepareSourceConnection();
    localStorage.setItem(
        `iptvnator-server:${instanceId}:activity-consent-v1`,
        JSON.stringify({
            enabled: false,
            generation: 'synthetic-consent',
            deviceId: 'synthetic-device',
        })
    );
    setActivePersonalScope(scope);
    const value = createActivityRuntimeClient(
        {
            isElectron: true,
            supportsActivityStorage: true,
            supportsXtreamSqliteDataSource: false,
        } as RuntimeCapabilitiesService,
        {} as PlaybackPositionRuntimeBridgeService,
        { changed: jest.fn(), status: jest.fn() }
    );
    const position = {
        playlistId: 'synthetic-source',
        contentXtreamId: 42,
        contentType: 'vod' as const,
        positionSeconds: 42,
        durationSeconds: 100,
    };
    const address = {
        instanceId,
        scope,
        sourceId: 'synthetic-source',
        sourceIncarnation: 'first',
        content: {
            provider: 'xtream' as const,
            kind: 'vod' as const,
            id: '42',
        },
    };
    const record = {
        state: {
            ...emptyActivityState(),
            resume: { positionSeconds: 42, durationSeconds: 100 },
        },
        position,
        pending: [],
    };
    const mutate = jest.fn();
    const store: ActivityLocalStore = {
        read: async () => record,
        mutate,
        pending: async () => [],
        entries: async () => [
            { address, record },
            {
                address: { ...address, scope: 'shared' },
                record: {
                    ...record,
                    position: { ...position, positionSeconds: 11 },
                },
            },
        ],
    };
    Object.assign(value.client, { store });
    const request = jest.spyOn(value.client.options, 'request');
    const raw = { getAllPlaybackPositions: jest.fn() };
    const owner = {
        foreign: false,
        supportsStorage: true,
        adapter: () => value.adapter,
        supersede: jest.fn(),
        localOnly: false,
        failed: jest.fn(),
    };
    const rows = await invokeActivityPositions(
        raw as unknown as IXtreamDataSource,
        'getAllPlaybackPositions',
        ['synthetic-source'],
        owner
    );
    expect(rows).toEqual([expect.objectContaining({ positionSeconds: 42 })]);
    expect(raw.getAllPlaybackPositions).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    await expect(
        invokeActivityPositions(
            raw as unknown as IXtreamDataSource,
            'savePlaybackPosition',
            ['synthetic-source', position],
            owner
        )
    ).rejects.toThrow();
    expect(mutate).not.toHaveBeenCalled();
});
