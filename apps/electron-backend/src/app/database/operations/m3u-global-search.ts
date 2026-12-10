import {
    buildCompoundLikePatterns,
    buildLikePatterns,
    buildM3uPayloadCompoundPatterns,
    buildM3uPayloadTextFieldPatterns,
    getSearchWordPlans,
    isShortSearchTokenGroup,
} from './content-search.util';

export const M3U_PLAYLIST_TYPES = ['m3u-file', 'm3u-text', 'm3u-url'] as const;

export interface M3uPlaylistSearchRow {
    id: string;
    name: string;
    payload: string | null;
    /**
     * The playlist's `playlist_document_meta`: fields saved without the
     * channels, which supersede the document's (hidden groups, here).
     */
    documentMeta?: string | null;
}

/** A condition as SQL text with `?` placeholders and their values. */
export interface M3uPayloadSearchSql {
    text: string;
    params: string[];
}

/**
 * The fast prefilter searches the raw payload with fewer LIKE patterns. Both
 * modes keep the token and compound-word alternatives and leave field matching
 * and ranking to the channel scorer. `column` is the SQL expression of the
 * stored document; the result is `1` when the term has no searchable word.
 */
export function buildM3uPayloadSearchSql(
    searchTerm: string,
    column: string,
    broad = isM3uBroadPrefilterEnabled()
): M3uPayloadSearchSql {
    const params: string[] = [];
    const anyOf = (patterns: readonly string[]): string => {
        params.push(...patterns);
        return `(${patterns.map(() => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`;
    };
    let groupIndex = 0;

    const words = getSearchWordPlans(searchTerm).map((plan) => {
        const tokenArm = plan.tokenGroups
            .map((tokens) => {
                const mode =
                    groupIndex === 0 && isShortSearchTokenGroup(tokens)
                        ? 'prefix'
                        : 'contains';
                groupIndex += 1;
                return anyOf(
                    tokens.flatMap((token) =>
                        broad
                            ? buildLikePatterns(token, 'contains')
                            : buildM3uPayloadTextFieldPatterns(token, mode)
                    )
                );
            })
            .join(' AND ');
        if (plan.compound === null) {
            return `(${tokenArm})`;
        }
        const compound = anyOf(
            broad
                ? buildCompoundLikePatterns(plan.compound)
                : buildM3uPayloadCompoundPatterns(plan.compound)
        );
        return `((${tokenArm}) OR ${compound})`;
    });
    return { text: words.length > 0 ? words.join(' AND ') : '1', params };
}

export function isM3uBroadPrefilterEnabled(): boolean {
    return process.env['IPTVNATOR_DISABLE_M3U_BROAD_PREFILTER'] !== '1';
}
