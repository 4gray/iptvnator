import type { Media, LatestRequest } from '@iptvnator/tv/util';
import type { NavigationOrigin } from './use-route-history';

export function createStartOver(options: {
    owns: () => boolean;
    lane: LatestRequest;
    origin: () => NavigationOrigin;
    save: (item: Media) => Promise<void>;
    play: (item: Media, origin: NavigationOrigin) => Promise<boolean>;
    setPending: (
        signal:
            | AbortSignal
            | undefined
            | ((current?: AbortSignal) => AbortSignal | undefined)
    ) => void;
    setError: (message: string, retry?: () => void, label?: string) => void;
}) {
    return async function startOver(item: Media, origin = options.origin()) {
        if (!options.owns()) return false;
        const job = options.lane.start();
        options.setPending(job.signal);
        const owns = () => options.owns() && options.lane.owns(job);
        try {
            await options.save(item);
            return owns() && (await options.play(item, origin));
        } catch {
            if (owns())
                options.setError(
                    'Viewing status was not saved. Free TV storage and retry.',
                    () => {
                        if (owns()) void startOver(item, origin);
                    },
                    'Retry start over'
                );
            return false;
        } finally {
            options.setPending((current) =>
                current === job.signal ? undefined : current
            );
        }
    };
}
