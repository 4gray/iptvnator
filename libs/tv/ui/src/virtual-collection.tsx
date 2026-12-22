import { cloneElement, VNode } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

const windowRow = (index: number, columns: number) =>
    Math.max(0, Math.floor(index / columns) - 2);
const itemIndex = (element: HTMLElement) =>
    element.dataset.virtualIndex ??
    element.closest<HTMLElement>('[data-episode-index]')?.dataset.episodeIndex;

/** Window the DOM while retaining loaded data and stable scroll coordinates. */
export function VirtualCollection<T extends { id: string }>({
    items,
    layout = 'posters',
    more = false,
    busy = false,
    error = '',
    loadMore = () => undefined,
    restoreKey = '',
    restoreScroll,
    render,
}: {
    items: T[];
    layout?: 'posters' | 'channels' | 'episodes' | 'stations';
    more?: boolean;
    busy?: boolean;
    error?: string;
    loadMore?: () => void;
    restoreKey?: string;
    restoreScroll?: number;
    render: (item: T, index: number) => VNode;
}) {
    const outer = useRef<HTMLDivElement>(null);
    const grid = useRef<HTMLDivElement>(null);
    const initialColumns =
        layout === 'channels'
            ? 1
            : layout === 'episodes' || layout === 'stations'
              ? innerWidth <= 900
                  ? 2
                  : 3
              : innerWidth <= 900
                ? 3
                : innerWidth <= 1400
                  ? 5
                  : 6;
    const [windowed, setWindow] = useState(() => ({
        row: windowRow(
            items.findIndex((x) => x.id === restoreKey),
            initialColumns
        ),
        columns: initialColumns,
        step: layout === 'channels' ? 105 : layout === 'episodes' ? 200 : 430,
    }));
    const pending = useRef<{ index: number; origin: HTMLElement }>();
    const focusAfterRender = useRef<number>();
    const reflowScroll = useRef<{ root: HTMLElement; top: number }>();
    const latest = useRef({ items, more, busy, error, loadMore, windowed });
    latest.current = { items, more, busy, error, loadMore, windowed };
    const rows = layout === 'channels' ? 20 : 10;
    // A shorter list, such as the first page of a replaced one, still renders
    // rows: measuring the window needs a rendered item.
    const row = Math.min(
        windowed.row,
        Math.max(0, Math.ceil(items.length / windowed.columns) - rows)
    );
    const start = row * windowed.columns;
    const end = Math.min(items.length, start + rows * windowed.columns);
    const update = useRef<() => void>();
    useLayoutEffect(() => {
        const element = outer.current!;
        const root =
            layout === 'channels'
                ? element.closest<HTMLElement>('.channels, .category-list')!
                : document.querySelector('main')!;
        if (restoreScroll !== undefined) root.scrollTop = restoreScroll;
        let frame = 0;
        let measured = false;
        let restoreChannel =
            layout === 'channels' &&
            restoreScroll === undefined &&
            !!restoreKey;
        const measure = () => {
            const current = latest.current;
            // Measure an item without focus: the focused card is scaled.
            const first =
                Array.from(
                    grid.current?.querySelectorAll<HTMLElement>(
                        '[data-virtual-index]'
                    ) ?? []
                ).find((card) => !card.contains(document.activeElement)) ??
                grid.current?.querySelector<HTMLElement>(
                    '[data-virtual-index]'
                );
            const currentGrid = grid.current;
            if (
                !first ||
                !currentGrid ||
                !element.offsetWidth ||
                !root.clientHeight
            )
                return;
            const style = getComputedStyle(currentGrid);
            const cards = Array.from(currentGrid.children) as HTMLElement[];
            const firstCard = cards[0];
            const columns =
                layout === 'channels'
                    ? 1
                    : style.display === 'grid' ||
                        style.display === 'inline-grid'
                      ? (style.gridTemplateColumns || '')
                            .split(' ')
                            .filter(Boolean).length || 1
                      : Math.max(
                            1,
                            cards.filter(
                                (card) => card.offsetTop === firstCard.offsetTop
                            ).length
                        );
            const gap =
                parseFloat(style.rowGap) ||
                (style.display === 'flex' && firstCard
                    ? parseFloat(getComputedStyle(firstCard).marginBottom) || 0
                    : layout === 'channels'
                      ? 9
                      : 0);
            const track =
                layout === 'episodes' ? parseFloat(style.gridAutoRows) : NaN;
            const step =
                (track > 0 ? track : first.getBoundingClientRect().height) +
                gap;
            if (restoreChannel) {
                const index = current.items.findIndex(
                    (item) => item.id === restoreKey
                );
                if (index >= 0) {
                    root.scrollTop = Math.max(0, index - 2) * step;
                    restoreChannel = false;
                }
            }
            let relative = Math.max(
                0,
                root.getBoundingClientRect().top -
                    element.getBoundingClientRect().top
            );
            const active = document.activeElement as HTMLElement;
            const activeIndex = element.contains(active)
                ? itemIndex(active)
                : undefined;
            const resized =
                columns !== current.windowed.columns ||
                Math.abs(step - current.windowed.step) > 1;
            if (measured && layout === 'episodes' && resized) {
                const anchor =
                    activeIndex !== undefined
                        ? Number(activeIndex)
                        : Math.floor(relative / current.windowed.step) *
                          current.windowed.columns;
                const delta =
                    Math.floor(anchor / columns) * step -
                    Math.floor(anchor / current.windowed.columns) *
                        current.windowed.step;
                // Apply after new spacers render so a long-season offset cannot clamp.
                reflowScroll.current = { root, top: root.scrollTop + delta };
                relative = Math.max(0, relative + delta);
            }
            measured = true;
            let row = Math.max(0, Math.floor(relative / step) - 2);
            row = Math.min(
                row,
                Math.max(0, Math.ceil(current.items.length / columns) - rows)
            );
            if (activeIndex !== undefined) {
                const index = Number(activeIndex);
                if (index < row * columns || index >= (row + rows) * columns)
                    focusAfterRender.current = Math.min(
                        current.items.length - 1,
                        (row + 2) * columns + (index % columns)
                    );
            }
            if (row !== current.windowed.row || resized)
                setWindow({ row, columns, step });
            if (
                current.more &&
                !current.busy &&
                !current.error &&
                relative + root.clientHeight + step >=
                    Math.ceil(current.items.length / columns) * step
            )
                current.loadMore();
        };
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(measure);
        };
        update.current = schedule;
        const cancelPendingFocus = (event: FocusEvent) => {
            if (pending.current && event.target !== pending.current.origin)
                pending.current = undefined;
        };
        document.addEventListener('focusin', cancelPendingFocus);
        root.addEventListener('scroll', schedule);
        window.addEventListener('resize', schedule);
        schedule();
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('focusin', cancelPendingFocus);
            root.removeEventListener('scroll', schedule);
            window.removeEventListener('resize', schedule);
        };
    }, [layout]);
    useLayoutEffect(() => {
        const scroll = reflowScroll.current;
        if (scroll) {
            scroll.root.scrollTop = scroll.top;
            reflowScroll.current = undefined;
        }
        const move = pending.current;
        if (move && document.activeElement !== move.origin)
            pending.current = undefined;
        else if (move && move.index < items.length) {
            focusAfterRender.current = move.index;
            setWindow((w) => ({
                ...w,
                row: windowRow(move.index, w.columns),
            }));
            pending.current = undefined;
        }
        const index = focusAfterRender.current;
        const target =
            index === undefined
                ? null
                : grid.current?.querySelector<HTMLElement>(
                      `[data-virtual-index="${index}"]`
                  );
        if (target) {
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'nearest' });
            focusAfterRender.current = undefined;
        }
        update.current?.();
    });
    return (
        <div
            class="virtual-collection"
            ref={outer}
            data-loaded={items.length}
            onKeyDown={(event) => {
                const target = event.target as HTMLElement;
                const entryIndex = itemIndex(target);
                const down = event.key === 'ArrowDown' || event.keyCode === 40;
                const up = event.key === 'ArrowUp' || event.keyCode === 38;
                const right =
                    event.key === 'ArrowRight' || event.keyCode === 39;
                const left = event.key === 'ArrowLeft' || event.keyCode === 37;
                if ((right || left) && entryIndex) {
                    const index = Number(entryIndex);
                    const next = index + (right ? 1 : -1);
                    const sameRow =
                        Math.floor(index / windowed.columns) ===
                        Math.floor(next / windowed.columns);
                    const destination = sameRow
                        ? grid.current?.querySelector<HTMLElement>(
                              `[data-virtual-index="${next}"]`
                          )
                        : null;
                    if (destination) {
                        event.preventDefault();
                        event.stopPropagation();
                        destination.focus();
                        destination.scrollIntoView({ block: 'nearest' });
                    }
                }
                if ((down || up) && entryIndex) {
                    const next =
                        Number(entryIndex) +
                        (down ? windowed.columns : -windowed.columns);
                    if (next >= 0 && next < items.length) {
                        event.preventDefault();
                        event.stopPropagation();
                        const destination =
                            grid.current?.querySelector<HTMLElement>(
                                `[data-virtual-index="${next}"]`
                            );
                        if (destination) {
                            destination.focus();
                            destination.scrollIntoView({ block: 'nearest' });
                        } else {
                            focusAfterRender.current = next;
                            setWindow((w) => ({
                                ...w,
                                row: windowRow(next, w.columns),
                            }));
                        }
                    } else if (down && more && !error) {
                        event.preventDefault();
                        event.stopPropagation();
                        pending.current = { index: next, origin: target };
                        if (!busy) loadMore();
                    }
                }
            }}
        >
            <div
                aria-hidden="true"
                style={{ height: (start / windowed.columns) * windowed.step }}
            />
            <div
                ref={grid}
                class={
                    layout === 'posters'
                        ? 'poster-grid'
                        : layout === 'stations'
                          ? 'station-grid'
                          : layout === 'episodes'
                            ? 'episode-grid'
                            : 'channel-window'
                }
            >
                {items.slice(start, end).map((item, offset) =>
                    cloneElement(render(item, start + offset), {
                        key: item.id,
                        'data-virtual-index': start + offset,
                    })
                )}
            </div>
            <div
                aria-hidden="true"
                style={{
                    height:
                        Math.max(
                            0,
                            Math.ceil(items.length / windowed.columns) -
                                Math.ceil(end / windowed.columns)
                        ) * windowed.step,
                }}
            />
            {busy ? (
                <p class="load-more-status" role="status">
                    Loading more…
                </p>
            ) : error ? (
                <div class="load-more-status" role="alert">
                    {error} <button onClick={loadMore}>Retry loading</button>
                </div>
            ) : null}
        </div>
    );
}
