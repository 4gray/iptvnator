import {
    useCatalogueArtwork,
    type CatalogueArtworkCache,
} from './use-catalogue-artwork';
import { useMemo, useState } from 'preact/hooks';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import {
    asName,
    Empty,
    Poster,
    TvSelect,
    VirtualCollection,
    restoreFocus,
} from '@iptvnator/tv/ui';
import { Kind, Media, seriesForEpisode } from '@iptvnator/tv/util';
import { TvModel } from './use-tv';
export function favoritesFor(tv: TvModel, kind: Kind) {
    return tv
        .favoriteItems()
        .filter(
            (item) =>
                (tv.data.favoriteScope === 'all' ||
                    item.sourceId === tv.data.activeId) &&
                (item.kind === kind ||
                    (kind === 'series' && item.kind === 'episode'))
        );
}
const tabs = [
    ['movie', 'Movies'],
    ['series', 'Series'],
    ['live', 'TV'],
] as const;
async function saveScope(
    tv: TvModel,
    value: 'all' | 'current',
    cancel: () => void
) {
    cancel();
    const picker = document.querySelector<HTMLElement>(
        '[data-focus="favorite-sources"]'
    );
    try {
        await tv.update((data) => ({ ...data, favoriteScope: value }));
        tv.clearError('Retry favorite filter');
        document.querySelector('main')?.scrollTo(0, 0);
        restoreFocus(
            'favorite-sources',
            '',
            undefined,
            () =>
                !!picker?.isConnected &&
                document.activeElement === document.body &&
                !document.querySelector('[data-tv-modal]')
        );
    } catch {
        tv.setError(
            'Favorite filter was not saved. Free TV storage and retry.',
            () => void saveScope(tv, value, cancel),
            'Retry favorite filter'
        );
    }
}
export function FavoriteSources({
    tv,
    cancel,
}: {
    tv: TvModel;
    cancel: () => void;
}) {
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    return (
        <TvSelect
            label="Favorite sources"
            focusKey="favorite-sources"
            value={tv.data.favoriteScope}
            options={[
                { value: 'all', label: 'All playlists' },
                {
                    value: 'current',
                    label: `Current · ${asName(source?.name) ?? 'No playlist selected'}`,
                },
            ]}
            onChange={(value) =>
                void saveScope(tv, value as 'all' | 'current', cancel)
            }
        />
    );
}
export function Favorites({
    tv,
    actions,
    artworkCache,
}: {
    tv: TvModel;
    actions: { open: (item: Media) => void; leave: () => void };
    artworkCache: CatalogueArtworkCache;
}) {
    const kind = tv.route.kind;
    const all = tv.favoriteItems();
    const grouped = useMemo(() => {
        const result: Record<'movie' | 'series' | 'live', Media[]> = {
            movie: [],
            series: [],
            live: [],
        };
        for (const item of all) {
            if (
                tv.data.favoriteScope !== 'all' &&
                item.sourceId !== tv.data.activeId
            )
                continue;
            result[item.kind === 'episode' ? 'series' : item.kind].push(item);
        }
        return result;
    }, [all, tv.data.favoriteScope, tv.data.activeId]);
    const items = grouped[kind === 'episode' ? 'series' : kind];
    const windowKey = `${tv.data.favoriteScope === 'current' ? tv.data.activeId : 'all'}:${kind}`;
    const [range, setRange] = useState({ key: '', start: 0, end: 0 });
    const anchor = Math.max(
        0,
        items.findIndex((item) => item.id === tv.restoreKey) - 14
    );
    const visible =
        range.key === windowKey
            ? items.slice(range.start, range.end)
            : items.slice(anchor, anchor + 60);
    const parents = [...tv.home, ...all];
    const target = (item: Media) => seriesForEpisode(item, parents) ?? item;
    const artwork = useCatalogueArtwork(tv, visible.map(target), artworkCache);
    return (
        <>
            <div class="favorite-types" role="group" aria-label="Favorite type">
                {tabs.map(([value, label]) => (
                    <button
                        data-focus={`favorites:${value}`}
                        aria-pressed={kind === value}
                        disabled={kind !== value && !grouped[value].length}
                        onClick={() => {
                            actions.leave();
                            tv.setRoute({ ...tv.route, kind: value, page: 0 });
                            document.querySelector('main')?.scrollTo(0, 0);
                        }}
                    >
                        {label} <span>{grouped[value].length}</span>
                    </button>
                ))}
            </div>
            <VirtualCollection
                key={windowKey}
                items={items}
                layout={kind === 'live' ? 'stations' : 'posters'}
                restoreKey={tv.restoreKey}
                restoreScroll={tv.restoreScroll}
                onWindow={(start, end) =>
                    setRange((previous) =>
                        previous.key === windowKey &&
                        previous.start === start &&
                        previous.end === end
                            ? previous
                            : { key: windowKey, start, end }
                    )
                }
                render={(item) => (
                    <Poster
                        item={{
                            ...item,
                            poster: artwork.displayPoster(
                                target(item),
                                storedMediaPoster(
                                    item,
                                    tv.data.sources.find(
                                        (s) => s.id === item.sourceId
                                    ),
                                    parents
                                )
                            ),
                        }}
                        onArtworkFailure={(url) =>
                            artwork.failed(target(item), url)
                        }
                        open={() => actions.open(item)}
                        sourceName={
                            tv.data.sources.find(
                                (source) => source.id === item.sourceId
                            )?.name ?? 'Source unavailable'
                        }
                        saved
                    />
                )}
            />
            {!items.length && tv.favoritesSync.busy ? (
                <Empty>
                    <p role="status">Loading favorites…</p>
                </Empty>
            ) : !items.length ? (
                <Empty>
                    {tv.data.favoriteScope === 'current' ? (
                        <>
                            <p>No favorites in this playlist.</p>
                            <button
                                onClick={() =>
                                    void saveScope(tv, 'all', actions.leave)
                                }
                            >
                                Show all playlists
                            </button>
                        </>
                    ) : kind === 'live' ? (
                        'Save a channel to see it here.'
                    ) : kind === 'series' ? (
                        'Save a series or episode to see it here.'
                    ) : (
                        'Save a movie to see it here.'
                    )}
                </Empty>
            ) : null}
        </>
    );
}
