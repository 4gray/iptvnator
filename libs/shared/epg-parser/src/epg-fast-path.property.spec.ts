import * as fc from 'fast-check';
import { StreamingEpgParser } from './index';

// Generated guides: a fixed seed keeps CI repeatable, and a failure prints
// the shrunk counterexample to copy into an ordinary example test.
const RUN = { seed: 20270102, numRuns: 2000 };

/** Everything a consumer sees of one import, or the fact that it failed. */
function read(chunks: readonly string[], fast: boolean): unknown {
    vi.stubEnv('IPTVNATOR_DISABLE_EPG_FAST_IMPORT', fast ? '0' : '1');
    const channels: unknown[] = [];
    const programmes: unknown[] = [];
    try {
        const parser = new StreamingEpgParser(
            (batch) => channels.push(...batch),
            (batch) => programmes.push(...batch),
            () => undefined,
            3,
            4
        );
        for (const chunk of chunks) parser.write(chunk);
        return { channels, programmes, totals: parser.finish() };
    } catch {
        return 'rejected';
    }
}

// Mostly well-formed text. The rare pieces are the ones the fast path must
// leave to SAX or that make the whole document invalid.
const piece = fc.oneof(
    {
        weight: 30,
        arbitrary: fc.constantFrom(
            'a',
            'Z',
            ' ',
            '  ',
            '\n',
            '\t',
            '\u00a0',
            '&amp;',
            '&lt;',
            '&quot;',
            '&apos;',
            '&amp;lt;',
            '"',
            'é',
            'Я',
            '<![CDATA[x]]>',
            '<![CDATA[ a&amp;b <i> ]]>'
        ),
    },
    {
        weight: 3,
        arbitrary: fc.constantFrom(
            '\r\n',
            '\u2028',
            '&#65;',
            '>',
            ']',
            ']]',
            '😀',
            '<![CDATA[a]b]]>',
            '<!--c-->'
        ),
    },
    { weight: 1, arbitrary: fc.constantFrom('&', '\u0001', '<') }
);
const text = fc.array(piece, { maxLength: 4 }).map((parts) => parts.join(''));
const pad = (value: number) => String(value).padStart(2, '0');
const odd = fc
    .tuple(
        fc.constantFrom(0, 2, 13),
        fc.constantFrom(0, 29, 31, 32),
        fc.constantFrom(0, 24),
        fc.constantFrom(59, 60),
        fc.constantFrom('+0000', '-0530', '+2400', '+0060')
    )
    .map(
        ([month, day, hour, minute, zone]) =>
            `2027${pad(month)}${pad(day)}${pad(hour)}${pad(minute)}00 ${zone}`
    );
// Adjacent listings usually share a boundary, and a few times are impossible.
const time = fc.oneof(
    {
        weight: 8,
        arbitrary: fc.constantFrom(
            '20270102060000 +0000',
            '20270102070000 +0000',
            '20270131233000 +0100',
            '20270102070000 -0530'
        ),
    },
    { weight: 1, arbitrary: odd }
);
const space = fc.constantFrom('', '', ' ', '\n', '\r\n', '\t');
const lang = fc.constantFrom('', '', ' lang="en"', ' lang=""', " lang='en'");
const maybe = <T>(value: fc.Arbitrary<T>) =>
    fc.option(value, { nil: undefined, freq: 2 });
const field = (name: string) =>
    fc
        .tuple(lang, text, fc.constantFrom(0, 0, 0, 1))
        .map(([attribute, value, empty]) =>
            empty ? `<${name}/>` : `<${name}${attribute}>${value}</${name}>`
        );
const programme = fc
    .record({
        channelFirst: fc.boolean(),
        channel: fc.constantFrom(
            'c1',
            'c1',
            'a.b:c+d-e',
            'a.b:c+d-e',
            'ц3',
            ''
        ),
        start: time,
        stop: maybe(time),
        title: field('title'),
        desc: maybe(field('desc')),
        category: maybe(field('category')),
        icon: maybe(
            fc.constantFrom(
                '<icon src="http://img.example.test/a.png"/>',
                '<icon src="http://img.example.test/a.png" />',
                '<icon src="http://img.example.test/a b.png"/>',
                '<icon src="http://img.example.test/a.png" width="5"/>'
            )
        ),
        episode: maybe(
            text.map(
                (value) =>
                    `<episode-num system="onscreen">${value}</episode-num>`
            )
        ),
        rating: maybe(
            text.map(
                (value) => `<rating system="x"><value>${value}</value></rating>`
            )
        ),
        gaps: fc.array(space, { minLength: 7, maxLength: 7 }),
        swap: fc.constantFrom(false, false, false, true),
    })
    .map((item) => {
        const times = `start="${item.start}"${item.stop === undefined ? '' : ` stop="${item.stop}"`}`;
        const channel = `channel="${item.channel}"`;
        const children = [
            item.title,
            item.desc,
            item.category,
            item.icon,
            item.episode,
            item.rating,
        ].filter((child): child is string => child !== undefined);
        // Out of the usual order the record must fall back to SAX.
        if (item.swap && children.length > 2) children.reverse();
        return (
            `<programme ${item.channelFirst ? `${channel} ${times}` : `${times} ${channel}`}>` +
            children.map((child, index) => item.gaps[index] + child).join('') +
            `${item.gaps[6]}</programme>`
        );
    });
const guide = fc
    .tuple(
        fc.constantFrom(
            '<?xml version="1.0" encoding="UTF-8"?>\n',
            '',
            '<?xml version="1.1"?>'
        ),
        fc.boolean(),
        fc.array(fc.tuple(programme, space), { minLength: 2, maxLength: 8 })
    )
    .map(
        ([declaration, withChannel, programmes]) =>
            `${declaration}<tv>` +
            (withChannel
                ? '<channel id="c1"><display-name>A</display-name></channel>'
                : '') +
            programmes.map(([item, gap]) => item + gap).join('') +
            '</tv>'
    );
/** Cuts the text at the given positions, like network chunks would. */
function pieces(value: string, cuts: readonly number[]): string[] {
    const at = [...new Set(cuts.map((cut) => cut % (value.length + 1)))].sort(
        (a, b) => a - b
    );
    return [...at, value.length].map((end, index) =>
        value.slice(index ? at[index - 1] : 0, end)
    );
}

describe('StreamingEpgParser, generated guides', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('reads the same rows on the fast path as with SAX alone', async () => {
        await fc.assert(
            fc.property(guide, (xml) => {
                expect(read([xml], true)).toEqual(read([xml], false));
            }),
            RUN
        );
    });

    it('reads the same rows however the text is cut into chunks', async () => {
        await fc.assert(
            fc.property(
                guide,
                fc.array(fc.nat(), { maxLength: 5 }),
                (xml, cuts) => {
                    expect(read(pieces(xml, cuts), true)).toEqual(
                        read([xml], true)
                    );
                }
            ),
            RUN
        );
    });

    it('reads a cut-off guide the same on both paths', async () => {
        await fc.assert(
            fc.property(guide, fc.nat(), (xml, cut) => {
                const partial = xml.slice(0, cut % (xml.length + 1));
                expect(read([partial], true)).toEqual(read([partial], false));
            }),
            RUN
        );
    });
});
