import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import type {
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { ElectronActivityLocalStore } from '@iptvnator/services/activity-sync';
import {
    activePersonalScope,
    setActivePersonalScope,
} from '@iptvnator/services/profiles';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    emptyActivityState,
    type ActivityAddress,
} from '@iptvnator/shared/interfaces/activity-sync';
import { mirrorDefaultActivity } from './activity-sync-settings';

it('mirrors only Default progress for the same movie when a different profile opts out', async () => {
    const kids = 'profile:11111111-1111-4111-8111-111111111111';
    const instanceId = 'synthetic-instance';
    const sourceId = 'synthetic-source';
    const row = (scope: ActivityAddress['scope'], positionSeconds: number) => ({
        address: {
            scope,
            instanceId,
            sourceId,
            sourceIncarnation: 'first',
            content: {
                provider: 'xtream' as const,
                kind: 'vod' as const,
                id: '7',
            },
        },
        record: {
            state: { ...emptyActivityState(), resume: { positionSeconds } },
            pending: [],
            position: {
                contentXtreamId: 7,
                contentType: 'vod' as const,
                positionSeconds,
            },
        },
    });
    const read = jest
        .spyOn(ElectronActivityLocalStore.prototype, 'entries')
        .mockResolvedValue([row('shared', 55), row(kids, 10)]);
    const save = jest.fn().mockResolvedValue(undefined);
    try {
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify({
                apiUrl: 'https://server.example.test/api',
                instanceId,
            })
        );
        await prepareSourceConnection();
        localStorage.setItem(
            `iptvnator-server:${instanceId}:activity-consent-v1`,
            JSON.stringify({
                enabled: true,
                disabling: true,
                generation: 'previous',
                deviceId: 'device',
            })
        );
        setActivePersonalScope(kids);
        await mirrorDefaultActivity(
            {} as IXtreamDataSource,
            Promise.resolve([sourceId]),
            {
                isElectron: true,
                supportsActivityStorage: true,
                supportsXtreamSqliteDataSource: true,
            } as RuntimeCapabilitiesService,
            {
                savePlaybackPositionOrThrow: save,
            } as unknown as PlaybackPositionRuntimeBridgeService
        );
        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith(
            sourceId,
            expect.objectContaining({ positionSeconds: 55 })
        );
        expect(activePersonalScope()).toBe(kids);
    } finally {
        read.mockRestore();
        setActivePersonalScope('shared');
        localStorage.clear();
        await prepareSourceConnection();
    }
});
