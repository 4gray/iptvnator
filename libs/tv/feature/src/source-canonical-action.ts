import { restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import type { SourceRequest } from './source-action-intent';
import { isCollectionView } from './navigation';
import type { NavigationOrigin } from './use-route-history';
import type { TvModel } from './use-tv';

export interface PlaybackAction {
    job: SourceRequest;
    controller: AbortController;
    inFlight: boolean;
}
interface CanonicalContext {
    latest: {
        current: {
            tv: TvModel;
            series: {
                open: (item: Media, origin?: NavigationOrigin) => Promise<void>;
            };
        };
    };
    playback: { current?: PlaybackAction };
    details: { current?: SourceRequest };
    setPending: (job?: SourceRequest) => void;
    generation: { current: number };
    start: (
        item: Media,
        intent: SourceRequest['intent'],
        origin: NavigationOrigin
    ) => void;
}
export function performCanonicalAction(
    job: SourceRequest,
    {
        latest,
        playback,
        details,
        setPending,
        generation,
        start,
    }: CanonicalContext
) {
    const current = latest.current;
    if (
        job.intent !== 'open' ||
        (job.item.kind === 'live' && isCollectionView(current.tv.route.view))
    ) {
        const owned = {
            job,
            controller: new AbortController(),
            inFlight: true,
        };
        playback.current = owned;
        setPending(job);
        void current.tv
            .play(
                job.item,
                '',
                job.intent === 'previous'
                    ? current.tv.playbackOrigin
                    : job.origin,
                owned.controller.signal,
                {
                    retry: () => {
                        if (generation.current === job.generation)
                            start(job.item, job.intent, job.origin);
                    },
                    label:
                        job.intent === 'previous' ? job.retryLabel : undefined,
                },
                job.intent === 'previous'
            )
            .then((started) => {
                if (playback.current !== owned) return;
                owned.inFlight = false;
                // A failed resolution retains ownership of its Retry notice
                // until the user retries, changes title or leaves Home.
                if (started) {
                    playback.current = undefined;
                    if (job.intent === 'previous') {
                        latest.current.tv.setSelected(job.item);
                        latest.current.tv.setFullscreen(true);
                        restoreFocus('player-previous', 'player-toggle');
                    }
                }
                setPending(undefined);
            });
    } else if (job.item.kind === 'episode') {
        details.current = job;
        void current.series.open(job.item, job.origin).finally(() => {
            if (details.current === job) details.current = undefined;
        });
    } else current.tv.open(job.item, job.origin);
}
