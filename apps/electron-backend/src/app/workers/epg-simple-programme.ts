import type { ParsedProgram } from './epg-streaming-parser';

const space = String.raw`[ \t\r\n]*`;
const time = String.raw`(\d{14} [+-]\d{4})`;
// Exclude entities, markup (including ]]>), CR normalization, invalid XML 1.0
// characters and surrogate pairs. SAX handles all of these cases.
const text = String.raw`([^<>&\x00-\x08\x0B-\x1F\uD800-\uDFFF\uFFFE\uFFFF]*)`;
const field = (name: string) =>
    String.raw`${space}<${name}(?: lang="([\w-]*)")?>${text}</${name}>`;
const rating = String.raw`${space}<rating system="([\w.-]*)">${space}<value>${text}</value>${space}</rating>`;

// Sticky matching consumes only complete records at the exact cursor.
const simpleProgramme = new RegExp(
    String.raw`${space}<programme start="${time}" stop="${time}" channel="([\w.:+-]+)">` +
        field('title') +
        `(?:${field('desc')})?(?:${field('category')})?(?:${rating})?` +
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
    while (from < chunk.length) {
        simpleProgramme.lastIndex = from;
        const match = simpleProgramme.exec(chunk);
        if (!match) break;
        const [
            ,
            start,
            stop,
            channel,
            titleLang,
            title,
            descLang,
            desc,
            categoryLang,
            category,
            system,
            value,
        ] = match;
        const next = simpleProgramme.lastIndex;
        const begin = timestamp(start);
        const end = timestamp(stop);
        // A non-empty, invalid stop must never turn into a start-only listing.
        if (!end) break;
        from = next;
        accept({
            start: begin,
            stop: end,
            channel,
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
            episodeNum: [],
            icon: [],
            rating:
                value === undefined ? [] : [{ system, value: value.trim() }],
        });
    }
    return from;
}
