import type { ParsedProgram } from './epg-streaming-parser';

const space = String.raw`[ \t\r\n]*`;
const time = String.raw`(\d{14} [+-]\d{4})`;
const times = `start="${time}" stop="${time}"`;
const channelId = String.raw`channel="([\w.:+-]+)"`;
const attributes = `(?:${channelId} )?${times}(?: ${channelId})?`;
// Exclude entities, markup (including ]]>), CR normalization, invalid XML 1.0
// characters and surrogate pairs. SAX handles all of these cases.
const text = String.raw`([^<>&\x00-\x08\x0B-\x1F\uD800-\uDFFF\uFFFE\uFFFF]*)`;
const field = (name: string) =>
    String.raw`${space}<${name}(?: lang="([\w-]*)")?>${text}</${name}>`;
const icon = String.raw`${space}<icon src="([\w.:/%+?=~@#-]+)"${space}/>`;
const episode = String.raw`${space}<episode-num system="([\w.-]*)">${text}</episode-num>`;
const rating = String.raw`${space}<rating system="([\w.-]*)">${space}<value>${text}</value>${space}</rating>`;

// Sticky matching consumes only complete records at the exact cursor.
const simpleProgramme = new RegExp(
    `${space}<programme ${attributes}>` +
        field('title') +
        `(?:${field('desc')})?(?:${field('category')})?` +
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
        const [
            ,
            leadingChannel,
            start,
            stop,
            channel,
            titleLang,
            title,
            descLang,
            desc,
            categoryLang,
            category,
            src,
            episodeSystem,
            episodeNumber,
            system,
            value,
        ] = match;
        const next = simpleProgramme.lastIndex;
        // Exactly one channel is required, either before or after the times.
        if (Boolean(channel) === Boolean(leadingChannel)) break;
        const begin = start === previousStop ? previousEnd : timestamp(start);
        const end = timestamp(stop);
        // A non-empty, invalid stop must never turn into a start-only listing.
        if (!end) break;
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
