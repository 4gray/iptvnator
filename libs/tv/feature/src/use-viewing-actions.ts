import {
    savedXtreamFavoriteHints,
    scopeFavoriteSelection,
    requiresMovieViewingIdentity,
    hasRetiredViewingSource,
    FavoritesError,
} from '@iptvnator/tv/data-access';
import {
    xtreamId,
    type LatestRequest,
    type Media,
    type ProviderClient,
    type WatchAction,
    type UserData,
} from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { useRef, useState } from 'preact/hooks';
import { restoreFocus } from '@iptvnator/tv/ui';

export function useViewingActions(
    user: ReturnType<typeof useUserData>,
    provider: { current?: ProviderClient },
    adopt: (before: Media, after: Media) => void
) {
    const writes = useRef(new Map<string, Promise<boolean>>());
    const [replayRequest, setReplayRequest] = useState<AbortSignal>();
    const scope = (item: Media) =>
        scopeFavoriteSelection(item, user.repo.current?.data ?? user.data);
    const isCurrent = (item: Media, start?: UserData) =>
        !hasRetiredViewingSource(
            item,
            user.repo.current?.data ?? user.data,
            start
        );
    function ordered(item: Media, write: () => Promise<boolean>) {
        const source = (user.repo.current?.data ?? user.data).sources.find(
            (source) => source.id === item.sourceId
        );
        const id =
            source?.provider === 'xtream'
                ? (xtreamId(item.providerId) ?? item.providerId)
                : item.providerId;
        const key = JSON.stringify([item.sourceId, item.kind, id]);
        const pending = (writes.current.get(key) ?? Promise.resolve(true)).then(
            write,
            write
        );
        writes.current.set(key, pending);
        const clear = () => {
            if (writes.current.get(key) === pending) writes.current.delete(key);
        };
        void pending.then(clear, clear);
        return pending;
    }
    async function prepare(
        item: Media,
        signal = new AbortController().signal,
        start = user.repo.current?.data ?? user.data
    ) {
        const before = item;
        const client = provider.current;
        const data = user.repo.current?.data ?? user.data;
        if (hasRetiredViewingSource(item, data, start))
            throw new Error('The saved source is no longer current.');
        const required = requiresMovieViewingIdentity(item, data);
        if (required && (!client || item.sourceId !== data.activeId))
            throw new Error('Viewing identity could not be confirmed.');
        if (
            client &&
            item.sourceId === data.activeId &&
            (required ||
                (item.kind === 'movie' &&
                    item.viewingBaseId !== undefined &&
                    !item.raw.details &&
                    !savedXtreamFavoriteHints(item) &&
                    data.sources.find((source) => source.id === item.sourceId)
                        ?.provider === 'xtream'))
        )
            item = await client
                .details(item, signal)
                .catch((failure: unknown) => {
                    if (required || signal.aborted) throw failure;
                    return item;
                });
        const latest = user.repo.current?.data ?? user.data;
        const scoped = scopeFavoriteSelection(item, latest);
        if (
            hasRetiredViewingSource(scoped, latest, start) ||
            requiresMovieViewingIdentity(scoped, latest)
        )
            throw new Error('Viewing identity could not be confirmed.');
        if (item !== before && client === provider.current && !signal.aborted)
            adopt(before, scoped);
        return scoped;
    }
    function watch(
        item: Media,
        action: WatchAction,
        returnFocus?: string,
        start = user.repo.current?.data ?? user.data
    ) {
        return ordered(item, async () => {
            let resolving = true;
            try {
                const selected = await prepare(item, undefined, start);
                resolving = false;
                await user.saveWatch(selected, action, start);
                user.favoriteNotice.clearError('Retry viewing status');
                user.favoriteNotice.clearError('Retry start over');
                return true;
            } catch (failure) {
                resolving ||=
                    failure instanceof FavoritesError && failure.sourceRetired;
                user.favoriteNotice.setError(
                    resolving
                        ? 'Viewing status could not be resolved. Check the source and retry.'
                        : 'Viewing status was not saved. Free TV storage and retry.',
                    () =>
                        void watch(item, action, returnFocus, start).then(
                            (saved) => {
                                if (
                                    saved &&
                                    returnFocus &&
                                    document.activeElement === document.body
                                )
                                    restoreFocus(returnFocus, 'hero-resume');
                            }
                        ),
                    'Retry viewing status'
                );
                return false;
            }
        });
    }
    async function startOver(
        item: Media,
        lane: LatestRequest,
        launch: (item: Media) => Promise<boolean>,
        start = user.repo.current?.data ?? user.data
    ) {
        const job = lane.start();
        setReplayRequest(job.signal);
        try {
            const saved = await ordered(item, async () => {
                let resolving = true;
                try {
                    item = await prepare(item, job.signal, start);
                    if (!lane.owns(job)) return false;
                    resolving = false;
                    await user.saveWatch(item, 'reset', start);
                    return true;
                } catch (failure) {
                    resolving ||=
                        failure instanceof FavoritesError &&
                        failure.sourceRetired;
                    if (lane.owns(job))
                        user.favoriteNotice.setError(
                            resolving
                                ? 'Viewing status could not be resolved. Check the source and retry.'
                                : 'Viewing status was not saved. Free TV storage and retry.',
                            () => {
                                if (lane.owns(job))
                                    void startOver(item, lane, launch, start);
                            },
                            'Retry start over'
                        );
                    return false;
                }
            });
            return saved && lane.owns(job) && (await launch(item));
        } finally {
            setReplayRequest((current) =>
                current === job.signal ? undefined : current
            );
        }
    }
    return {
        scope,
        isCurrent,
        prepare,
        watch,
        startOver,
        replayPending: !!replayRequest && !replayRequest.aborted,
    };
}
