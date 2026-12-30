/**
 * The trigram FTS index cannot express a one/two-character title prefix.
 * Expand canonical Latin-1/Extended-A accents instead, with a fixed bound
 * independent of user input. Every GLOB starts with literal text and can use
 * the raw B-tree title index. The arms are disjoint: the first character (or
 * its decomposed cluster) must be followed immediately by a second letter.
 * A decomposed final character is already covered by its plain prefix.
 */
const shortLatin = /^[a-z0-9]{1,2}$/;
const fold = (value: string) =>
    value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

let variants: Map<string, Set<string>> | undefined;

function latinVariants() {
    if (variants) return variants;
    const result = new Map<string, Set<string>>();
    for (let code = 0x30; code <= 0x17f; code += 1) {
        const character = String.fromCharCode(code);
        const key = fold(character);
        if (key.length !== 1 || !shortLatin.test(key)) continue;
        const group = result.get(key) ?? new Set<string>();
        group.add(character);
        group.add(character.normalize('NFD'));
        result.set(key, group);
    }
    variants = result;
    return result;
}

/** Null means keep the original exact-prefix fallback for other scripts and
 * unsupported characters. Do not approximate a distinct alphabet or truncate
 * a generated union. Canonically equivalent input produces identical arms.
 */
export function buildFoldedLatinPrefixPatterns(
    tokens: readonly string[]
): string[] | null {
    const text = fold(tokens[0] ?? '');
    if (!shortLatin.test(text)) return null;
    const groups = latinVariants();
    if (
        !tokens.every(
            (token) =>
                fold(token) === text &&
                [...token.normalize('NFC')].every((character, index) =>
                    groups.get(text[index])?.has(character)
                )
        )
    )
        return null;
    // The table includes every ASCII letter and digit, so each validated
    // key has at least its literal form. The tests bound every group.
    const first = [...groups.get(text[0])!];
    const singleLetters = (items: string[]) =>
        items.filter((item) => item.length === 1);
    if (text.length === 1)
        return singleLetters(first).map((item) => `${item}*`);
    const second = singleLetters([...groups.get(text[1])!]).join('');
    return first.map((item) => `${item}[${second}]*`);
}
