import {
    createRandomId,
    type PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    applyActivityOperation,
    emptyActivityState,
    type ActivityOperation,
} from '@iptvnator/shared/interfaces/activity-sync';
import { ActivitySupersededError } from './activity-action-fence';
import {
    activityPositionMetadata as metadata,
    projectActivity,
} from './activity-projection';
import type { ActivitySyncClient } from './activity-sync-client';

/** Queues a durable reset; it keeps its place among the other queued intents. */
export async function resetActivity(
    this: ActivitySyncClient,
    sourceId: string,
    position: Partial<PlaybackPositionData>,
    capturedAction?: () => boolean
): Promise<'local-only' | void> {
    const currentAction =
        capturedAction ?? this.actions.position(sourceId, position);
    if (!currentAction() || this.options.profileActive?.() === false) return;
    const consentGeneration = this.options.consent();
    if (!consentGeneration) return 'local-only';
    const address = await this.address(sourceId, position, currentAction).catch(
        (error) => {
            if (currentAction() && !(error instanceof ActivitySupersededError))
                throw error;
        }
    );
    if (!address || !currentAction()) return;
    if (!this.consentMatches(consentGeneration)) return 'local-only';
    const committed = await this.store
        .mutate(address, (current) => {
            if (!currentAction())
                throw new ActivitySupersededError('Activity action superseded');
            const state = current?.state ?? emptyActivityState();
            const operation: ActivityOperation = {
                kind: 'reset',
                operationId: createRandomId(),
                deviceId: this.options.deviceId,
                expectedRevision: state.revision,
                positionMetadata: metadata({
                    ...projectActivity(address, state, this.alias(address)),
                    ...position,
                    positionSeconds: 0,
                }),
            };
            return {
                ...current,
                state: applyActivityOperation(state, operation).state,
                position: projectActivity(
                    address,
                    {
                        ...emptyActivityState(),
                        positionMetadata: operation.positionMetadata,
                    },
                    this.alias(address) ?? { ...current?.position, ...position }
                ),
                pending: [
                    ...(current?.pending ?? []),
                    { address, consentGeneration, operation },
                ],
            };
        })
        .catch((error) => {
            if (currentAction() && !(error instanceof ActivitySupersededError))
                throw error;
        });
    if (!committed) return;
    if (currentAction() && this.consentMatches(consentGeneration)) {
        this.committed(sourceId, position, 'command');
        if (committed.position)
            this.committed(sourceId, committed.position, 'command');
    }
    this.options.changed();
    if (!currentAction()) return;
    if (!this.consentMatches(consentGeneration)) return 'local-only';
    void this.flush();
}
