import { TvSearchField } from './tv-search-field';
import { CategoryPicker } from './category-picker';
import {
    ChannelLogo,
    Empty,
    VirtualCollection,
    tvDisplayTitle,
    asName,
} from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';
import { categoryKey, useLiveBrowse } from './use-live-browse';
type Browse = ReturnType<typeof useLiveBrowse>;
function Categories({
    tv,
    browse,
    error = true,
}: {
    tv: TvModel;
    browse: Browse;
    error?: boolean;
}) {
    return (
        <>
            <VirtualCollection
                layout="channels"
                items={browse.categories}
                restoreKey={categoryKey(tv.route.category)}
                restoreScroll={browse.categoryScroll}
                render={(category) => (
                    <button
                        class="live-category"
                        data-focus={category.id}
                        aria-pressed={category.categoryId === tv.route.category}
                        onClick={() => browse.choose(category.categoryId)}
                    >
                        <strong>
                            {category.categoryId
                                ? asName(category.name)
                                : category.name}
                        </strong>
                        <span aria-hidden="true">→</span>
                    </button>
                )}
            />
            {error && tv.catalogError ? (
                <div role="alert" class="load-more-status">
                    {tv.catalogError}{' '}
                    <button onClick={tv.loadMore}>Retry loading</button>
                </div>
            ) : null}
        </>
    );
}
/** One source fills the page, so only the drawer repeats its name on rows. */
function ChannelStatus({
    tv,
    item,
    source,
}: {
    tv: TvModel;
    item: Media;
    source: boolean;
}) {
    if (tv.playing?.id === item.id)
        return (
            <small>
                {tv.player.current?.hasConfirmedPlayback
                    ? '● Playing'
                    : 'Starting / paused'}
            </small>
        );
    if (!source) return null;
    return (
        <small>
            {asName(
                tv.data.sources.find((entry) => entry.id === item.sourceId)
                    ?.name
            ) ?? 'Source unavailable'}
        </small>
    );
}
function Channels({
    tv,
    browse,
    items,
    pinned,
    source = false,
}: {
    tv: TvModel;
    browse: Browse;
    items: Media[];
    pinned?: Media;
    source?: boolean;
}) {
    return (
        <>
            <VirtualCollection
                layout="channels"
                items={items}
                more={tv.hasMore}
                busy={tv.catalogBusy}
                error={tv.catalogError}
                loadMore={tv.loadMore}
                restoreKey={browse.channelKey}
                restoreScroll={browse.channelScroll}
                render={(item, n) => (
                    <button
                        class={`channel ${tv.playing?.id === item.id && tv.player.current?.hasConfirmedPlayback ? 'is-playing' : ''}`}
                        data-focus={item.id}
                        aria-pressed={tv.selected?.id === item.id}
                        onFocus={() => tv.setSelected(item)}
                        onClick={() => {
                            tv.setSelected(item);
                            void tv.play(item);
                        }}
                    >
                        <span class="channel-number">
                            {item === pinned
                                ? '●'
                                : String(n + 1 - (pinned ? 1 : 0)).padStart(
                                      2,
                                      '0'
                                  )}
                        </span>
                        <ChannelLogo src={item.poster} />
                        <span>
                            <strong>{tvDisplayTitle(item.title)}</strong>
                            <ChannelStatus
                                tv={tv}
                                item={item}
                                source={source}
                            />
                        </span>
                    </button>
                )}
            />
            {!tv.busy && !tv.catalogError && !items.length ? (
                <Empty>
                    {tv.route.query.trim()
                        ? 'No matching channels.'
                        : 'No channels in this category.'}
                </Empty>
            ) : null}
        </>
    );
}
function ChannelSearch({ tv }: { tv: TvModel }) {
    return (
        <TvSearchField
            tv={tv}
            label="Search channels"
            focusKey="live-search"
            className="channel-search"
        />
    );
}
export function LiveChannels({
    tv,
    browse,
    overlay = false,
}: {
    tv: TvModel;
    overlay?: boolean;
    browse: Browse;
}) {
    const pinned =
        tv.playing &&
        !tv.route.query.trim() &&
        tv.route.category === tv.playingCategory &&
        !tv.catalog.items.some((item) => item.id === tv.playing?.id)
            ? tv.playing
            : undefined;
    const items = pinned ? [pinned, ...tv.catalog.items] : tv.catalog.items;
    if (!overlay)
        return (
            <div class="live-browse">
                <section class="category-pane" aria-label="Channel categories">
                    <div class="channel-pane-header">
                        <h2>Categories</h2>
                        <CategoryPicker
                            key={JSON.stringify([
                                tv.data.activeId,
                                tv.categorySelection.scope,
                            ])}
                            selection={tv.categorySelection}
                            client={tv.guideClient}
                            kind="live"
                            m3u={
                                tv.data.sources.find(
                                    (s) => s.id === tv.data.activeId
                                )?.provider === 'm3u'
                            }
                        />
                    </div>
                    <div class="category-list">
                        <Categories tv={tv} browse={browse} error={false} />
                    </div>
                </section>
                <section
                    class="channel-pane"
                    aria-label="Channels"
                    onKeyDown={(event) => {
                        // Left returns to the open category, not the nearest row.
                        if (
                            (event.target as HTMLElement).closest('input') ||
                            (event.key !== 'ArrowLeft' && event.keyCode !== 37)
                        )
                            return;
                        event.preventDefault();
                        event.stopPropagation();
                        browse.back();
                    }}
                >
                    <div class="channel-pane-header">
                        <h2>
                            {tv.route.category
                                ? asName(browse.categoryName)
                                : browse.categoryName}
                        </h2>
                        <ChannelSearch tv={tv} />
                    </div>
                    <div class="channels" key={tv.catalogKey}>
                        <Channels
                            tv={tv}
                            browse={browse}
                            items={items}
                            pinned={pinned}
                        />
                    </div>
                </section>
            </div>
        );
    return (
        <section
            class="channel-pane"
            aria-label={
                browse.categoriesOpen ? 'Channel categories' : 'Channels'
            }
        >
            <div class="channel-pane-header">
                {browse.categoriesOpen ? (
                    <h2>Categories</h2>
                ) : (
                    <button
                        data-focus="live-categories"
                        onClick={browse.back}
                        aria-label="Back to categories"
                    >
                        <span aria-hidden="true">← </span>
                        {tv.route.category
                            ? asName(browse.categoryName)
                            : browse.categoryName}
                    </button>
                )}
                {!browse.categoriesOpen ? <ChannelSearch tv={tv} /> : null}
                <span class="muted">
                    {browse.categoriesOpen
                        ? 'Choose a category'
                        : 'OK: switch channel · Back: close'}
                </span>
            </div>
            <div
                class="channels"
                key={browse.categoriesOpen ? 'categories' : tv.catalogKey}
            >
                {browse.categoriesOpen ? (
                    <Categories tv={tv} browse={browse} />
                ) : (
                    <Channels
                        tv={tv}
                        browse={browse}
                        items={items}
                        pinned={pinned}
                        source
                    />
                )}
            </div>
        </section>
    );
}
