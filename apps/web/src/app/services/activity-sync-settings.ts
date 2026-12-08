import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    ActivitySupersededError,
    type ActivitySyncClient,
} from '@iptvnator/services/activity-sync';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { ActivityAddress } from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivityPositionAdapter } from './activity-position-adapter';

import type {
    RuntimeCapabilitiesService,
    PlaybackPositionRuntimeBridgeService,
} from '@iptvnator/services';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { activityConsentKey } from './activity-consent';
import { createActivityRuntimeClient } from './activity-runtime-client';

/** Opt-out is device-wide. Only Default's cached positions belong in the raw store. */
export async function mirrorDefaultActivity(
    raw: IXtreamDataSource,
    sourceIds: Promise<string[]>,
    capabilities: RuntimeCapabilitiesService,
    positionsBridge: PlaybackPositionRuntimeBridgeService,
    defaultAdapter?: ActivityPositionAdapter
): Promise<void> {
    const key = activityConsentKey();
    const mirror =
        defaultAdapter ??
        createActivityRuntimeClient(
            capabilities,
            positionsBridge,
            { changed: () => undefined, status: () => undefined },
            () => true,
            DEFAULT_PERSONAL_SCOPE
        ).adapter;
    for (const sourceId of await sourceIds) {
        if (activityConsentKey() !== key)
            throw new ActivitySupersededError('Activity server changed');
        await mirror.keepLocal(raw, sourceId);
    }
}

export type ActivityImportPreview = {
    sourceId: string;
    items: PlaybackPositionData[];
}[];

function belongsToActiveSource(
    client: ActivitySyncClient,
    address: ActivityAddress
): boolean {
    return (
        address.scope === client.scope &&
        address.sourceIncarnation ===
            client.contexts.get(address.sourceId)?.sourceIncarnation
    );
}

export async function handleParkedActivity(
    client: ActivitySyncClient,
    adapter: ActivityPositionAdapter,
    raw: IXtreamDataSource,
    sourceIds: string[],
    send: boolean,
    generation: string
): Promise<void> {
    for (const sourceId of sourceIds) {
        if (!send) await adapter.keepLocal(raw, sourceId);
        for (const { address, record } of await client.store.entries(
            sourceId
        )) {
            if (
                !record.pending.length ||
                !belongsToActiveSource(client, address)
            )
                continue;
            if (!send) {
                if (record.position)
                    adapter.protectLocal(sourceId, record.position);
                await client.resolve(address, false, true);
            } else
                await client.store.mutate(address, (current) => ({
                    ...current!,
                    pending: current!.pending.map((intent) => ({
                        ...intent,
                        consentGeneration: generation,
                        deliveryLease: undefined,
                    })),
                }));
        }
    }
    await client.flush();
}

export async function previewLocalActivity(
    raw: IXtreamDataSource,
    sourceIds: string[]
): Promise<ActivityImportPreview> {
    const preview: ActivityImportPreview = [];
    for (const sourceId of sourceIds)
        preview.push({
            sourceId,
            items: await raw.getAllPlaybackPositions(sourceId),
        });
    return preview;
}

export async function importLocalActivity(
    client: ActivitySyncClient,
    preview: ActivityImportPreview
): Promise<number> {
    let unresolved = 0;
    for (const source of preview)
        for (const position of source.items) {
            try {
                await client.importPosition(source.sourceId, position);
            } catch {
                unresolved++;
            }
        }
    return unresolved;
}

export async function readActivitySummary(
    client: ActivitySyncClient,
    sourceIds: string[]
) {
    const entries = (
        await Promise.all(sourceIds.map((id) => client.store.entries(id)))
    )
        .reduce((all, group) => all.concat(group), [])
        .filter(({ address }) => belongsToActiveSource(client, address));
    return {
        pending: entries.reduce(
            (count, entry) => count + entry.record.pending.length,
            0
        ),
        conflicts: entries.filter(({ record }) => !!record.conflict),
    };
}

const activityStateKeys: Readonly<Record<string, string>> = {
    disabled: 'ACTIVITY_SYNC.STATE_disabled',
    disabling: 'ACTIVITY_SYNC.STATE_disabling',
    initializing: 'ACTIVITY_SYNC.STATE_initializing',
    ready: 'ACTIVITY_SYNC.STATE_ready',
    pending: 'ACTIVITY_SYNC.STATE_pending',
    offline: 'ACTIVITY_SYNC.STATE_offline',
    conflict: 'ACTIVITY_SYNC.STATE_conflict',
    incompatible: 'ACTIVITY_SYNC.STATE_incompatible',
    locked: 'SOURCE_SYNC.STATE_locked',
};

export function activityStateKey(state: string): string {
    return activityStateKeys[state] ?? 'ACTIVITY_SYNC.ERROR';
}
