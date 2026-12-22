import type { Progress } from '@iptvnator/tv/util';

/** A playback session captures its viewing-state destination before starting. */
export interface PlayerSaveScope {
    owns(): boolean;
    save(progress: Progress, afterLocal?: () => Promise<void>): Promise<void>;
}

export function savePlaybackCheckpoint(
    progress: Progress,
    scope: PlayerSaveScope | undefined,
    fallback: (progress: Progress) => Promise<void>,
    report: (
        message: string,
        retry: () => Promise<void>,
        progress: Progress
    ) => void
) {
    if (scope && !scope.owns()) return;
    const save = () => (scope ? scope.save(progress) : fallback(progress));
    save().catch(() => {
        if (scope && !scope.owns()) return;
        report(
            'Viewing progress could not be saved. Free TV storage and retry.',
            () =>
                scope && !scope.owns()
                    ? Promise.reject(new Error('Playback profile changed.'))
                    : save(),
            progress
        );
    });
}
