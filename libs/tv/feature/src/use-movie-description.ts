import { tvStorageKey } from '@iptvnator/tv/util';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    LatestRequest,
    type Media,
    type ProviderClient,
} from '@iptvnator/tv/util';
import type { Route } from './navigation';

const MAX_DESCRIPTIONS = 48;
const TTL = 10 * 60_000;
const DESCRIPTION_SWITCH = 'iptvnator.tv.disableMovieDescriptionCache';

export function movieDescriptionOptimizationEnabled() {
    try {
        return (
            window.localStorage.getItem(tvStorageKey(DESCRIPTION_SWITCH)) !==
            '1'
        );
    } catch {
        return true;
    }
}
type Entry = { description: string; until: number };
const itemKey = (item: Media) =>
    JSON.stringify([item.sourceId, item.kind, item.providerId, item.id]);

function selectedMovie(route: Route, sourceId: string) {
    return route.view === 'detail' &&
        route.item?.kind === 'movie' &&
        route.item.sourceId === sourceId
        ? route.item
        : undefined;
}

/** Movie text is independent of catalogue/episode/artwork requests and playback. */
export function useMovieDescription(
    route: Route,
    provider: { current?: ProviderClient },
    ready: number,
    sourceId: string,
    setSelected: (item: Media) => void,
    owner?: AbortSignal
) {
    const cache = useRef({
        client: provider.current,
        ready,
        sourceId,
        owner,
        entries: new Map<string, Entry>(),
    });
    const lane = useRef(new LatestRequest());
    const [attempt, retry] = useState(0);
    const [state, setState] = useState({
        key: '',
        loading: false,
        failed: false,
    });
    const selected = selectedMovie(route, sourceId);
    const key = selected ? itemKey(selected) : '';
    const latest = useRef({ key, ready, sourceId, owner });
    latest.current = { key, ready, sourceId, owner };
    if (!sameScope(cache.current, provider.current, ready, sourceId, owner))
        cache.current = {
            client: provider.current,
            ready,
            sourceId,
            owner,
            entries: new Map(),
        };
    const entries = cache.current.entries;
    const current = entries.get(key);
    const description =
        current && current.until > Date.now() ? current.description : undefined;
    useLayoutEffect(() => {
        const job = lane.current.start();
        const client = provider.current;
        if (!selected || !ready || !client || owner?.aborted) {
            setState({ key: '', loading: false, failed: false });
            return;
        }
        const owns = () =>
            lane.current.owns(job) &&
            !owner?.aborted &&
            provider.current === client &&
            !job.signal.aborted &&
            latest.current.key === key &&
            latest.current.owner === owner &&
            latest.current.ready === ready &&
            latest.current.sourceId === sourceId &&
            cache.current.entries === entries;
        if (description && !selected.description)
            setSelected({ ...selected, description });
        // Even a cached plot can be followed by a new provider TMDB identity.
        setState({ key, loading: true, failed: false });
        // Explicitly isolated exact title lookup; no route-query debounce.
        void client
            .details(selected, job.signal)
            .then((detail) => {
                if (!owns()) return;
                if (itemKey(detail) !== key)
                    throw Error('Mismatched movie detail');
                const value = [
                    detail.description,
                    description,
                    selected.description,
                ]
                    .find(
                        (entry): entry is string =>
                            typeof entry === 'string' && !!entry.trim()
                    )
                    ?.slice(0, 8192);
                if (value) {
                    entries.delete(key);
                    entries.set(key, {
                        description: value,
                        until: Date.now() + TTL,
                    });
                    if (entries.size > MAX_DESCRIPTIONS) {
                        const first = entries.keys().next().value;
                        if (first !== undefined) entries.delete(first);
                    }
                }
                setSelected({ ...detail, description: value });
                setState({ key, loading: false, failed: false });
            })
            .catch(() => {
                if (owns()) setState({ key, loading: false, failed: true });
            });
        const cancel = () => lane.current.cancel();
        owner?.addEventListener('abort', cancel);
        return () => {
            owner?.removeEventListener('abort', cancel);
            cancel();
        };
    }, [key, ready, sourceId, owner, attempt]);
    const scoped = state.key === key && !owner?.aborted;
    const movieDetailsPending =
        !!selected &&
        !!ready &&
        !!provider.current &&
        !owner?.aborted &&
        (!scoped || state.loading);
    return {
        movieDetailsPending,
        descriptionLoading:
            movieDetailsPending && !selected?.description && !description,
        descriptionFailed: !!selected && scoped && state.failed,
        retryDescription: () => retry((n) => n + 1),
    };
}

function sameScope(
    cache: {
        client?: ProviderClient;
        ready: number;
        sourceId: string;
        owner?: AbortSignal;
    },
    client: ProviderClient | undefined,
    ready: number,
    sourceId: string,
    owner?: AbortSignal
) {
    return (
        cache.client === client &&
        cache.ready === ready &&
        cache.sourceId === sourceId &&
        cache.owner === owner
    );
}
