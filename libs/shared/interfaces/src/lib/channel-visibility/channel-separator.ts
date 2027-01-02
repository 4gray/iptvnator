/**
 * Characters providers draw a heading with, and the one that closes a run
 * where it differs from the one that opened it.
 */
const DECORATION = '#=*_~-+|•●■□▬─━═★☆◆◇<>[](){}';
const CLOSING: Readonly<Record<string, string>> = {
    '<': '>',
    '>': '<',
    '[': ']',
    '(': ')',
    '{': '}',
};
const MIN_RUN = 3;

/**
 * Whether a live channel's name is a heading the provider put into its list,
 * such as `##### SPORT #####` or `=== 4K ===`: the name starts with three or
 * more of one decoration character and ends the same way, or is nothing else.
 * Such an entry has no stream behind it.
 */
export function isSeparatorChannelName(name: string): boolean {
    const text = name.trim();
    const first = text[0];
    if (text.length < MIN_RUN || !DECORATION.includes(first)) return false;
    let lead = 1;
    while (lead < text.length && text[lead] === first) lead++;
    if (lead < MIN_RUN) return false;
    if (lead === text.length) return true;
    const last = CLOSING[first] ?? first;
    let tail = 0;
    while (text[text.length - 1 - tail] === last) tail++;
    return tail >= MIN_RUN;
}
