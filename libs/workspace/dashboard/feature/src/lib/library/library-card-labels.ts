/** What fits under the narrowest cover on one line, in characters. */
const CAPTION_LENGTH = 24;

/**
 * "English, German +6": the second language only where it fits, the rest
 * counted.
 */
export function libraryLanguageCaption(names: readonly string[]): string {
    const caption = (shown: number): string => {
        const rest = names.length - shown;
        return names.slice(0, shown).join(', ') + (rest > 0 ? ` +${rest}` : '');
    };
    const two = caption(2);
    return two.length <= CAPTION_LENGTH ? two : caption(1);
}
