import { useEffect, useRef } from 'preact/hooks';
import {
    FavoriteHydrationQueue,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import type { LatestRequest, UserData } from '@iptvnator/tv/util';
import { favoriteRefreshScope } from './favorites-network';
import type { refreshSources } from './favorites-refresh';
type Refresh = Awaited<ReturnType<typeof refreshSources>>;

export function useFavoritesRefresh(
    ready: boolean,
    playing: boolean,
    data: UserData,
    run: () => Promise<void>,
    lane: { current: LatestRequest },
    repo: UserDataRepository,
    setStatus: (status: string) => void
) {
    const queue = useRef(new FavoriteHydrationQueue());
    const summary = useRef<{
        scope: string;
        refresh: Refresh;
        skipped: number;
    }>();
    const availability = useRef<{
        scope: string;
        failures: Map<string, string>;
    }>();
    const latest = useRef(run);
    latest.current = run;
    useEffect(() => {
        const current = repo.data;
        queue.current.setScope(favoriteRefreshScope(current));
        if (
            !ready ||
            playing ||
            !current.library ||
            current.favoritesMode !== 'shared'
        )
            queue.current.cancel();
        if (playing || !current.library) lane.current.cancel();
    }, [
        ready,
        playing,
        data.favoritesMode,
        data.favoritesConsent,
        data.library?.instanceId,
        data.library?.url,
        data.library?.token,
        data.backend,
        data.backendToken,
    ]);
    useEffect(
        () => () => {
            lane.current.cancel();
            queue.current.cancel();
        },
        []
    );
    useEffect(() => {
        if (!ready || data.favoritesMode !== 'shared' || !data.library) return;
        const visible = () => {
            if (document.visibilityState !== 'hidden') void latest.current();
        };
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        visible();
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
        };
    }, [
        ready,
        data.favoritesMode,
        data.library?.instanceId,
        data.library?.url,
        data.library?.token,
    ]);
    return {
        begin: () => {
            summary.current = undefined;
        },
        hydrate: async (
            start: UserData,
            refresh: Refresh,
            skipped: number,
            manual: boolean,
            delivered: boolean
        ) => {
            const scope = favoriteRefreshScope(start);
            if (scope !== favoriteRefreshScope(repo.data)) return;
            if (delivered) {
                summary.current = { scope, refresh, skipped };
                setStatus(
                    refresh.summary(
                        skipped,
                        availability.current?.scope === scope
                            ? availability.current.failures
                            : undefined
                    )
                );
            }
            await queue.current.run(
                scope,
                async (signal, force) => {
                    const failures = await refresh
                        .hydrate(signal, force)
                        .catch((failure: unknown) => {
                            if (signal.aborted) return undefined;
                            throw failure;
                        });
                    if (
                        !failures ||
                        signal.aborted ||
                        scope !== favoriteRefreshScope(repo.data)
                    )
                        return;
                    availability.current = { scope, failures };
                    const current = summary.current;
                    if (current?.scope === scope)
                        setStatus(
                            current.refresh.summary(current.skipped, failures)
                        );
                },
                manual
            );
        },
    };
}
