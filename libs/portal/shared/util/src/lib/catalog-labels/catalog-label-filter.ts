import {
    CATALOG_QUALITIES,
    type CatalogLabelFacets,
    type CatalogLabelFilter,
    type CatalogLabels,
    type CatalogQuality,
    LANGUAGE_NOT_STATED,
} from './catalog-label.model';

/** Subtitles count: their viewer looks for the language, not the dub. */
export function labelLanguages(labels: CatalogLabels): string[] {
    return [labels.language, labels.subtitles].filter(
        (language): language is string => language !== null
    );
}

export function matchesCatalogLabels(
    labels: CatalogLabels,
    filter: CatalogLabelFilter
): boolean {
    if (filter.quality !== null && labels.quality !== filter.quality) {
        return false;
    }
    if (filter.language === null) return true;
    const languages = labelLanguages(labels);
    return filter.language === LANGUAGE_NOT_STATED
        ? languages.length === 0
        : languages.includes(filter.language);
}

/**
 * Counts cards, each given as the copies behind it: a card counts once for
 * every language one of its copies has, as the filter finds it.
 */
export function buildCatalogLabelFacets(
    cards: Iterable<readonly CatalogLabels[]>
): CatalogLabelFacets {
    const languages = new Map<string, number>();
    const qualities = new Map<CatalogQuality, number>();
    let notStated = 0;
    const add = <T>(counts: Map<T, number>, key: T) =>
        counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const copies of cards) {
        const own = new Set<string>();
        const formats = new Set<CatalogQuality>();
        let unstated = false;
        for (const labels of copies) {
            if (labels.language) own.add(labels.language);
            if (labels.subtitles) own.add(labels.subtitles);
            if (!labels.language && !labels.subtitles) unstated = true;
            if (labels.quality) formats.add(labels.quality);
        }
        own.forEach((language) => add(languages, language));
        formats.forEach((quality) => add(qualities, quality));
        if (unstated) notStated++;
    }
    return {
        languages: Array.from(languages, ([key, count]) => ({
            key,
            count,
        })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
        notStated,
        qualities: CATALOG_QUALITIES.filter((key) => qualities.has(key)).map(
            (key) => ({ key, count: qualities.get(key) ?? 0 })
        ),
    };
}
