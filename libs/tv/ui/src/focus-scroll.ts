/** Focus without letting older TV Chromium centre a visible control first. */
export function focusWithoutScroll(target?: HTMLElement) {
    if (!target) return;
    const positions = ancestors(target).map((element) => ({
        element,
        top: element.scrollTop,
        left: element.scrollLeft,
    }));
    // Chrome 53 may silently ignore the preventScroll option.
    try {
        target.focus({ preventScroll: true });
    } catch {
        target.focus();
    }
    for (const { element, top, left } of positions) {
        if (element.scrollTop !== top) element.scrollTop = top;
        if (element.scrollLeft !== left) element.scrollLeft = left;
    }
}

function ancestors(target: HTMLElement) {
    const result: HTMLElement[] = [];
    for (
        let current = target.parentElement;
        current;
        current = current.parentElement
    )
        result.push(current);
    return result;
}

/** A fully contained or already overlapping oversized target needs no movement. */
export function nearestScrollDelta(
    start: number,
    end: number,
    low: number,
    high: number
) {
    if (end - start > high - low) {
        if (start >= high) return Math.ceil(start - low);
        if (end <= low) return Math.floor(end - high);
        return 0;
    }
    if (start < low - 0.01) return Math.floor(start - low);
    if (end > high + 0.01) return Math.ceil(end - high);
    return 0;
}

export function revealInScroller(
    target: HTMLElement,
    pane: HTMLElement,
    vertical = true,
    horizontal = true
) {
    const bounds = pane.getBoundingClientRect();
    const rect = finalFocusBounds(target);
    const top = bounds.top + pane.clientTop,
        left = bounds.left + pane.clientLeft;
    if (
        vertical &&
        pane.clientHeight &&
        pane.scrollHeight > pane.clientHeight
    ) {
        const delta = nearestScrollDelta(
            rect.top,
            rect.bottom,
            top,
            top + pane.clientHeight
        );
        if (delta) pane.scrollTop += delta;
    }
    if (horizontal && pane.clientWidth && pane.scrollWidth > pane.clientWidth) {
        const delta = nearestScrollDelta(
            rect.left,
            rect.right,
            left,
            left + pane.clientWidth
        );
        if (delta) pane.scrollLeft += delta;
    }
}

/** Focused TV cards animate from 1.0 to the theme scale. Measure their
 * final painted bounds rather than leaving the last few pixels clipped. */
function finalFocusBounds(target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    if (
        !target.matches(
            '.poster-card:focus,.resume-card:focus,.episode:focus,.channel-card:focus'
        )
    )
        return rect;
    const scale = parseFloat(
        window.getComputedStyle(target).getPropertyValue('--tv-focus-scale')
    );
    if (!Number.isFinite(scale) || scale <= 1) return rect;
    const x = Math.max(0, target.offsetWidth * scale - rect.width) / 2;
    const y = Math.max(0, target.offsetHeight * scale - rect.height) / 2;
    return {
        left: rect.left - x,
        right: rect.right + x,
        top: rect.top - y,
        bottom: rect.bottom + y,
    };
}

/** Reveal exactly the clipped edge, nearest scroll pane first; do not move unrelated ancestors. */
export function revealFocus(target?: HTMLElement) {
    if (!target) return;
    for (const pane of ancestors(target)) {
        if (
            pane.scrollHeight <= pane.clientHeight &&
            pane.scrollWidth <= pane.clientWidth
        )
            continue;
        const style = window.getComputedStyle(pane);
        revealInScroller(
            target,
            pane,
            /^(auto|scroll|overlay)$/.test(style.overflowY || style.overflow),
            /^(auto|scroll|overlay)$/.test(style.overflowX || style.overflow)
        );
    }
}

export function focusInView(target?: HTMLElement) {
    focusWithoutScroll(target);
    revealFocus(target);
}
