/**
 * The rail's "More" menu: when the window is too short for every link, the
 * links that may yield move into a menu instead of scrolling out of sight.
 * Labs pages go first, then the source's tools; the main pages, the
 * source's sections and the footer (server, profile, settings) never move.
 */

/**
 * A menu holding one link costs the slot it frees, so it never appears for
 * fewer than two.
 */
const RAIL_OVERFLOW_MIN_ITEMS = 2;

/** Extra room needed before links come back, so a resize cannot flicker. */
export const RAIL_OVERFLOW_HYSTERESIS_PX = 8;

export interface RailOverflowInput {
    /** How many links may move. */
    candidates: number;
    /** How many sit in the menu now. */
    current: number;
    /** Height of one link with its gap. */
    slot: number;
    /** Height the links run past the rail (0 when they fit). */
    overflow: number;
    /** Free height between the last link and the footer. */
    spare: number;
    /**
     * Height that returns with the first link besides its slot: the divider
     * and gaps of a group the menu emptied. Without it that group came back
     * a few pixels too tall and left again, on every render.
     */
    chrome?: number;
}

/**
 * How many links belong in the menu: the fewest that make the rest fit, 0
 * or at least {@link RAIL_OVERFLOW_MIN_ITEMS}. Measured with `current` links
 * in the menu; the trigger takes a slot of its own while any are.
 */
export function resolveRailOverflowCount(input: RailOverflowInput): number {
    const { candidates, slot } = input;
    if (candidates < RAIL_OVERFLOW_MIN_ITEMS || slot <= 0) {
        return 0;
    }
    const current = Math.min(Math.max(input.current, 0), candidates);

    if (input.overflow > 0) {
        const trigger = current === 0 ? 1 : 0;
        const more = Math.ceil(input.overflow / slot) + trigger;
        return Math.min(
            candidates,
            Math.max(RAIL_OVERFLOW_MIN_ITEMS, current + more)
        );
    }

    if (current === 0) {
        return 0;
    }
    const room =
        input.spare - RAIL_OVERFLOW_HYSTERESIS_PX - (input.chrome ?? 0);
    // Without the menu its trigger leaves too.
    if (room + slot >= current * slot) {
        return 0;
    }
    const back = Math.max(0, Math.floor(room / slot));
    return Math.max(RAIL_OVERFLOW_MIN_ITEMS, current - back);
}

/** Splits links into those that stay and those in the menu, in rail order. */
export function splitRailLinks<T>(
    links: readonly T[],
    hidden: ReadonlySet<T>
): { shown: T[]; moved: T[] } {
    return {
        shown: links.filter((link) => !hidden.has(link)),
        moved: links.filter((link) => hidden.has(link)),
    };
}
