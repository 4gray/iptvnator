import { asName } from './language';
// IPTV providers sometimes place a decorative flag, icon or private-use
// separator between a language prefix and the actual title. Older TV fonts
// may display that token as an empty square. Change the display copy only:
// keep the prefix, all title text, accents, scripts, and exact provider IDs.
// Explicit UTF-16 ranges avoid Unicode property escapes on Chromium 53.
const prefixedDecoration =
    /^([A-Z]{2,3}|\[[A-Z]{2,3}\])[ \t]*(?:(?:[\u2500-\u27BF\uE000-\uF8FF\uFFFD]|\uD83C[\uDDE6-\uDDFF\uDF00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDD00-\uDFFF])[\uFE0E\uFE0F\u200D]*)+[ \t]*/;

// U+22C6 STAR OPERATOR appears in provider language-tagged names but is not
// included in the bundled TV font. Retain its visible meaning with ASCII *.
// Restrict the substitution to the prefix separator, not stars in a title.
const prefixedStar = /^([A-Z]{2,3}|\[[A-Z]{2,3}\])[ \t]+\u22C6[ \t]+(?=\S)/;

/** The display copy of a provider title; it is a name, so it is never translated. */
export function tvDisplayTitle(raw: string): string {
    return asName(cleanTitle(raw));
}
function cleanTitle(raw: string): string {
    if (prefixedStar.test(raw)) return raw.replace(prefixedStar, '$1 * ');
    const prefix = prefixedDecoration.exec(raw);
    if (!prefix) return raw;
    const title = raw.slice(prefix[0].length);
    return title.trim() ? prefix[1] + ' ' + title : raw;
}
