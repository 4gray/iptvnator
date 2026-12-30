import type { LibraryCopy, LibraryQuality } from '@iptvnator/shared/interfaces';

const QUALITY_ORDER: readonly (LibraryQuality | null)[] = [
    '4K',
    'FHD',
    'HD',
    null,
    'SD',
];

/** Lower opens first; null never opens (an expired or disabled account). */
export type LibrarySourceRank = (copy: {
    readonly playlistId: string;
}) => { readonly group: number; readonly order: number } | null;

/**
 * The copies of one title in the order to offer them: a source that
 * answers before one that does not, then the viewer's languages in the
 * order they were picked, then the better picture. Copies in a source that
 * plays nothing are left out unless there is no other.
 */
export function orderLibraryCopies(
    copies: readonly LibraryCopy[],
    rankOf: LibrarySourceRank,
    languages: readonly string[]
): LibraryCopy[] {
    const languageOrder = (copy: LibraryCopy): number => {
        const sound = languages.indexOf(copy.language ?? '');
        if (sound >= 0) return sound;
        const subtitles = languages.indexOf(copy.subtitles ?? '');
        return subtitles >= 0
            ? languages.length + subtitles
            : 2 * languages.length;
    };
    const ranked = copies.map((copy, index) => ({
        copy,
        index,
        rank: rankOf(copy),
    }));
    const playable = ranked.filter((entry) => entry.rank !== null);
    return (playable.length ? playable : ranked)
        .sort(
            (a, b) =>
                (a.rank?.group ?? 9) - (b.rank?.group ?? 9) ||
                languageOrder(a.copy) - languageOrder(b.copy) ||
                (a.rank?.order ?? 9) - (b.rank?.order ?? 9) ||
                QUALITY_ORDER.indexOf(a.copy.quality) -
                    QUALITY_ORDER.indexOf(b.copy.quality) ||
                a.index - b.index
        )
        .map((entry) => entry.copy);
}
