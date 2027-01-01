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
    // This is a confirmed native capture, not an old manual decision. Keep
    // the original time through asynchronous saves, retries and retirement.
    const checkpoint = {
        ...progress,
        activityLocalModifiedAt: progress.updated,
    };
    const save = () => (scope ? scope.save(checkpoint) : fallback(checkpoint));
    save().catch(() => {
        if (scope && !scope.owns()) return;
        report(
            'Viewing progress could not be saved. Free TV storage and retry.',
            () =>
                scope && !scope.owns()
                    ? Promise.reject(new Error('Playback profile changed.'))
                    : save(),
            checkpoint
        );
    });
}
