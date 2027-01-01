export const COLUMN_WIDTH = 288;
export const SPINE_WIDTH = 40;
const COLUMN_GAP = 12;

export interface BoardWindow {
    /** The first and one past the last column to render. */
    readonly from: number;
    readonly to: number;
    /** Space the columns before the first one take. */
    readonly before: number;
    readonly total: number;
}

/**
 * Which columns the board renders. A provider can send a thousand categories
 * and each column owns a scroller, so only the ones in view exist. Not the
 * CDK's window: hidden categories are narrower than the others.
 */
export function boardWindow(
    widths: readonly number[],
    scrollLeft: number,
    viewport: number,
    overscan = COLUMN_WIDTH
): BoardWindow {
    let from = 0;
    let to = 0;
    let before = 0;
    let left = 0;
    widths.forEach((width, index) => {
        const right = left + width;
        if (right < scrollLeft - overscan) {
            from = index + 1;
            before = right + COLUMN_GAP;
        }
        if (left <= scrollLeft + viewport + overscan) to = index + 1;
        left = right + COLUMN_GAP;
    });
    return {
        from: Math.min(from, to),
        to,
        before,
        total: Math.max(0, left - COLUMN_GAP),
    };
}

export function columnOffset(widths: readonly number[], index: number): number {
    return widths
        .slice(0, index)
        .reduce((offset, width) => offset + width + COLUMN_GAP, 0);
}

/** The scroll position that brings a stretch into view, or null if it is. */
export function scrollToReveal(
    scroll: number,
    viewport: number,
    start: number,
    size: number
): number | null {
    if (start < scroll) return start;
    if (start + size > scroll + viewport) return start + size - viewport;
    return null;
}
