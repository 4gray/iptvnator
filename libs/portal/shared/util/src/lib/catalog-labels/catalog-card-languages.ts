import type { CatalogLabels } from './catalog-label.model';

/** One language on a card: what the copies behind it say. */
export interface CatalogCardLanguage {
    readonly code: string;
    /** Every copy that has the language has it as subtitles only. */
    readonly subtitles: boolean;
    /** One of the viewer's own languages. */
    readonly preferred: boolean;
}

/** The viewer's languages first, in their order, then the others as listed. */
export function catalogCardLanguages(
    copies: readonly CatalogLabels[],
    preferred: readonly string[]
): CatalogCardLanguage[] {
    const spoken = new Set<string>();
    const all = new Set<string>();
    for (const { language, subtitles } of copies) {
        if (language) {
            spoken.add(language);
            all.add(language);
        }
        if (subtitles) all.add(subtitles);
    }
    const own = preferred.filter((code) => all.has(code));
    return [
        ...own,
        ...Array.from(all).filter((code) => !own.includes(code)),
    ].map((code) => ({
        code,
        subtitles: !spoken.has(code),
        preferred: own.includes(code),
    }));
}
