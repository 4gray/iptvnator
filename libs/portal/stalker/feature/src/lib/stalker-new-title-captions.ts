import { normalizeDateLocale } from '@iptvnator/pipes';
import { STALKER_CATALOG_FIRST_SEEN_FIELD } from '@iptvnator/shared/interfaces';

const DAY_MS = 86_400_000;

/**
 * `Intl.RelativeTimeFormat` where the runtime has it: the web app compiles
 * against ES2018, which predates the type (see `recentlyAddedDayLabel`).
 */
type RelativeDayFormat = new (
    locale: string,
    options: { numeric: 'auto' }
) => { format(value: number, unit: 'day'): string };
const RelativeTimeFormat = (
    Intl as unknown as { RelativeTimeFormat?: RelativeDayFormat }
).RelativeTimeFormat;

interface CategoryName {
    readonly category_id?: string | number;
    readonly category_name?: string;
}

/** Whole calendar days from `iso` to `now`, in local time. */
function daysAgo(iso: string, now: Date): number | null {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return null;
    const day = (date: Date) =>
        new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    return Math.max(0, Math.round((day(now) - day(then)) / DAY_MS));
}

/**
 * "<Category> · <when>" under each new title: the portal's name of its
 * category and the day the local copy first met it ("today", "2 days ago"),
 * empty where neither is known.
 */
export function stalkerNewTitleCaptions<T extends object>(
    items: readonly T[],
    categories: readonly CategoryName[],
    language: string | undefined,
    now = new Date()
): T[] {
    const names = new Map(
        categories.map((category) => [
            String(category.category_id),
            category.category_name ?? '',
        ])
    );
    const locale = normalizeDateLocale(language);
    const when = (days: number, seen: string) =>
        RelativeTimeFormat
            ? new RelativeTimeFormat(locale, { numeric: 'auto' }).format(
                  -days,
                  'day'
              )
            : new Intl.DateTimeFormat(locale, {
                  day: 'numeric',
                  month: 'short',
              }).format(new Date(seen));
    return items.map((item) => {
        const row = item as Record<string, unknown>;
        const seen = row[STALKER_CATALOG_FIRST_SEEN_FIELD];
        const days = typeof seen === 'string' ? daysAgo(seen, now) : null;
        const caption = [
            names.get(String(row['category_id'] ?? '')),
            days === null ? '' : when(days, seen as string),
        ]
            .filter(Boolean)
            .join(' · ');
        // Every card gets the line: the windowed grid needs one row height.
        return { ...item, caption };
    });
}
