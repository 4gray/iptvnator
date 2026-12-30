/** Locale-invariant accent and case fold for user-entered search text.
 * The NFD fold matches the treatment of diacritics in TV title search and
 * SQLite's folding FTS index. Recompose after stripping accents so a partial
 * Hangul or kana syllable cannot match a different syllable in a substring
 * search. Preserve punctuation and whitespace: these
 * are substring filters, not title identity normalization. The printable
 * ASCII fast path avoids normalization for most searches and catalogue rows.
 * Dotless Turkish i remains a distinct letter; never use toLocaleLowerCase.
 */
const COMBINING_MARKS_REGEXP = /[\u0300-\u036f]/g;
const NON_PRINTABLE_ASCII_REGEXP = /[^ -~]/;

export function foldSearchText(value: string): string {
    const lowered = value.toLowerCase();
    return NON_PRINTABLE_ASCII_REGEXP.test(lowered)
        ? lowered
              .normalize('NFD')
              .replace(COMBINING_MARKS_REGEXP, '')
              .normalize('NFC')
        : lowered;
}

/** Existing persisted channel visibility rules use case-only matching. Keep
 * their original NFC behavior separate from accent-insensitive browsing so an
 * application update cannot expand the reach of a saved hide rule.
 */
export function foldChannelRuleText(value: string): string {
    const lowered = value.toLowerCase();
    return NON_PRINTABLE_ASCII_REGEXP.test(lowered)
        ? lowered.normalize('NFC').replace(COMBINING_MARKS_REGEXP, '')
        : lowered;
}
