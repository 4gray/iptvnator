export type VirtualLayout = 'posters' | 'channels' | 'episodes' | 'stations';

/** Grid reports its tracks; the Flexbox fallback is counted from its first row. */
function columnCount(style: CSSStyleDeclaration, cards: HTMLElement[]) {
    if (style.display === 'grid' || style.display === 'inline-grid')
        return (
            (style.gridTemplateColumns || '').split(' ').filter(Boolean)
                .length || 1
        );
    return Math.max(
        1,
        cards.filter((card) => card.offsetTop === cards[0].offsetTop).length
    );
}

/** The Flexbox fallback has no row gap, so its cards carry a margin instead. */
function rowGap(
    layout: VirtualLayout,
    style: CSSStyleDeclaration,
    card?: HTMLElement
) {
    const gap = parseFloat(style.rowGap);
    if (gap) return gap;
    if (style.display === 'flex' && card)
        return parseFloat(getComputedStyle(card).marginBottom) || 0;
    return layout === 'channels' ? 9 : 0;
}

/** Column count and row height of the rendered window, once it has an item. */
export function measureVirtualGrid(
    grid: HTMLElement | null,
    layout: VirtualLayout
) {
    const items = Array.from(
        grid?.querySelectorAll<HTMLElement>('[data-virtual-index]') ?? []
    );
    // Measure an item without focus: the focused card is scaled.
    const item =
        items.find((card) => !card.contains(document.activeElement)) ??
        items[0];
    if (!grid || !item) return undefined;
    const style = getComputedStyle(grid);
    const cards = Array.from(grid.children) as HTMLElement[];
    const track = layout === 'episodes' ? parseFloat(style.gridAutoRows) : NaN;
    return {
        columns: layout === 'channels' ? 1 : columnCount(style, cards),
        step:
            (track > 0 ? track : item.getBoundingClientRect().height) +
            rowGap(layout, style, cards[0]),
    };
}
