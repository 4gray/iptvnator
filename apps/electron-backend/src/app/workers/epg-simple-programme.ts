import type { ParsedProgram } from './epg-streaming-parser';

const space = String.raw`[ \t\r\n]*`;
// Expand the fixed widths once. This avoids counted loops in the hot
// matcher, especially for short listings without adjacent timestamps.
const digit = String.raw`\d`;
const time = `(${digit.repeat(14)} [+-]${digit.repeat(4)})`;
const times = `start="${time}"(?: stop="${time}")?`;
const channelId = String.raw`channel="([\w.:+-]+)"`;
const attributes = `(?:${channelId} )?${times}(?: ${channelId})?`;
// Exclude entities, markup (including ]]>), CR normalization, invalid XML 1.0
// characters and surrogate pairs. SAX handles all of these cases.
const text = String.raw`([^<>&\x00-\x08\x0B-\x1F\uD800-\uDFFF\uFFFE\uFFFF]*)`;
const lang = String.raw`(?: lang="([\w-]*)")?`;
const field = (name: string) => `${lang}>${text}</${name}>`;
// Capture the empty tag separately. SAX emits one empty value for <desc/>
// and no values at all for an omitted description (likewise for category).
const optionalField = (name: string) =>
    `(?:${space}<${name}(?:${field(name)}|${space}(/>)))?`;
const icon = String.raw`${space}<icon src="([\w.:/%+?=~@#-]+)"${space}/>`;
const episode = String.raw`${space}<episode-num system="([\w.-]*)">${text}</episode-num>`;
const rating = String.raw`${space}<rating system="([\w.-]*)">${space}<value>${text}</value>${space}</rating>`;

// Sticky matching consumes only complete records at the exact cursor.
const simpleProgramme = new RegExp(
    `${space}<programme ${attributes}>` +
        `${space}<title${field('title')}` +
        optionalField('desc') +
        optionalField('category') +
        `(?:${icon})?(?:${episode})?(?:${rating})?` +
        space +
        '</programme>',
    'y'
);

export function readSimpleProgrammes(
    chunk: string,
    from: number,
    timestamp: (raw: string) => string,
    accept: (programme: ParsedProgram) => void
): number {
    // Adjacent listings often share a boundary. Only retain it for this chunk.
    let previousStop = '';
    let previousEnd = '';
    while (from < chunk.length) {
        simpleProgramme.lastIndex = from;
        const match = simpleProgramme.exec(chunk);
        if (!match) break;
        // Index captures directly to avoid iterating the match for every listing.
        const leadingChannel = match[1];
        const start = match[2];
        const stop = match[3];
        const channel = match[4];
        const titleLang = match[5];
        const title = match[6];
        const descLang = match[7];
        const desc = match[9] ? '' : match[8];
        const categoryLang = match[10];
        const category = match[12] ? '' : match[11];
        const src = match[13];
        const episodeSystem = match[14];
        const episodeNumber = match[15];
        const system = match[16];
        const value = match[17];
        const next = simpleProgramme.lastIndex;
        // Exactly one channel is required, either before or after the times.
        if (Boolean(channel) === Boolean(leadingChannel)) break;
        const begin = start === previousStop ? previousEnd : timestamp(start);
        const end = stop ? timestamp(stop) : '';
        // A non-empty, invalid stop must never turn into a start-only listing.
        if (stop && !end) break;
        previousStop = stop;
        previousEnd = end;
        from = next;
        accept({
            start: begin,
            stop: end,
            channel: channel ?? leadingChannel,
            title: [{ lang: titleLang || '', value: title.trim() }],
            desc:
                desc === undefined
                    ? []
                    : [{ lang: descLang || '', value: desc.trim() }],
            category:
                category === undefined
                    ? []
                    : [{ lang: categoryLang || '', value: category.trim() }],
            date: '',
            episodeNum:
                episodeNumber === undefined
                    ? []
                    : [{ system: episodeSystem, value: episodeNumber.trim() }],
            icon: src ? [{ src, width: undefined, height: undefined }] : [],
            rating:
                value === undefined ? [] : [{ system, value: value.trim() }],
        });
    }
    return from;
}
