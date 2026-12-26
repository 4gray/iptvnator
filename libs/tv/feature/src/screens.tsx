import { TvSearchField } from './tv-search-field';
import { CategoryPicker } from './category-picker';
import { RecentChannels } from './recent-channels';
import type { HomeFeature } from './use-home-feature';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import { CatalogOrder, CatalogSortNotice } from './catalog-order';
import {
    Empty,
    HorizontalRail,
    TvSelect,
    Hero,
    VirtualCollection,
    Poster,
} from '@iptvnator/tv/ui';
import { mediaTitle, Media } from '@iptvnator/tv/util';
import { TvModel } from './use-tv';
import { ViewingCard } from './viewing-card';
import { useHomeFocus } from './use-home-focus';
/** Home rails after Continue watching and Recent channels, in order. */
export function homeRails(
    tv: TvModel,
    favorites = tv.favoriteItems()
): [string, string, Media[]][] {
    const catalogSource =
        tv.data.sources.find((s) => s.id === tv.data.activeId)?.name ??
        'Selected source';
    return [
        [
            'favorite-channels',
            'Favorite channels',
            favorites.filter((m) => m.kind === 'live').slice(0, 8),
        ],
        [
            'saved-movies',
            'Saved films',
            favorites
                .filter((m) => m.kind === 'movie')
                .slice(-12)
                .reverse(),
        ],
        [
            'saved-series',
            'Saved series',
            favorites
                .filter((m) => m.kind === 'series' || m.kind === 'episode')
                .slice(-12)
                .reverse(),
        ],
        [
            'catalog-movies',
            `Films · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'movie'),
        ],
        [
            'catalog-series',
            `Series · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'series'),
        ],
        [
            'catalog-live',
            `On television · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'live'),
        ],
    ];
}
export function Home({
    tv,
    feature,
    actions,
    detailsBusy,
    artwork,
}: {
    tv: TvModel;
    feature: HomeFeature;
    actions: {
        open: (item: Media) => void;
        play: (item: Media) => void;
        leave: () => void;
    };
    detailsBusy: boolean;
    artwork: (item: Media) => string | undefined;
}) {
    const sourceName = (item: Media) =>
        tv.data.sources.find((s) => s.id === item.sourceId)?.name ??
        'Source unavailable';
    const history = feature.history;
    const rows = useHomeFocus({
        id: feature.id,
        select: feature.select,
        leave: actions.leave,
    });
    const favorites = tv.favoriteItems();
    const rails = homeRails(tv, favorites);
    const parents = [...tv.home, ...favorites];
    return (
        <>
            <Hero
                item={feature.item}
                progress={feature.progress}
                play={actions.play}
                open={actions.open}
                sourceName={feature.item ? sourceName(feature.item) : undefined}
                detailsBusy={detailsBusy}
                compact={tv.data.layout === 'shelf'}
            />
            <div class="home-rows" ref={rows}>
                {history.length ? (
                    <section>
                        <h2>Continue watching</h2>
                        <HorizontalRail label="Continue watching">
                            <div class="rail" data-tv-horizontal>
                                {history.map((p) => (
                                    <ViewingCard
                                        key={p.item.id}
                                        tv={tv}
                                        progress={p}
                                        poster={
                                            storedMediaPoster(
                                                p.item,
                                                tv.data.sources.find(
                                                    (s) =>
                                                        s.id === p.item.sourceId
                                                ),
                                                parents
                                            ) || artwork(p.item)
                                        }
                                        actions={actions}
                                    />
                                ))}
                            </div>
                        </HorizontalRail>
                    </section>
                ) : null}
                <RecentChannels
                    data={tv.data}
                    play={actions.play}
                    artwork={artwork}
                />
                {rails
                    .filter(([, , list]) => list.length)
                    .map(([railId, title, list]) => (
                        <section key={railId}>
                            <h2>{title}</h2>
                            <HorizontalRail label={title}>
                                <div class="rail" data-tv-horizontal>
                                    {list.map((item) => (
                                        <Poster
                                            key={item.id}
                                            focusKey={JSON.stringify([
                                                'home',
                                                railId,
                                                item.id,
                                            ])}
                                            item={{
                                                ...item,
                                                title: mediaTitle(item),
                                                poster:
                                                    storedMediaPoster(
                                                        item,
                                                        tv.data.sources.find(
                                                            (s) =>
                                                                s.id ===
                                                                item.sourceId
                                                        ),
                                                        parents
                                                    ) || artwork(item),
                                            }}
                                            open={() => actions.open(item)}
                                            sourceName={sourceName(item)}
                                        />
                                    ))}
                                </div>
                            </HorizontalRail>
                        </section>
                    ))}
                {!history.length &&
                !favorites.length &&
                !tv.home.length &&
                !tv.busy ? (
                    <Empty>
                        {tv.data.sources.length ? (
                            <>
                                <p>
                                    Watch a title or save a favorite to see it
                                    here, across all your sources.
                                </p>
                                <button
                                    class="primary"
                                    onClick={() => tv.navigate('movies')}
                                >
                                    Browse movies
                                </button>
                            </>
                        ) : (
                            <>
                                <h2>Your screen, your sources.</h2>
                                <button
                                    class="primary"
                                    onClick={() => tv.navigate('sources')}
                                >
                                    Add your first source
                                </button>
                            </>
                        )}
                    </Empty>
                ) : null}
            </div>
        </>
    );
}
export function CatalogScreen({ tv }: { tv: TvModel }) {
    const r = tv.route;
    const list = tv.catalog.items;
    return (
        <>
            <div class="catalog-filters">
                <TvSearchField
                    tv={tv}
                    label="Search this source"
                    placeholder={
                        r.view === 'movies'
                            ? 'Search movies'
                            : r.view === 'series'
                              ? 'Search series'
                              : 'Search this source'
                    }
                    focusKey="catalog-search"
                    className="catalog-search"
                />
                {r.view === 'search' ? (
                    <label>
                        <span class="filter-label">Content</span>
                        <TvSelect
                            label="Content type"
                            value={r.kind}
                            options={[
                                { value: 'movie', label: 'Movies' },
                                { value: 'series', label: 'Series' },
                                { value: 'live', label: 'Live TV' },
                            ]}
                            onChange={(value) =>
                                tv.setRoute({
                                    ...r,
                                    kind: value as typeof r.kind,
                                    page: 0,
                                    category: '',
                                })
                            }
                        />
                    </label>
                ) : null}
                <CategoryPicker
                    key={JSON.stringify([
                        tv.data.activeId,
                        tv.categorySelection.scope,
                        r.kind,
                    ])}
                    selection={tv.categorySelection}
                    client={tv.guideClient}
                    m3u={
                        tv.data.sources.find((s) => s.id === tv.data.activeId)
                            ?.provider === 'm3u'
                    }
                    kind={r.kind}
                    browse={{
                        current: r.category,
                        categories: tv.catalog.categories,
                        choose: (value) =>
                            tv.setRoute({ ...r, category: value, page: 0 }),
                    }}
                />
                {r.kind === 'movie' || r.kind === 'series' ? (
                    <CatalogOrder tv={tv} kind={r.kind} />
                ) : null}
            </div>
            <CatalogSortNotice tv={tv} />
            <VirtualCollection
                key={tv.catalogKey}
                layout={r.kind === 'live' ? 'stations' : 'posters'}
                widePosterColumns={7}
                items={list}
                more={tv.hasMore}
                busy={tv.catalogBusy}
                error={tv.catalogError}
                loadMore={tv.loadMore}
                restoreKey={tv.restoreKey}
                restoreScroll={tv.restoreScroll}
                render={(item) => (
                    <Poster
                        item={item}
                        open={tv.open}
                        // Stalker lists series among films: those keep the badge.
                        plain={r.view !== 'search' && item.kind === r.kind}
                    />
                )}
            />
            {!tv.busy && !list.length ? (
                <Empty>
                    {r.view === 'search' && !r.query.trim()
                        ? 'Enter a title to search.'
                        : 'No titles in this category. Try another category or search.'}
                </Empty>
            ) : null}
        </>
    );
}
