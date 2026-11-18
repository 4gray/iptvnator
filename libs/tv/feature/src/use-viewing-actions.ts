import {
    savedXtreamFavoriteHints,
    scopeFavoriteSelection,
} from '@iptvnator/tv/data-access';
import type {
    LatestRequest,
    Media,
    ProviderClient,
    WatchAction,
} from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

export function useViewingActions(
    user: ReturnType<typeof useUserData>,
    provider: { current?: ProviderClient },
    report: (message: string, retry?: () => void, label?: string) => void
) {
    async function prepare(item: Media, signal = new AbortController().signal) {
        const data = user.repo.current?.data ?? user.data;
        if (
            provider.current &&
            item.sourceId === data.activeId &&
            item.kind === 'movie' &&
            (item.viewingBaseId !== undefined ||
                data.positions[item.id] ||
                data.history.some(({ item: saved }) => saved.id === item.id) ||
                data.favorites.some((saved) => saved.id === item.id)) &&
            !item.raw.details &&
            !savedXtreamFavoriteHints(item) &&
            data.sources.find((source) => source.id === item.sourceId)
                ?.provider === 'xtream'
        )
            item = await provider.current
                .details(item, signal)
                .catch((failure: unknown) => {
                    if (signal.aborted) throw failure;
                    return item;
                });
        return scopeFavoriteSelection(
            item,
            user.repo.current?.data ?? user.data
        );
    }
    async function watch(
        item: Media,
        action: WatchAction,
        returnFocus?: string
    ) {
        try {
            return await user.watch(await prepare(item), action, returnFocus);
        } catch {
            report(
                'Viewing status could not be resolved. Check the source and retry.',
                () => void watch(item, action, returnFocus),
                'Retry viewing status'
            );
            return false;
        }
    }
    async function startOver(
        item: Media,
        lane: LatestRequest,
        launch: (item: Media) => Promise<boolean>
    ) {
        const job = lane.start();
        let resolving = true;
        try {
            item = await prepare(item, job.signal);
            if (!lane.owns(job)) return false;
            resolving = false;
            await user.saveWatch(item, 'reset');
        } catch {
            if (lane.owns(job))
                report(
                    resolving
                        ? 'Viewing status could not be resolved. Check the source and retry.'
                        : 'Viewing status was not saved. Free TV storage and retry.',
                    () => {
                        if (lane.owns(job)) void startOver(item, lane, launch);
                    },
                    'Retry start over'
                );
            return false;
        }
        return lane.owns(job) && launch(item);
    }
    return { prepare, watch, startOver };
}
