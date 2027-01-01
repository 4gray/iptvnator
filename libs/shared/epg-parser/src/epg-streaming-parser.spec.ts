import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { SaxesParser } from 'saxes';
import {
    epgProgrammeTitle,
    parseXmltvDate,
    StreamingEpgParser,
    type ParsedChannel,
    type ParsedProgram,
} from './index';

describe('shared XMLTV parser API', () => {
    it('emits default batches in order across timestamp cache rotations', () => {
        vi.stubEnv('IPTVNATOR_DISABLE_EPG_FAST_IMPORT', '0');
        const slots = Array.from({ length: 4100 }, (_, i) =>
            new Date(Date.UTC(2030, 0, 1, 0, i)).toISOString()
        );
        const stamp = (iso: string) =>
            iso.slice(0, 19).replace(/[-T:]/g, '') + ' +0000';
        const programmes = slots
            .slice(1)
            .map(
                (stop, i) =>
                    `<programme start="${stamp(slots[i])}" stop="${stamp(stop)}" channel="a"><title>P${i}</title></programme>`
            );
        const sizes: number[] = [];
        const times: string[] = [];
        const parser = new StreamingEpgParser(
            () => undefined,
            (batch) => {
                sizes.push(batch.length);
                for (const row of batch) times.push(row.start);
            },
            () => undefined
        );
        parser.write('<tv>' + programmes.join('') + programmes[0]);
        expect(sizes).toEqual([1000, 1000, 1000, 1000]);
        parser.write('</tv>');
        expect(parser.finish()).toEqual({
            totalChannels: 0,
            totalPrograms: 4100,
        });
        expect(sizes).toEqual([1000, 1000, 1000, 1000, 100]);
        expect(times).toEqual([...slots.slice(0, -1), slots[0]]);
    });

    it('keeps overlapping sources independent while switching between SAX and simple records', () => {
        const titles: string[][] = [[], []];
        const [first, second] = titles.map(
            (output) =>
                new StreamingEpgParser(
                    () => undefined,
                    (rows) => output.push(...rows.map(epgProgrammeTitle)),
                    () => undefined
                )
        );
        const entry = (text: string) =>
            `<programme channel="a" start="20300101120000 +0000"><title>${text}</title></programme>`;
        first.write(
            '<tv>' +
                entry('A') +
                entry('B') +
                '<programme channel="a" start="20300101130000 +0000"><title><![CDATA[One '
        );
        second.write('<tv>' + entry('C &amp; D') + entry('') + '</tv>');
        second.finish();
        first.write('& Two]]></title></programme></tv>');
        first.finish();
        expect(titles).toEqual([
            ['A', 'B', 'One & Two'],
            ['C & D', 'Unknown'],
        ]);
    });
});

describe('parseXmltvDate', () => {
    it('normalizes XMLTV timestamps with timezone offsets', () => {
        expect(parseXmltvDate('20260415053700 +0000')).toBe(
            '2026-04-15T05:37:00.000Z'
        );
    });

    it('converts positive offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 +0200')).toBe(
            '2026-04-15T03:37:00.000Z'
        );
    });

    it('converts negative offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 -0530')).toBe(
            '2026-04-15T11:07:00.000Z'
        );
    });

    it('keeps the minutes component of zero-hour offsets', () => {
        expect(parseXmltvDate('20260415053700 +0030')).toBe(
            '2026-04-15T05:07:00.000Z'
        );
        expect(parseXmltvDate('20260415053700 -0030')).toBe(
            '2026-04-15T06:07:00.000Z'
        );
    });

    it('handles half-hour and 45-minute offsets', () => {
        expect(parseXmltvDate('20260415053700 +0545')).toBe(
            '2026-04-14T23:52:00.000Z'
        );
    });

    it('treats offset-less timestamps as UTC', () => {
        expect(parseXmltvDate('20260415053700')).toBe(
            '2026-04-15T05:37:00.000Z'
        );
    });

    it.each([
        ['2026-04-15T05:37:00', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15 05:37:00.125', '2026-04-15T05:37:00.125Z'],
        ['2026-04-15T05:37', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15T05:37:00+02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15 05:37:00 +02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15   05:37:00 +02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15', '2026-04-15T00:00:00.000Z'],
        ['2026-04-15T05:37:00+0100', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15T05:37:00z', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15t05:37:00z', '2026-04-15T05:37:00.000Z'],
        ['202604150537 +0000', '2026-04-15T05:37:00.000Z'],
        ['20260415053700 UTC', '2026-04-15T05:37:00.000Z'],
        ['202604150537 BST', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15T05:37 GMT', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15\t05:37:00.0019Z', '2026-04-15T05:37:00.001Z'],
        ['2026-04-15T05:37:00.0019+0100', '2026-04-15T04:37:00.001Z'],
        ['2026-02-31T05:37:00Z', ''],
        ['20260415053700 +9960', ''],
        ['2026-04-15T05:37:00 GMT+0100', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15 05:37:00 +02', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15 05:37:00 EST', '2026-04-15T10:37:00.000Z'],
        ['202604150537 pdt', '2026-04-15T12:37:00.000Z'],
        ['2026-04-15 05:37:00 UNKNOWN', ''],
    ])(
        'keeps ISO timestamps consistent with SQLite for %s',
        (input, expected) => {
            expect(parseXmltvDate(input)).toBe(expected);
        }
    );
});

