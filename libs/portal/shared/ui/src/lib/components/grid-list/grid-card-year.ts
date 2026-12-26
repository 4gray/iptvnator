const YEAR_FIELDS = [
    'year',
    'releaseDate',
    'release_date',
    'releasedate',
] as const;

/**
 * Release year for the line under a poster. Catalog lists rarely carry one,
 * and many providers already write it into the title, where a second copy
 * would only add noise.
 */
export function resolveGridYear(
    item: Readonly<Record<string, unknown>>,
    title: string
): string | undefined {
    for (const field of YEAR_FIELDS) {
        const year = /(?:^|\D)((?:19|20)\d{2})(?!\d)/.exec(
            String(item[field] ?? '')
        )?.[1];
        if (year) return title.includes(year) ? undefined : year;
    }
    return undefined;
}
