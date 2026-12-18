import { toXtreamRecentlyAddedTimestamp } from '@iptvnator/shared/interfaces';

export interface RecentlyAddedItem {
    readonly added?: string;
    readonly category_id: string | number;
    readonly cover?: string;
    readonly epg_channel_id?: string | null;
    readonly id?: number;
    readonly last_modified?: string;
    readonly name?: string;
    readonly poster_url?: string;
    readonly series_id?: number;
    readonly stream_id?: number;
    readonly stream_icon?: string;
    readonly title?: string;
    readonly xtream_id?: number;
}

/** Items per rail. */
const RECENTLY_ADDED_ITEMS_LIMIT = 30;
/** The count badge counts what arrived in this many days, not the rail. */
export const RECENTLY_ADDED_COUNT_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Relative day labels up to this age; older items show their date. */
const RELATIVE_DAYS_LIMIT = 7;

export interface RecentlyAddedSelection<T> {
    /** Newest first, at most `RECENTLY_ADDED_ITEMS_LIMIT`. */
    readonly items: T[];
    /** Items added in the last `RECENTLY_ADDED_COUNT_WINDOW_DAYS` days. */
    readonly recentCount: number;
}

/**
 * Epoch seconds or milliseconds, or a calendar date ("2026-04-20",
 * "2026-04-20 10:00:00") that some panels send instead. Only this page
 * reads calendar dates; the dashboard's SQLite query keeps epochs only.
 */
function arrivalMs(value: unknown, nowMs: number): number {
    if (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(value)
    ) {
        const parsed = Date.parse(value.trim().replace(' ', 'T'));
        return Number.isFinite(parsed)
            ? toXtreamRecentlyAddedTimestamp(parsed, nowMs)
            : 0;
    }
    return toXtreamRecentlyAddedTimestamp(value, nowMs);
}

/**
 * When the item last became new. A series is new again when an episode
 * lands, so it is ordered by `last_modified` and falls back to `added`;
 * movies and channels the other way round.
 */
export function recentlyAddedTimestamp(
    item: RecentlyAddedItem,
    isSeries: boolean,
    nowMs: number
): number {
    const [primary, fallback] = isSeries
        ? [item.last_modified, item.added]
        : [item.added, item.last_modified];
    return arrivalMs(primary, nowMs) || arrivalMs(fallback, nowMs);
}

export function selectRecentlyAdded<T extends RecentlyAddedItem>(
    items: readonly T[],
    isSeries: boolean,
    nowMs: number
): RecentlyAddedSelection<T> {
    const windowStart = nowMs - RECENTLY_ADDED_COUNT_WINDOW_DAYS * DAY_MS;
    const dated = items
        .map((item) => ({
            item,
            at: recentlyAddedTimestamp(item, isSeries, nowMs),
        }))
        .filter(({ at }) => at > 0)
        .sort((a, b) => b.at - a.at);

    return {
        items: dated
            .slice(0, RECENTLY_ADDED_ITEMS_LIMIT)
            .map(({ item }) => item),
        recentCount: dated.filter(({ at }) => at >= windowStart).length,
    };
}

/**
 * Whether a series in the rail is new to the source or came back with new
 * episodes: it is a new series while its last change is the day it was
 * added (or the provider sends no `last_modified` at all).
 */
export function seriesChangeKind(
    item: RecentlyAddedItem,
    nowMs: number
): 'new-series' | 'new-episodes' {
    const added = arrivalMs(item.added, nowMs);
    const modified = arrivalMs(item.last_modified, nowMs);
    if (!modified || !added) return 'new-series';
    return modified - added > DAY_MS ? 'new-episodes' : 'new-series';
}

/**
 * `Intl.RelativeTimeFormat` where the runtime has it. The web app compiles
 * against ES2018, which predates the type, and an old TV browser may lack the
 * constructor itself; without it every label is a date.
 */
type RelativeDayFormat = new (
    locale: string,
    options: { numeric: 'auto' }
) => { format(value: number, unit: 'day'): string };
const RelativeTimeFormat = (
    Intl as unknown as { RelativeTimeFormat?: RelativeDayFormat }
).RelativeTimeFormat;

/** Within the days that get a relative label ("Today" … "6 days ago"). */
export function isFreshlyAdded(timestampMs: number, nowMs: number): boolean {
    return (
        timestampMs > 0 && nowMs - timestampMs < RELATIVE_DAYS_LIMIT * DAY_MS
    );
}

function startOfLocalDay(ms: number): number {
    const day = new Date(ms);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
}

/**
 * "Today", "Yesterday", "3 days ago", then "12 Dec": when the item arrived,
 * in calendar days of the viewer's clock. The minute it reached the catalog
 * tells nobody anything. `capitalize` is off where the label follows other
 * words ("New episodes · yesterday").
 */
export function recentlyAddedDayLabel(
    timestampMs: number,
    nowMs: number,
    locale: string,
    capitalize = true
): string {
    if (!timestampMs) return '';
    const days = Math.round(
        (startOfLocalDay(nowMs) - startOfLocalDay(timestampMs)) / DAY_MS
    );
    const label =
        RelativeTimeFormat && days >= 0 && days < RELATIVE_DAYS_LIMIT
            ? new RelativeTimeFormat(locale, { numeric: 'auto' }).format(
                  -days,
                  'day'
              )
            : new Intl.DateTimeFormat(locale, {
                  day: 'numeric',
                  month: 'short',
              }).format(timestampMs);
    return capitalize
        ? label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
        : label;
}

/** Translation key and parameters of "Catalog updated …" in the header. */
export interface CatalogUpdatedLabel {
    readonly key: string;
    readonly params: Readonly<Record<string, string>>;
}

const PAGE_KEYS = 'PORTALS.RECENTLY_ADDED_PAGE';

/**
 * When the source's catalog was last loaded, said the way people say it:
 * "today at 20:15", "yesterday at 18:40", "3 days ago", "12 Dec",
 * "12 Dec 2025". `null` when the source carries no date.
 */
export function catalogUpdatedLabel(
    updatedMs: number | null | undefined,
    nowMs: number,
    locale: string
): CatalogUpdatedLabel | null {
    if (!updatedMs || !Number.isFinite(updatedMs)) return null;
    const days = Math.round(
        (startOfLocalDay(nowMs) - startOfLocalDay(updatedMs)) / DAY_MS
    );
    const time = new Intl.DateTimeFormat(locale, {
        hour: 'numeric',
        minute: '2-digit',
    }).format(updatedMs);
    if (days <= 0)
        return { key: `${PAGE_KEYS}.UPDATED_TODAY`, params: { time } };
    if (days === 1) {
        return { key: `${PAGE_KEYS}.UPDATED_YESTERDAY`, params: { time } };
    }
    const sameYear =
        new Date(updatedMs).getFullYear() === new Date(nowMs).getFullYear();
    const when =
        days < RELATIVE_DAYS_LIMIT || sameYear
            ? recentlyAddedDayLabel(updatedMs, nowMs, locale, false)
            : new Intl.DateTimeFormat(locale, {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
              }).format(updatedMs);
    return { key: `${PAGE_KEYS}.UPDATED`, params: { when } };
}
