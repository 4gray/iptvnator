import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    findParentSeries,
    tvLibraryReadOptimizations,
} from '@iptvnator/tv/data-access';
import {
    LatestRequest,
    Media,
    nextEpisode,
    previousEpisode,
    recoverSeriesContext,
    seriesForEpisode,
    watchState,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/** Runs one Next or Previous activation at a time; leaving the episode aborts it. */
function useEpisodeActivation(latest: { current: TvModel }) {
    const [activating, setActivating] = useState(false);
    const activation = useRef<AbortController>();
    const playEpisode = async (
        target: Media | undefined,
        signal?: AbortSignal
    ) => {
        if (!target || activation.current || signal?.aborted) return;
        const controller = new AbortController();
        activation.current = controller;
        setActivating(true);
        const cancel = () => controller.abort();
        signal?.addEventListener('abort', cancel, { once: true });
        try {
            // Preserve the original page/episode focus through explicit episode actions.
            return await latest.current.play(
                target,
                '',
                latest.current.playbackOrigin,
                controller.signal
            );
        } finally {
            signal?.removeEventListener('abort', cancel);
            if (activation.current === controller) {
                activation.current = undefined;
                setActivating(false);
            }
        }
    };
    return { activating, setActivating, activation, playEpisode };
}

/** Recent exact parents only. This lane never scans another source on Home. */
export function useVodSequence(tv: TvModel) {
    const lane = useRef(new LatestRequest());
    const latest = useRef(tv);
    latest.current = tv;
    const cache = useRef<{
        client: typeof tv.guideClient;
        lists: Map<string, Media[]>;
    }>({ client: undefined, lists: new Map() });
    const [revision, refresh] = useState(0);
    const [retry, setRetry] = useState(0);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const { activating, setActivating, activation, playEpisode } =
        useEpisodeActivation(latest);
    const current =
        tv.fullscreen && tv.playing?.kind === 'episode'
            ? tv.playing
            : undefined;
    const [optimize] = useState(tvLibraryReadOptimizations);
    const serverBrowsing = optimize && tv.guideClient?.serverBrowsing === true;
    // The local progress card is immediately usable. On a paired server, defer
    // optional next-episode discovery until the first bounded Home pages finish,
    // and do not fetch full season metadata just to render unfinished episodes.
    const home =
        tv.route.view === 'home' &&
        !tv.fullscreen &&
        (!serverBrowsing || !tv.busy);
    const targets = useMemo(
        () => sequenceTargets(tv, current, home, serverBrowsing),
        [
            current,
            home,
            serverBrowsing,
            tv.data.history,
            tv.data.positions,
            tv.data.activeId,
            tv.home,
            tv.data.favorites,
            tv.favoritesSync.projectionEntries,
            tv.data.favoritesMode,
            tv.selected,
        ]
    );
    const key = sequenceKey(targets);
    useLayoutEffect(() => {
        const client = tv.guideClient;
        const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
        if (cache.current.client !== client)
            cache.current = { client, lists: new Map() };
        const job = lane.current.start();
        setFailed(false);
        setBusy(false);
        if (!client || !source || (!current && !home)) return;
        const timer = setTimeout(() => {
            if (!lane.current.owns(job)) return;
            lane.current.cancel();
            setBusy(false);
            if (current) setFailed(true);
        }, 15000);
        if (
            current &&
            tv.episodes.some(
                (e) =>
                    e.id === current.id &&
                    e.sourceId === current.sourceId &&
                    e.parentId === current.parentId
            )
        ) {
            cache.current.lists.set(current.parentId!, tv.episodes);
            if (cache.current.lists.size > 12)
                cache.current.lists.delete(
                    cache.current.lists.keys().next().value!
                );
        }
        const missing = Array.from(targets).filter(
            ([id]) => !cache.current.lists.has(id)
        );
        setBusy(!!missing.length);
        // Sequential loading bounds provider pressure; duplicate parents share one request.
        void (async () => {
            for (const [id, target] of missing) {
                if (!lane.current.owns(job)) break;
                const { episode } = target;
                try {
                    let parent = target.parent;
                    if (!parent && episode.seriesTitle)
                        parent = await findParentSeries(
                            client,
                            source,
                            episode,
                            job.signal
                        );
                    if (!parent) throw Error('Exact parent unavailable');
                    const detail = await client.details(parent, job.signal);
                    const episodes = await client.episodes(detail, job.signal);
                    if (!lane.current.owns(job)) break;
                    // Require the exact current identity before accepting a successor.
                    if (
                        !episodes.some(
                            (e) =>
                                e.id === episode.id &&
                                e.sourceId === source.id &&
                                e.parentId === id
                        )
                    )
                        throw Error('Episode unavailable');
                    cache.current.lists.set(id, episodes);
                    if (cache.current.lists.size > 12)
                        cache.current.lists.delete(
                            cache.current.lists.keys().next().value!
                        );
                    refresh((n) => n + 1);
                    await tv
                        .update((data) =>
                            job.signal.aborted
                                ? data
                                : recoverSeriesContext(data, [detail])
                        )
                        .catch(() => undefined);
                } catch {
                    if (lane.current.owns(job) && current) setFailed(true);
                }
            }
        })().finally(() => {
            clearTimeout(timer);
            if (lane.current.owns(job)) setBusy(false);
        });
        return () => {
            clearTimeout(timer);
            lane.current.cancel();
        };
    }, [
        tv.guideClient,
        tv.data.activeId,
        tv.route,
        current?.id,
        home,
        key,
        retry,
    ]);
    useLayoutEffect(() => {
        setActivating(false);
        return () => {
            activation.current?.abort();
            activation.current = undefined;
        };
    }, [
        tv.guideClient,
        tv.data.activeId,
        tv.route,
        tv.fullscreen,
        tv.playing?.id,
    ]);
    const lists =
        cache.current.client === tv.guideClient
            ? cache.current.lists
            : new Map<string, Media[]>();
    const supplied =
        current && tv.episodes.some((e) => e.id === current.id)
            ? tv.episodes
            : (lists.get(current?.parentId ?? '') ?? []);
    const next = current && nextEpisode(current, supplied);
    const previous = current && previousEpisode(current, supplied);
    return {
        lists,
        revision,
        next,
        busy,
        failed,
        activating,
        retry: () => setRetry((n) => n + 1),
        previous,
        playNext: (signal?: AbortSignal) => playEpisode(next, signal),
        playPrevious: () => playEpisode(previous),
    };
}
export type VodSequence = ReturnType<typeof useVodSequence>;

function sequenceTargets(
    tv: TvModel,
    current: Media | undefined,
    home: boolean,
    serverBrowsing: boolean
) {
    const candidates = current
        ? [current]
        : home
          ? tv.data.history
                // Synced activity can complete a local episode without editing history.
                .map((entry, ordinal) => ({
                    progress: serverBrowsing
                        ? (tv.data.positions[entry.item.id] ?? entry)
                        : entry,
                    ordinal,
                }))
                .filter(
                    ({ progress }) =>
                        !serverBrowsing || watchState(progress) === 'watched'
                )
                .sort(
                    (a, b) =>
                        b.progress.updated - a.progress.updated ||
                        a.ordinal - b.ordinal
                )
                .map(({ progress }) => progress.item)
          : [];
    const parents = [...tv.home, ...tv.favoriteItems()];
    if (tv.selected) parents.push(tv.selected);
    const result = new Map<string, { episode: Media; parent?: Media }>();
    for (const episode of candidates) {
        const id = episode.parentId;
        if (
            episode.kind !== 'episode' ||
            episode.sourceId !== tv.data.activeId ||
            !id ||
            result.has(id)
        )
            continue;
        result.set(id, {
            episode,
            parent: seriesForEpisode(episode, parents),
        });
        if (result.size === 3) break;
    }
    return result;
}

function sequenceKey(targets: ReturnType<typeof sequenceTargets>) {
    // A delayed catalog can make an exact parent available without changing the episode.
    return JSON.stringify(
        Array.from(targets, ([id, { episode, parent }]) => [
            id,
            episode.id,
            episode.seriesTitle,
            parent?.id,
        ])
    );
}
