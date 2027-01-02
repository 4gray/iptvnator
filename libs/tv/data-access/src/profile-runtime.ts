import {
    recordProgress,
    type Progress,
    type UserData,
} from '@iptvnator/tv/util';
import type { NativePlayer } from './player';
import type { PlayerSaveScope } from './player-save-scope';
import type { UserDataRepository } from './user-data-repository';

export class ProfileCheckpointError extends Error {
    constructor() {
        super(
            'Viewing progress could not be saved. Free TV storage and retry before switching profiles.'
        );
    }
}

type Checkpoint = {
    progress: Progress;
    owns: () => boolean;
    save: () => Promise<void>;
    pending?: Promise<void>;
};

/**
 * First-stage runtime wiring, intentionally not a picker. The feature layer
 * supplies its route, browse, retry and selection retirement as one callback
 * before a verified choice commits. Playback always stops first, capturing its
 * last checkpoint under the old owner.
 */
export class ProfileRuntime {
    private checkpoints = new Map<string, Checkpoint>();
    constructor(
        private repository: UserDataRepository,
        private player: Pick<NativePlayer, 'stop' | 'clearDiagnostic'>,
        private retireView: () => void
    ) {}

    /** Use this for callbacks/timers created by the current profile view. */
    capture() {
        const owner = this.repository.owner;
        const owns = () => this.repository.owns(owner);
        const update = (change: (data: UserData) => UserData) =>
            this.repository.update(change, owner);
        const playback: PlayerSaveScope = {
            owns,
            save: (progress: Progress, afterLocal) => {
                const save = async () => {
                    let accepted = false;
                    await this.repository.update(
                        (data) => {
                            if (
                                !data.sources.some(
                                    (source) =>
                                        source.id === progress.item.sourceId
                                )
                            )
                                return data;
                            const next = recordProgress(data, progress);
                            accepted = next !== data;
                            return next;
                        },
                        owner,
                        progress
                    );
                    // The actual local revision must commit before the same
                    // checkpoint enters its view-owned durable outbox.
                    const saved =
                        this.repository.data.positions[progress.item.id];
                    if (
                        accepted &&
                        owns() &&
                        saved?.updated === progress.updated &&
                        (saved.revision ?? 0) === (progress.revision ?? 0)
                    )
                        await afterLocal?.();
                };
                if (!owns()) return save();
                const previous = this.checkpoints.get(progress.item.id);
                // A delayed manual retry of an older position must not erase a
                // newer failed checkpoint that still needs to be committed.
                if (
                    previous?.owns() &&
                    !newerCheckpoint(progress, previous.progress)
                )
                    return save();
                const checkpoint = { progress, owns, save };
                this.checkpoints.set(progress.item.id, checkpoint);
                return this.commit(checkpoint);
            },
        };
        return { owns, update, playback };
    }

    private commit(checkpoint: Checkpoint): Promise<void> {
        const pending = checkpoint.save();
        checkpoint.pending = pending;
        void pending.then(
            () => {
                const id = checkpoint.progress.item.id;
                if (this.checkpoints.get(id) === checkpoint)
                    this.checkpoints.delete(id);
            },
            () => {
                checkpoint.pending = undefined;
            }
        );
        return pending;
    }

    private checkpoint = async () => {
        this.player.stop();
        // stop() initiates its final scoped save synchronously. Failed writes
        // remain retryable even once that player has no item left to persist.
        try {
            for (const [id, pending] of this.checkpoints)
                if (!pending.owns()) this.checkpoints.delete(id);
            while (this.checkpoints.size)
                await Promise.all(
                    [...this.checkpoints.values()].map(
                        (entry) => entry.pending ?? this.commit(entry)
                    )
                );
        } catch {
            throw new ProfileCheckpointError();
        }
    };

    private retire = () => {
        this.player.clearDiagnostic();
        this.retireView();
    };

    activate(id: string, pin: string, signal: AbortSignal) {
        return this.repository.activateProfile(
            id,
            pin,
            signal,
            this.checkpoint,
            this.retire
        );
    }
    returnToDefault(
        verify?: () => Promise<void | boolean>,
        signal?: AbortSignal
    ) {
        return this.repository.returnToDefault(
            this.checkpoint,
            this.retire,
            verify,
            signal
        );
    }
}

function newerCheckpoint(next: Progress, previous: Progress) {
    const revision = next.revision ?? 0;
    const prior = previous.revision ?? 0;
    return (
        revision > prior ||
        (revision === prior && next.updated >= previous.updated)
    );
}
