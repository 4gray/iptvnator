/** A leftward step stays in the same horizontal band. Comparing centre
 * points alone can jump into the previous row, or a wider enclosing pane. */
function contentLeft(from: HTMLElement, candidates: HTMLElement[]) {
    const rect = from.getBoundingClientRect();
    return candidates.filter((item) => {
        if (!item.closest('main') || item.contains(from) || from.contains(item))
            return false;
        const other = item.getBoundingClientRect();
        const overlap =
            Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top);
        return (
            other.right <= rect.left + 4 &&
            overlap >= Math.min(rect.height, other.height) / 2
        );
    });
}

/** Vertical navigation is a same-region move, never a sideways exit to the rail. */
function pageVerticalTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    region: Element
) {
    // Live columns have independent row offsets. Keep the shared header
    // reachable without letting a neighbouring column intercept Up or Down.
    const pane = from.closest('.live-layout section');
    const local = candidates.filter(
        (item) =>
            region.contains(item) &&
            (!pane || pane.contains(item) || !item.closest('.live-layout'))
    );
    if (region.matches('aside'))
        return nearestTarget(from, local, direction, false);
    const adjacent = adjacentHomeRail(from, local, direction);
    if (adjacent) return adjacent.target;
    const origin = from.getBoundingClientRect();
    const down = direction === 'ArrowDown';
    const ranked: { item: HTMLElement; gap: number; alignment: number }[] = [];
    for (const item of local) {
        if (
            !verticalAvailable(item) ||
            item.contains(from) ||
            from.contains(item)
        )
            continue;
        const rect = item.getBoundingClientRect();
        const centerDelta =
            (rect.top + rect.bottom - origin.top - origin.bottom) / 2;
        const overlap =
            Math.min(origin.bottom, rect.bottom) -
            Math.max(origin.top, rect.top);
        // Differently sized controls in one row are not a vertical destination.
        if (
            centerDelta * (down ? 1 : -1) <= 3 ||
            overlap >= Math.min(rect.height, origin.height) / 2
        )
            continue;
        const gap = Math.max(
            0,
            down ? rect.top - origin.bottom : origin.top - rect.bottom
        );
        const lateralGap = Math.max(
            0,
            origin.left - rect.right,
            rect.left - origin.right
        );
        const centerGap = Math.abs(
            (rect.left + rect.right - origin.left - origin.right) / 2
        );
        ranked.push({ item, gap, alignment: lateralGap * 3 + centerGap });
    }
    const nearest = ranked.reduce(
        (gap, item) => Math.min(gap, item.gap),
        Infinity
    );
    // First reach the nearest row, then its closest column. A small tolerance
    // keeps unevenly sized controls together, including focused card transforms.
    return ranked
        .filter((item) => item.gap <= nearest + 12)
        .reduce<(typeof ranked)[number] | undefined>(
            (best, item) =>
                !best || item.alignment < best.alignment ? item : best,
            undefined
        )?.item;
}

/** Home's rail order is semantic: its earlier row may be scrolled behind
 * the fixed hero, so raw bounding boxes cannot identify the previous row. */
function adjacentHomeRail(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string
) {
    const rail = from.closest('.home-rows .rail');
    if (!rail) return undefined;
    const rails = Array.from(
        rail.closest('.home-rows')!.querySelectorAll('.rail')
    );
    const next =
        rails[rails.indexOf(rail) + (direction === 'ArrowDown' ? 1 : -1)];
    if (!next)
        return direction === 'ArrowDown' ? { target: undefined } : undefined;
    const origin = from.getBoundingClientRect();
    let target: HTMLElement | undefined;
    let distance = Infinity;
    for (const item of candidates) {
        if (!next.contains(item) || !verticalAvailable(item)) continue;
        const rect = item.getBoundingClientRect();
        const gap = Math.abs(
            (rect.left + rect.right - origin.left - origin.right) / 2
        );
        if (gap < distance) {
            distance = gap;
            target = item;
        }
    }
    return { target };
}

export function verticalAvailable(item: HTMLElement) {
    if (
        !item.getClientRects().length ||
        item.ownerDocument.defaultView?.getComputedStyle(item).visibility !==
            'visible'
    )
        return false;
    // Closed details can report a nonzero box without accepting focus.
    for (
        let closed = item.closest('details:not([open])');
        closed;
        closed = closed.parentElement?.closest('details:not([open])') ?? null
    )
        if (!closed.querySelector('summary')?.contains(item)) return false;
    return true;
}

export function directionalTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    horizontal: boolean,
    rail?: HTMLElement,
    page = false
) {
    if (direction === 'ArrowLeft' && rail)
        return (
            nearestTarget(
                from,
                contentLeft(from, candidates),
                direction,
                horizontal
            ) ?? rail
        );
    const home = candidates.find((item) => item.dataset.focus === 'nav:home');
    const profile = candidates.find(
        (item) => item.dataset.focus === 'nav:profile'
    );
    if (from.dataset.focus === 'nav:home' && direction === 'ArrowUp' && profile)
        return profile;
    if (
        from.dataset.focus === 'nav:profile' &&
        direction === 'ArrowDown' &&
        home
    )
        return home;

    const region = page && !horizontal ? from.closest('main,aside') : null;
    if (region)
        return pageVerticalTarget(
            from,
            candidates.filter((item) => item !== profile),
            direction,
            region
        );
    const target = nearestTarget(
        from,
        candidates.filter((item) => item !== profile),
        direction,
        horizontal
    );
    // Entering the menu from content selects Home; Up deliberately reaches
    // the profile. Without a selectable profile the existing rail is unchanged.
    if (
        profile &&
        home &&
        direction === 'ArrowLeft' &&
        !from.closest('aside') &&
        target?.closest('aside')
    )
        return home;
    return target;
}

/** Profile cards have fixed row widths and DOM order. Avoid measuring every
 * modal control for ordinary left/right steps. On a wrap, unusual layout or
 * vertical movement, keep the exact existing geometric navigation. */
function sameRowProfileNeighbor(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string
) {
    if (!from.matches('.profile-picker .profile-cards > .profile-card')) return;
    const sibling =
        direction === 'ArrowRight'
            ? 'nextElementSibling'
            : 'previousElementSibling';
    for (
        let next = from[sibling] as HTMLElement | null;
        next;
        next = next[sibling] as HTMLElement | null
    ) {
        if (!next.matches('.profile-card') || next.offsetTop !== from.offsetTop)
            return;
        if (!candidates.includes(next)) continue;
        const delta = next.offsetLeft - from.offsetLeft;
        if (
            (direction === 'ArrowRight' && delta > 0) ||
            (direction === 'ArrowLeft' && delta < 0)
        )
            return next;
        return;
    }
}

function nearestTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    horizontal: boolean
) {
    if (horizontal) {
        const next = sameRowProfileNeighbor(from, candidates, direction);
        if (next) return next;
    }
    const rect = from.getBoundingClientRect();
    const sign = /Left|Up/.test(direction) ? -1 : 1;
    let score = Infinity;
    let target: HTMLElement | undefined;
    for (const element of candidates) {
        const r = element.getBoundingClientRect();
        const x = r.left + r.width / 2 - rect.left - rect.width / 2;
        const y = r.top + r.height / 2 - rect.top - rect.height / 2;
        const primary = horizontal ? x : y;
        const secondary = horizontal ? y : x;
        if (primary * sign <= 3) continue;
        const distance = Math.abs(primary) + Math.abs(secondary) * 3;
        if (distance < score) {
            score = distance;
            target = element;
        }
    }
    return target;
}
