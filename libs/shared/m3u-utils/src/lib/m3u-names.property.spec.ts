import * as fc from 'fast-check';
import parser from 'iptv-playlist-parser';
import { buildM3uPlaylist } from './m3u-writer.util';
import { stripCountryPrefix } from './strip-country-prefix.util';

// Generated names: a fixed seed keeps CI repeatable, and a failure prints
// the shrunk counterexample to copy into an ordinary example test.
const RUN = { seed: 20270102, numRuns: 500 };

const text = (pieces: readonly string[]) =>
    fc
        .array(fc.constantFrom(...pieces), { minLength: 1, maxLength: 4 })
        .map((parts) => parts.join(''));

// Text with `key="value"` inside a title reads back as an attribute, a
// limit of the M3U format itself, so "=" stays out of the generated names.
const label = text([
    'News',
    'Первый',
    'One Two',
    ',',
    ', ',
    '"',
    "'",
    '#',
    '|',
    ';',
    ' - ',
    ':',
    'é',
    '  ',
    '\t',
    '(HD)',
    '[4K]',
    '-1',
    '&',
]);
const url = fc.constantFrom(
    'http://stream.example.test/live/1.m3u8',
    'https://stream.example.test/a b.ts',
    'http://stream.example.test/p?a=1&b=2,3',
    'udp://@239.0.0.1:1234'
);
const maybe = <T>(value: fc.Arbitrary<T>) =>
    fc.option(value, { nil: undefined });
const entry = fc.record({
    name: label,
    url,
    group: maybe(label),
    tvgId: maybe(label),
    logo: maybe(
        fc.constantFrom(
            'http://img.example.test/l.png',
            'http://img.example.test/l,1.png'
        )
    ),
    userAgent: maybe(fc.constantFrom('TestAgent/1.0', 'Agent (X11; Linux)')),
});
/** What the writer promises to keep of a quoted attribute value. */
const attribute = (value: string | undefined) =>
    (value ?? '').replace(/[\r\n"]+/g, ' ').trim();

describe('buildM3uPlaylist, generated channels', () => {
    it('writes channels that the playlist parser reads back unchanged', async () => {
        await fc.assert(
            fc.property(
                fc.array(entry, { minLength: 1, maxLength: 4 }),
                (entries) => {
                    const items = parser.parse(buildM3uPlaylist(entries)).items;
                    expect(
                        items.map((item) => ({
                            name: item.name.trim(),
                            url: item.url,
                            group: item.group.title,
                            tvgId: item.tvg.id,
                            logo: item.tvg.logo,
                            userAgent: item.http['user-agent'],
                        }))
                    ).toEqual(
                        entries.map((item) => ({
                            name: item.name.trim() || item.url,
                            url: item.url,
                            group: attribute(item.group),
                            tvgId: attribute(item.tvgId),
                            logo: attribute(item.logo),
                            userAgent: attribute(item.userAgent),
                        }))
                    );
                }
            ),
            RUN
        );
    });
});

describe('stripCountryPrefix, generated names', () => {
    const name = text([
        'News',
        'US',
        'DE',
        '4K-DE',
        '|',
        ' | ',
        ' - ',
        ': ',
        ' ',
        'Sky',
        '1917',
        'Первый',
    ]);

    it('returns the end of the name and never an empty one', async () => {
        await fc.assert(
            fc.property(name, (value) => {
                const stripped = stripCountryPrefix(value);
                expect(value.trim().endsWith(stripped)).toBe(true);
                expect(stripped === '').toBe(value.trim() === '');
            }),
            RUN
        );
    });

    it('reads a name made of thousands of separators without recursion', () => {
        for (const separator of ['|', ' |', '| ', ' - ', ': ']) {
            expect(stripCountryPrefix(separator.repeat(50_000))).not.toBe('');
            expect(
                stripCountryPrefix(`${separator.repeat(50_000)}DE | News`)
            ).toBe('News');
        }
    });
});
