import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusKey, restoreFocus } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';
/** The drawer drills from categories into channels; the page shows both. */
const drawer = () => document.querySelector('[data-tv-modal] .channels');
const visibleChannels = () =>
    drawer() ?? document.querySelector('main .channels');
const visibleCategories = () =>
    drawer() ?? document.querySelector('main .category-list');
export const categoryKey = (id: string) => `live-category:${id}`;
/** The page's category column stays mounted, so its window may be elsewhere. */
function focusCategory(id: string, index: number, count: number) {
    const key = categoryKey(id);
    const list = drawer()
        ? null
        : document.querySelector('main .category-list');
    const rendered = () =>
        !list ||
        Array.from(list.querySelectorAll<HTMLElement>('[data-focus]')).some(
            (row) => row.dataset.focus === key
        );
    if (!list || rendered()) return restoreFocus(key, categoryKey(''));
    list.scrollTop = Math.max(
        0,
        (index / count) * list.scrollHeight - list.clientHeight / 2
    );
    // The window follows the scroll event; focus once its rows are rendered.
    let frames = 12;
    const wait = () =>
        rendered() || !--frames
            ? restoreFocus(key, categoryKey(''))
            : requestAnimationFrame(wait);
    requestAnimationFrame(wait);
}
/** The page's channel column stays mounted: only a rendered row can take focus. */
function renderedChannel(remembered: string, selected: string) {
    const rows = drawer()
        ? []
        : Array.from(
              document.querySelectorAll<HTMLElement>('main .channels .channel')
          );
    if (!rows.length) return remembered;
    const keys = rows.map((row) => row.dataset.focus ?? '');
    const top = rows[0].closest('.channels')?.getBoundingClientRect().top ?? 0;
    return (
        [remembered, selected].find((key) => key && keys.includes(key)) ??
        rows.find((row) => row.getBoundingClientRect().top >= top)?.dataset
            .focus ??
        keys[0]
    );
}
export function useLiveBrowse(tv: TvModel) {
    const [categoriesOpen, setCategoriesOpen] = useState(true);
    const source = useRef(tv.data.activeId);
    const categories = useRef(tv.catalog.categories);
    // Keep the rail across page loads only within one verified selection.
    const live = tv.categorySelection.projections.live;
    const previous = useRef(live);
    if (
        previous.current?.scope !== live?.scope ||
        previous.current?.fence !== live?.fence
    ) {
        categories.current = [];
        previous.current = live;
    }
    if (
        source.current === tv.data.activeId &&
        tv.route.view === 'live' &&
        tv.catalog.categories.length
    )
        categories.current = tv.catalog.categories;
    const categoryScroll = useRef(0);
    const returning = useRef(false);
    const channel = useRef({ key: '', scroll: 0 });
    const pending = useRef<string | null>(null);
    const chosen = useRef(tv.route.category);
    const [channelScroll, setChannelScroll] = useState<number | undefined>(0);
    function remember() {
        channel.current = {
            key: focusKey(),
            scroll: visibleChannels()?.scrollTop ?? 0,
        };
        setChannelScroll(channel.current.scroll);
    }
    function showPlaying() {
        pending.current = tv.playing?.id ?? '';
        chosen.current = tv.playingCategory;
        channel.current = { key: pending.current, scroll: 0 };
        setChannelScroll(undefined);
        setCategoriesOpen(false);
        tv.setRoute({
            ...tv.route,
            category: tv.playingCategory,
            query: '',
            page: 0,
        });
    }
    useLayoutEffect(() => {
        const changed = source.current !== tv.data.activeId;
        source.current = tv.data.activeId;
        if (changed || tv.route.view !== 'live') {
            setCategoriesOpen(true);
            categories.current = [];
            categoryScroll.current = 0;
            channel.current = { key: '', scroll: 0 };
            setChannelScroll(0);
            pending.current = null;
            chosen.current = '';
            returning.current = false;
            if (changed && tv.route.view === 'live') {
                tv.setRoute({ ...tv.route, category: '', query: '', page: 0 });
                if (focusKey() !== 'source-picker')
                    restoreFocus(categoryKey(''));
            }
        }
    }, [tv.data.activeId, tv.route.view]);
    /** Where focus waits for channels: the drawer's header, or the category. */
    const anchor = () =>
        drawer() ? 'live-categories' : categoryKey(chosen.current);
    function choose(id: string) {
        chosen.current = id;
        categoryScroll.current = visibleCategories()?.scrollTop ?? 0;
        const same = id === tv.route.category;
        pending.current = same
            ? renderedChannel(channel.current.key, tv.selected?.id ?? '')
            : '';
        setChannelScroll(same ? channel.current.scroll : 0);
        // Both columns stay on the page, so the same category may be asked twice.
        if (same && !categoriesOpen)
            restoreFocus(
                pending.current || tv.catalog.items[0]?.id || '',
                anchor()
            );
        setCategoriesOpen(false);
        tv.setRoute({ ...tv.route, category: id, page: 0 });
    }
    const focusOpenCategory = () =>
        focusCategory(
            tv.route.category,
            categories.current.findIndex((c) => c.id === tv.route.category) + 1,
            categories.current.length + 1
        );
    function back() {
        returning.current = true;
        channel.current = {
            key: tv.catalog.items.some((item) => item.id === focusKey())
                ? focusKey()
                : (tv.selected?.id ?? ''),
            scroll: visibleChannels()?.scrollTop ?? 0,
        };
        // The page keeps both columns, so the state may already be open.
        if (categoriesOpen) {
            returning.current = false;
            focusOpenCategory();
        }
        setCategoriesOpen(true);
    }
    useEffect(() => {
        if (categoriesOpen) return;
        if (pending.current === null) return;
        if (!tv.catalog.items.length && !tv.catalogError) return;
        // Keep focus where the viewer moved while the catalog was loading.
        if (
            focusKey() === anchor() ||
            focusKey() === 'channels-close' ||
            document.activeElement === document.body
        )
            restoreFocus(
                pending.current || tv.catalog.items[0]?.id || '',
                anchor()
            );
        pending.current = null;
    }, [categoriesOpen, tv.catalog.items, tv.catalogError]);
    useLayoutEffect(() => {
        if (!categoriesOpen)
            restoreFocus(pending.current || anchor(), anchor());
        if (categoriesOpen && returning.current) {
            returning.current = false;
            focusOpenCategory();
        }
    }, [categoriesOpen]);
    return {
        remember,
        showPlaying,
        categoriesOpen,
        categories: [
            { id: '', name: 'All channels' },
            ...categories.current,
        ].map((c) => ({
            ...c,
            categoryId: c.id,
            id: categoryKey(c.id),
        })),
        categoryName:
            categories.current.find((c) => c.id === tv.route.category)?.name ??
            'All channels',
        categoryScroll: categoryScroll.current,
        channelScroll,
        channelKey: pending.current || channel.current.key,
        choose,
        back,
    };
}