describe('StreamingEpgParser', () => {
    it('releases large XML chunks while their timestamp keys are still cached', () => {
        // Measure live objects in a fresh isolate, independent of Jest's heap.
        const script = `
            const { StreamingEpgParser } = require('@iptvnator/shared/epg-parser');
            const assert = require('node:assert/strict');
            let seen = 0;
            const parser = new StreamingEpgParser(
                () => {}, rows => { seen += rows.length; }, () => {}, 100, 100
            );
            parser.write('<tv>');
            global.gc();
            const start = process.memoryUsage().heapUsed;
            for (let i = 0; i < 1000; i++) {
                const stamp = new Date(Date.UTC(2099, 0, 1, 0, i)).toISOString();
                const compact = stamp.slice(0, 19).replace(/[-T:]/g, '') + ' +0000';
                parser.write('<programme channel="t" start="' + stamp + '"><title>A</title></programme>' +
                    '<programme start="' + compact + '" stop="20990102000000 +0000" channel="t"><title>' +
                    'x'.repeat(32768) + '</title></programme>');
            }
            global.gc();
            const retained = process.memoryUsage().heapUsed - start;
            parser.write('</tv>');
            parser.finish();
            assert.equal(seen, 2000);
            process.stdout.write(String(retained));
        `;
        const retained = execFileSync(
            process.execPath,
            ['--expose-gc', '--import', 'tsx', '--eval', script],
            {
                encoding: 'utf8',
                env: {
                    ...process.env,
                    IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        );
        // The input exceeds 31 MiB. Allow ample room for keys and parser state.
        expect(Number(retained)).toBeLessThan(8 * 1024 * 1024);
    });

    it('flushes pending channels before the first programme batch', () => {
        const callbackOrder: string[] = [];
        const channelIdsByBatch: string[][] = [];
        const programmeChannelsByBatch: string[][] = [];

        const parser = new StreamingEpgParser(
            (channels: ParsedChannel[]) => {
                callbackOrder.push('channels');
                channelIdsByBatch.push(channels.map((channel) => channel.id));
            },
            (programs: ParsedProgram[]) => {
                callbackOrder.push('programs');
                programmeChannelsByBatch.push(
                    programs.map((program) => program.channel)
                );
            },
            () => undefined
        );

        const xml = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<tv>',
            ...Array.from({ length: 101 }, (_, index) => {
                const id = `channel-${index + 1}`;
                return `<channel id="${id}"><display-name>${id}</display-name></channel>`;
            }),
            '<programme start="20260415053700 +0000" stop="20260415062100 +0000" channel="channel-101"><title>Late channel</title></programme>',
            '</tv>',
        ].join('');

        parser.write(xml);
        parser.finish();

        expect(callbackOrder).toEqual(['channels', 'channels', 'programs']);
        expect(channelIdsByBatch).toEqual([
            Array.from({ length: 100 }, (_, index) => `channel-${index + 1}`),
            ['channel-101'],
        ]);
        expect(programmeChannelsByBatch).toEqual([['channel-101']]);
    });
});

describe('streamed XMLTV programme batches', () => {
    const header =
        '<tv><channel id="test"><display-name>Example</display-name></channel>';
    const programme = (body: string) =>
        `<programme start="20280428120000 +0530" stop="20280428130000 +0530" channel="test">${body}</programme>`;
    const plain = programme('<title>First</title>');
    const channelFirst = (body: string) =>
        `<programme channel="test" start="20280428120000 +0530" stop="20280428130000 +0530">${body}</programme>`;
    const icon = '<icon src="https://img.example.test/show-1.jpg" />';
    const episode = '<episode-num system="xmltv_ns"> 1.2. </episode-num>';
    const illustrated = channelFirst(
        '<title lang="ru"> Серия </title><desc>Summary</desc>' +
            '<category>Drama</category>' +
            icon +
            episode +
            '<rating system="age"><value> 12 </value></rating>'
    );
    const detailed = programme(
        '<title lang="fr"> Été </title>\n<desc>One\ntwo</desc>' +
            '<category lang="en"> News </category><rating system="age"><value> 12 </value></rating>'
    );

    function parse(parts: string[], fast: boolean) {
        vi.stubEnv('IPTVNATOR_DISABLE_EPG_FAST_IMPORT', fast ? '0' : '1');
        const events: unknown[] = [];
        try {
            const parser = new StreamingEpgParser(
                (rows) => events.push(rows),
                (rows) => events.push(rows),
                (channels, programmes) => events.push([channels, programmes]),
                100,
                2
            );
            for (const part of parts) parser.write(part);
            return { stats: parser.finish(), events };
        } finally {
            vi.unstubAllEnvs();
        }
    }

    it('limits pending rows independently of progress and invalid listings', () => {
        const batches: ParsedProgram[][] = [];
        const progress: number[] = [];
        const parser = new StreamingEpgParser(
            () => undefined,
            (rows) => batches.push(rows),
            (_, count) => progress.push(count),
            100,
            4,
            2
        );
        const invalid = plain.replace('20280428130000', '20281328130000');
        parser.write(header + plain + detailed + invalid + illustrated);
        parser.write(plain + detailed + '</tv>');
        expect(parser.finish().totalPrograms).toBe(6);
        expect(batches.map((rows) => rows.map(epgProgrammeTitle))).toEqual([
            ['First', 'Été'],
            ['Серия'],
            ['First', 'Été'],
        ]);
        expect(progress).toEqual([0, 4, 6]);
    });

    it('sends only the first record and the unsupported tail to SAX', () => {
        const tail = programme('<title>Tea &#38; coffee</title>') + '</tv>';
        const xml = [
            header,
            plain,
            detailed,
            illustrated,
            channelFirst('<title>Second</title>'),
            programme('<title>Third</title>' + icon),
            programme('<title>Fourth</title>' + episode),
            plain,
            tail,
        ].join('');
        const reference = parse([xml], false);
        const writes = vi.spyOn(SaxesParser.prototype, 'write');
        try {
            expect(parse([xml], true)).toStrictEqual(reference);
            expect(reference.stats.totalPrograms).toBe(8);
            expect(writes.mock.calls.map(([chunk]) => chunk).join('')).toBe(
                header + plain + tail
            );
            writes.mockClear();
            parse([xml], false);
            expect(writes.mock.calls.map(([chunk]) => chunk).join('')).toBe(
                xml
            );
        } finally {
            writes.mockRestore();
        }
    });

    it.each([
        '<icon src="a&amp;b" />',
        '<icon src="poster" width="32" height="48"/>',
        icon + icon,
        '<episode-num system="test">A &#x26; B</episode-num>',
        episode + episode,
    ])('preserves unsupported metadata via SAX (case %#)', (metadata) => {
        const xml =
            header +
            plain +
            channelFirst('<title>Test</title>' + metadata) +
            illustrated +
            '</tv>';
        expect(parse([xml], true)).toStrictEqual(parse([xml], false));
    });

    it('matches SAX across empty fields, missing stops and the next valid listing', () => {
        const open = channelFirst('<title>Open</title>' + icon).replace(
            ' stop="20280428130000 +0530"',
            ''
        );
        const xml =
            header +
            plain +
            open +
            programme('<title>Empty</title><desc /><category/>') +
            programme('<title>Mixed</title><desc lang="fr"/><category />') +
            plain.replace('20280428130000', '20280230130000') +
            detailed +
            '</tv>';
        const reference = parse([xml], false);
        expect(parse([xml], true)).toStrictEqual(reference);
        for (const marker of ['<category/>', '<desc />', 'Open']) {
            const cut = xml.indexOf(marker) + 2;
            expect(
                parse([xml.slice(0, cut), xml.slice(cut)], true)
            ).toStrictEqual(reference);
        }
    });

    it('matches SAX for adjacent slots, gaps and different UTC offsets', () => {
        const adjacent = illustrated
            .replace('130000 +0530', '140000 +0530')
            .replace('120000 +0530', '130000 +0530');
        const shifted = plain
            .replace('130000 +0530', '150000 +0000')
            .replace('120000 +0530', '140000 +0000');
        const xml =
            header + plain + detailed + adjacent + shifted + plain + '</tv>';
        expect(parse([xml], true)).toStrictEqual(parse([xml], false));
    });

    it('leaves missing and duplicate channel attributes to SAX', () => {
        const missing = illustrated.replace(' channel="test"', '');
        const duplicate = plain.replace(
            '<programme ',
            '<programme channel="other" '
        );
        const xml = header + plain + missing + detailed + '</tv>';
        expect(parse([xml], true)).toStrictEqual(parse([xml], false));
        const malformed = header + plain + duplicate + '</tv>';
        expect(() => parse([malformed], true)).toThrow();
        expect(() => parse([malformed], false)).toThrow();
    });

    it('matches SAX fields, batch order and progress across mixed records and chunk boundaries', () => {
        const mixed = [
            header,
            plain,
            detailed,
            illustrated,
            programme(
                '<title>Tea &amp; coffee</title><title lang="es">Té</title><icon src="icon"/>'
            ),
            plain.replace('20280428130000', '20280230130000'),
            plain.replace('20280428120000', '20280428126000'),
            plain.replace(' stop="20280428130000 +0530"', ''),
            detailed,
            programme('<title>☀️ 🌍\r\n A &#x26; B</title>'),
            plain,
            detailed,
            '</tv>',
        ].join('\r\n');
        const reference = parse([mixed], false);
        expect(reference.stats).toEqual({
            totalChannels: 1,
            totalPrograms: 11,
        });
        for (const size of [1, 7, 131, 511, mixed.length]) {
            const parts = [];
            for (let i = 0; i < mixed.length; i += size) {
                parts.push(mixed.slice(i, i + size));
            }
            expect(parse(parts, true)).toEqual(reference);
        }
    });

    function expectSaxInput(xml: string, expected: string) {
        const reference = parse([xml], false);
        const writes = vi.spyOn(SaxesParser.prototype, 'write');
        try {
            expect(parse([xml], true)).toStrictEqual(reference);
            expect(writes.mock.calls.map(([chunk]) => chunk).join('')).toBe(
                expected
            );
        } finally {
            writes.mockRestore();
        }
        return reference;
    }

    it('decodes predefined entities once and keeps adjacent CDATA literal', () => {
        const encoded = channelFirst(
            '<title lang="fr"> &quot;Tea&quot; &amp; &apos;coffee&apos; </title>' +
                '<desc>&lt;tag&gt;&amp;lt;&amp;amp;</desc>' +
                '<category>&amp;&amp;</category>' +
                '<episode-num system="onscreen">A &amp; B</episode-num>' +
                '<rating system="age"><value>&gt; 6</value></rating>'
        );
        const mixed = programme(
            '<title><![CDATA[&quot;&raw;]]></title><desc>&amp;quot;</desc>'
        );
        const prefix = header + plain;
        const xml = prefix + encoded + mixed + detailed + '</tv>';
        const reference = expectSaxInput(xml, prefix + '</tv>');
        for (let i = 1; i < encoded.length; i++) {
            const cut = prefix.length + i;
            expect(
                parse([xml.slice(0, cut), xml.slice(cut)], true)
            ).toStrictEqual(reference);
        }
    });

    it('leaves mixed numeric references to SAX and resumes at the next record', () => {
        const prefix =
            header +
            plain +
            programme(
                '<title>&quot;A&#x26;B&quot;</title><desc>&amp; &#38;</desc>'
            );
        expectSaxInput(prefix + detailed + '</tv>', prefix + '</tv>');
    });

    it('skips SAX for complete CDATA fields and keeps their text literal', () => {
        const listing = channelFirst(
            '<title lang="fr"><![CDATA[ Café &amp; <HD> ]]></title>' +
                '<desc><![CDATA[Line 1\n</programme> & line 2]]></desc>' +
                '<category lang="en"><![CDATA[]]></category>' +
                icon +
                '<episode-num system="onscreen"><![CDATA[ S1 E2 ]]></episode-num>' +
                '<rating system="age"><value><![CDATA[ 6+ ]]></value></rating>'
        );
        const mixed = programme(
            '<title>Text</title><desc><![CDATA[<br>]]></desc>'
        );
        // Start in the ordinary text matcher, switch on the first section,
        // then accept both forms until the end of the run.
        const prefix = header + plain + detailed;
        const xml = prefix + listing + mixed + detailed + '</tv>';
        const reference = expectSaxInput(xml, header + plain + '</tv>');
        for (let i = 1; i < listing.length; i++) {
            const cut = prefix.length + i;
            expect(
                parse([xml.slice(0, cut), xml.slice(cut)], true)
            ).toStrictEqual(reference);
        }
    });

    it.each([
        'Before <![CDATA[after]]>',
        '<![CDATA[first]]><![CDATA[second]]>',
        '<![CDATA[one] two]]>',
        '<![CDATA[one\r\ntwo]]>',
        '<![CDATA[🎬]]>',
    ])(
        'leaves complex CDATA with SAX and resumes at the next listing (case %#)',
        (text) => {
            const prefix = header + plain + programme(`<title>${text}</title>`);
            const xml = prefix + illustrated + '</tv>';
            expectSaxInput(xml, prefix + '</tv>');
        }
    );

    it('reads channel names and programme texts from CDATA sections', () => {
        const xml =
            '<tv><channel id="test"><display-name><![CDATA[Arts & Culture]]></display-name></channel>' +
            plain +
            programme(
                '<title lang="en"><![CDATA[Tom & Jerry <HD>]]></title>' +
                    '<desc>Part 1 &amp; <![CDATA[2 & 3]]><![CDATA[ & 4]]></desc>' +
                    '<category>\n<![CDATA[Kids]]>\n</category>' +
                    '<episode-num system="onscreen"><![CDATA[S1 E2]]></episode-num>' +
                    '<rating system="age"><value><![CDATA[6+]]></value></rating>'
            ) +
            detailed +
            '</tv>';
        const reference = parse([xml], false);
        expect(reference.events).toEqual(
            expect.arrayContaining([
                [
                    expect.objectContaining({
                        displayName: [{ lang: '', value: 'Arts & Culture' }],
                    }),
                ],
                expect.arrayContaining([
                    expect.objectContaining({
                        title: [{ lang: 'en', value: 'Tom & Jerry <HD>' }],
                        desc: [{ lang: '', value: 'Part 1 & 2 & 3 & 4' }],
                        category: [{ lang: '', value: 'Kids' }],
                        episodeNum: [{ system: 'onscreen', value: 'S1 E2' }],
                        rating: [{ system: 'age', value: '6+' }],
                    }),
                ]),
            ])
        );
        for (const size of [1, 7, 131, xml.length]) {
            const parts = [];
            for (let i = 0; i < xml.length; i += size) {
                parts.push(xml.slice(i, i + size));
            }
            expect(parse(parts, true)).toEqual(reference);
        }
    });

    it('requires an actual SAX close directly inside tv before consuming a record', () => {
        const decoy = '</programme>' + detailed;
        const xml =
            header +
            plain +
            `<!--${decoy}--><![CDATA[${decoy}]]><?test ${decoy}?>` +
            plain +
            detailed +
            '</tv>';
        const result = parse([xml], true);
        expect(result.stats.totalPrograms).toBe(3);
        expect(result).toEqual(parse([xml], false));
    });

    it.each(['', '\n', '\r', '\r\n'])(
        'preserves the SAX error location after accelerated records (case %#)',
        (gap) => {
            const xml =
                header +
                plain +
                gap +
                detailed +
                gap +
                programme('<title><![CDATA[First\nSecond]]></title>') +
                gap +
                illustrated +
                '<bad></tv>';
            const message = (fast: boolean) => {
                try {
                    parse([xml], fast);
                } catch (error) {
                    return (error as Error).message;
                }
                throw new Error('Malformed document was accepted');
            };
            expect(message(true)).toEqual(message(false));
        }
    );

    it('leaves XML 1.1 newline handling to SAX', () => {
        const xml =
            '<?xml version="1.1"?>' +
            header +
            plain +
            programme('<title>a\u0085b\u2028c</title>') +
            '</tv>';
        expect(parse([xml], true)).toEqual(parse([xml], false));
    });

    it.each([
        '<title>unescaped & text</title>',
        '<title>&amp; &missing;</title>',
        '<title>&quot</title>',
        '<title>&AMP;</title>',
        '<title>&lt;ok&gt;</title><desc>&amp; &bad</desc>',
        '<title>bad ]]></title>',
        '<title><![CDATA[bad\u0000text]]></title>',
        '<title><![CDATA[open</title>',
        '<title><![CDATA[closed]]><bad></title>',
        '<title>bad\u0000</title>',
        '<title>bad\uffff</title>',
        '<title>bad</desc>',
        '<title lang="en" lang="fr">duplicate</title>',
        '<title>Test</title><icon src="bad&"/>',
        '<title>Test</title><episode-num system="test">bad ]]></episode-num>',
    ])('rejects malformed markup after a complete batch (case %#)', (body) => {
        const xml =
            header + plain + detailed + programme(body) + plain + '</tv>';
        expect(() => parse([xml], true)).toThrow();
        expect(() => parse([xml], false)).toThrow();
    });
});
