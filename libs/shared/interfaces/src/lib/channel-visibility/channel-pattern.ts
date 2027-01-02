import { foldChannelRuleText } from '../search-text-fold.util';

/** The prefix that switches a pattern to a regular expression. */
const REGEX_PREFIX = 're:';

/**
 * Compiles the pattern syntax of the channel editor. One function serves its
 * search field and the saved rules, so a rule hides exactly what the search
 * showed.
 *
 * - `uhd` matches names that contain the text, ignoring case.
 * - `uhd | 4k` matches either part.
 * - `uk * plus` allows any text in between.
 * - `re:\+\d$` is a regular expression on the name as the provider wrote it.
 *
 * Returns null for an empty pattern and for an invalid expression.
 */
export function compileChannelPattern(
    pattern: string
): ((name: string) => boolean) | null {
    const text = pattern.trim();
    if (text.toLowerCase().startsWith(REGEX_PREFIX)) {
        const source = text.slice(REGEX_PREFIX.length).trim();
        if (!source) return null;
        try {
            const expression = new RegExp(source, 'iu');
            return (name) => expression.test(name);
        } catch {
            return null;
        }
    }
    const alternatives = text
        .split('|')
        .map((part) =>
            foldChannelRuleText(part)
                .split('*')
                .map((piece) => piece.trim())
                .filter(Boolean)
        )
        .filter((pieces) => pieces.length > 0);
    if (alternatives.length === 0) return null;
    return (name) => {
        const folded = foldChannelRuleText(name);
        return alternatives.some((pieces) => containsInOrder(folded, pieces));
    };
}

function containsInOrder(text: string, pieces: readonly string[]): boolean {
    let from = 0;
    for (const piece of pieces) {
        const index = text.indexOf(piece, from);
        if (index < 0) return false;
        from = index + piece.length;
    }
    return true;
}
