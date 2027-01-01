import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';

/** Keep literal partial searches and admit equivalent punctuation/diacritics. */
export function catalogTitleMatcher(
    query: string,
    normalizeTitle: (title: string) => string = (title) =>
        normalizeTitleKeys(title).exact
): (title: string) => boolean {
    const literal = query.toLowerCase();
    const normalized = normalizeTitleKeys(query).exact;
    return (title) =>
        title.toLowerCase().includes(literal) ||
        (!!normalized && normalizeTitle(title).includes(normalized));
}
