import type { Progress, UserData } from './models';

/** Recent history is bounded; unfinished playback positions are retained independently. */
export function recordProgress(data: UserData, progress: Progress): UserData {
    const previous =
        data.positions[progress.item.id] ??
        data.history.find((p) => p.item.id === progress.item.id);
    const previousRevision = previous?.revision ?? 0;
    const revision = progress.revision ?? 0;
    if (
        previous &&
        (previousRevision > revision ||
            (previousRevision === revision &&
                (previous.updated > progress.updated ||
                    (previousRevision === 0 &&
                        previous.watchedUpdated !== undefined &&
                        previous.watchedUpdated >= progress.updated))))
    )
        return data;
    return {
        ...data,
        history: [
            progress,
            ...data.history.filter((h) => h.item.id !== progress.item.id),
        ].slice(0, 200),
        positions: { ...data.positions, [progress.item.id]: progress },
    };
}
