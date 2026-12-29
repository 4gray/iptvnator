import {
    useCatalogueArtwork,
    type CatalogueArtworkCache,
} from './use-catalogue-artwork';
import { Empty, restoreFocus } from '@iptvnator/tv/ui';
import { seriesForEpisode, type Media } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';
import { ViewingCard } from './viewing-card';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';

const PAGE_SIZE = 24;
export function History({
    tv,
    actions,
    artworkCache,
}: {
    tv: TvModel;
    artworkCache: CatalogueArtworkCache;
    actions: {
        open: (item: Media) => void;
        play: (item: Media) => void;
        leave: () => void;
    };
}) {
    const entries = useMemo(
        () => [...tv.historySync.entries].sort((a, b) => b.updated - a.updated),
        [tv.historySync.entries]
    );
    const pages = Math.ceil(entries.length / PAGE_SIZE);
    const played = useRef<string>();
    if (tv.fullscreen && tv.playing) played.current = tv.playing.id;
    const returnFocus =
        !tv.fullscreen && played.current
            ? `history:${played.current}`
            : tv.restoreKey;
    const returnIndex = entries.findIndex(
        (p) =>
            returnFocus === `history:${p.item.id}` ||
            returnFocus === `history:details:${p.item.id}`
    );
    // Playback moves a title to the newest page; restore that title there.
    const page =
        returnIndex >= 0
            ? Math.floor(returnIndex / PAGE_SIZE)
            : Math.max(0, Math.min(tv.route.page, pages - 1));
    const parents = [...tv.home, ...tv.favoriteItems()];
    const target = (item: Media) => seriesForEpisode(item, parents) ?? item;
    const artwork = useCatalogueArtwork(
        tv,
        entries
            .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
            .map((p) => target(p.item)),
        artworkCache
    );
    useLayoutEffect(() => {
        if (tv.fullscreen || !returnFocus) return;
        const fromPlayback = !!played.current;
        played.current = undefined;
        if (page !== tv.route.page) tv.setRoute({ ...tv.route, page });
        if (fromPlayback) restoreFocus(returnFocus, 'nav:history', 0);
    }, [tv.fullscreen, returnFocus, page]);
    const changePage = (next: number) => {
        actions.leave();
        tv.setRoute({ ...tv.route, page: next });
        restoreFocus(
            `history:${entries[next * PAGE_SIZE].item.id}`,
            'nav:history',
            0
        );
    };
    if (!entries.length && tv.historySync.busy)
        return (
            <Empty>
                <p role="status">Loading history…</p>
            </Empty>
        );
    if (!entries.length)
        return (
            <Empty>
                {tv.historySync.enabled && tv.historySync.error ? (
                    <p role="status">
                        Server history unavailable. History on this TV is
                        preserved.
                    </p>
                ) : null}
                <p>Your viewing history is empty.</p>
                <button class="primary" onClick={() => tv.navigate('movies')}>
                    Browse movies
                </button>
            </Empty>
        );
    return (
        <>
            <p class="muted">
                Recently played across all sources, including watched titles.
                {tv.historySync.enabled
                    ? ' Includes recently viewed on the server and retained TV history.'
                    : ''}
            </p>
            {tv.historySync.enabled && tv.historySync.error ? (
                <p role="status">
                    Server history unavailable. History on this TV is preserved.
                </p>
            ) : null}
            <div class="poster-grid history-list">
                {entries
                    .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
                    .map((p) => {
                        const remoteOnly = !tv.data.history.some(
                            (local) => local.item.id === p.item.id
                        );
                        const position = remoteOnly
                            ? tv.data.positions[p.item.id]
                            : undefined;
                        return (
                            <ViewingCard
                                key={p.item.id}
                                tv={tv}
                                historyOnly={remoteOnly && !position}
                                serverHistory={
                                    tv.historySync.mode === 'write' &&
                                    tv.historySync.serverHas(p.item)
                                }
                                progress={
                                    position ? { ...position, item: p.item } : p
                                }
                                poster={
                                    p.item.poster
                                        ? undefined
                                        : artwork(target(p.item)).poster
                                }
                                date={p.updated}
                                focusKey={`history:${p.item.id}`}
                                actions={actions}
                            />
                        );
                    })}
            </div>
            {pages > 1 ? (
                <div class="pager" aria-label="History pages">
                    <button
                        disabled={page === 0}
                        onClick={() => changePage(page - 1)}
                    >
                        Previous page
                    </button>
                    <span>
                        {page + 1} / {pages}
                    </span>
                    <button
                        disabled={page + 1 === pages}
                        onClick={() => changePage(page + 1)}
                    >
                        Next page
                    </button>
                </div>
            ) : null}
        </>
    );
}
