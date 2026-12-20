import type { Channel } from '@iptvnator/shared/interfaces';
import {
    getM3uArchiveDays,
    isM3uCatchupPlaybackSupported,
    resolveM3uCatchupUrl,
} from './lib/catchup.utils';
import {
    createUrlPlaylistImport,
    createUrlPlaylistImportStream,
    urlPlaylistTitle,
} from './url-playlist';

const PLAYLIST_URL = 'https://provider.example/lists/synthetic.m3u';
const GUIDE_URL = 'https://guide.example.test/synthetic.xml';
const M3U = `#EXTM3U x-tvg-url="${GUIDE_URL}"
#EXTINF:-1 tvg-id="news.example" group-title="News",Synthetic News
https://media.example.test/news.m3u8
#EXTINF:-1 tvg-id="movies.example" group-title="Movies",Synthetic Movies
https://media.example.test/movies.m3u8|User-Agent=Synthetic/1.0`;

function importOptions(userAgent?: string) {
    let counter = 0;
    return {
        url: PLAYLIST_URL,
        guid: () => `synthetic-id-${++counter}`,
        now: () => new Date('2026-05-15T08:00:00.000Z'),
        ...(userAgent === undefined ? {} : { userAgent }),
    };
}

describe('urlPlaylistTitle', () => {
    it.each([
        [PLAYLIST_URL, 'synthetic.m3u'],
        ['https://provider.example/get.php?type=m3u', 'get.php?type=m3u'],
        ['https://provider.example/lists/ synthetic.m3u ', 'synthetic.m3u'],
        ['https://provider.example/lists/', 'Playlist without title'],
        ['https://provider.example/lists/   ', 'Playlist without title'],
        ['', 'Playlist without title'],
    ])('names %s as %s', (url, title) => {
        expect(urlPlaylistTitle(url)).toBe(title);
    });
});

describe('createUrlPlaylistImport', () => {
    it('builds the shared playlist shape with injected ids and timestamps', () => {
        const playlist = createUrlPlaylistImport(M3U, importOptions());

        expect(playlist).toMatchObject({
            id: 'synthetic-id-1',
            _id: 'synthetic-id-1',
            title: 'synthetic.m3u',
            filename: 'synthetic.m3u',
            url: PLAYLIST_URL,
            count: 2,
            favorites: [],
            autoRefresh: false,
            importDate: '2026-05-15T08:00:00.000Z',
            lastUsage: '2026-05-15T08:00:00.000Z',
            detectedEpgUrls: [GUIDE_URL],
            epgUrls: [GUIDE_URL],
        });
        expect(playlist).not.toHaveProperty('userAgent');
    });

    it('parses every channel and gives each the next guid', () => {
        const playlist = createUrlPlaylistImport(M3U, importOptions()) as {
            playlist: { items: Array<Record<string, unknown>> };
        };

        expect(playlist.playlist.items).toEqual([
            expect.objectContaining({
                id: 'synthetic-id-2',
                name: 'Synthetic News',
                url: 'https://media.example.test/news.m3u8',
                group: { title: 'News' },
            }),
            expect.objectContaining({
                id: 'synthetic-id-3',
                name: 'Synthetic Movies',
                url: 'https://media.example.test/movies.m3u8',
                http: expect.objectContaining({
                    'user-agent': 'Synthetic/1.0',
                }),
            }),
        ]);
    });

    it('stores the playlist User-Agent when one was used', () => {
        expect(
            createUrlPlaylistImport(M3U, importOptions('Synthetic-Agent/2.0'))
        ).toMatchObject({ userAgent: 'Synthetic-Agent/2.0' });
        expect(
            createUrlPlaylistImport(M3U, importOptions(''))
        ).not.toHaveProperty('userAgent');
    });

    it('rejects a document that is not an M3U playlist', () => {
        expect(() =>
            createUrlPlaylistImport('<html></html>', importOptions())
        ).toThrow('Playlist is not valid');
    });
});

describe('channel catch-up overrides', () => {
    const header =
        'catchup="append" catchup-days="7" catchup-source="?begin=${(b)timestamp}"';
    const url = 'https://media.example.test/live.m3u8';
    const program = { start: '2026-04-10T08:00:00Z' };
    const now = 1_775_815_200;

    function importChannel(attributes: string, defaults = header): Channel {
        const text = [
            `#EXTM3U ${defaults}`,
            '#KODIPROP:inputstream=inputstream.adaptive',
            `#EXTINF:-1 ${attributes},Demo`,
            url,
        ].join('\n');
        const full = createUrlPlaylistImport(text, importOptions());
        const stream = createUrlPlaylistImportStream(importOptions(), 1);
        const streamed = JSON.parse(stream.write(text) + stream.end());
        expect(streamed).toEqual(full);
        return streamed.playlist.items[0];
    }

    it.each([
        'catchup-days="0"',
        'catchup-days=0',
        'tvg-logo= catchup-days="0"',
        'tvg-logo= x:custom="One, Two" catchup-days="0"',
        'group-title= "News=Live, World" catchup-days="0"',
        'x.custom="One, Two" catchup-days="0"',
        'group-title=Kid\'s catchup-days="0",Kid\'s TV',
        "timeshift='0'",
        'tvg-rec = "0"',
        'timeshift="0"',
        'tvg-rec="0"',
        'catchup-enable="0"',
        'catchup-enable="1" catchup-enable="0"',
        'catchup-type="" catchup-type="none"',
        'catchup-enable="0" catchup="shift" catchup-days="3"',
        'catchup-type="none"',
        'catchup-type="none",Demo catchup="append"',
        'catchup=none',
    ])(
        'respects %s even with a playlist-wide replay template',
        (attributes) => {
            const channel = importChannel(attributes);
            expect(getM3uArchiveDays(channel)).toBe(0);
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(false);
            expect(resolveM3uCatchupUrl(channel, program, now)).toBeNull();
        }
    );

    it('distinguishes missing days from an explicit zero on a channel with its own URL', () => {
        const source =
            'catchup-source="https://media.example.test/replay?t={utc}"';
        const available = importChannel(source, '');
        expect(getM3uArchiveDays(available)).toBe(0);
        expect(resolveM3uCatchupUrl(available, program, now)).toBe(
            'https://media.example.test/replay?t=1775808000'
        );
        for (const override of ['catchup-days="0"', 'catchup-enable="0"']) {
            const disabled = importChannel(`${source} ${override}`, '');
            expect(resolveM3uCatchupUrl(disabled, program, now)).toBeNull();
        }
    });

    it('uses a channel catchup-type instead of appending the header template', () => {
        const channel = importChannel('catchup-type="shift" catchup-days="3"');
        expect(channel.catchup).toEqual({
            type: 'shift',
            days: '3',
            source: '',
        });
        expect(resolveM3uCatchupUrl(channel, program, now)).toBe(
            `${url}?utc=1775808000&lutc=${now}`
        );
    });

    it.each(['from={utc}', ' "from={utc}"', " 'from={utc}'"])(
        'preserves the equals sign in catchup-source=%s',
        (source) => {
            const channel = importChannel(
                `catchup=append catchup-source=${source}`
            );
            expect(
                resolveM3uCatchupUrl(
                    { ...channel, url: url + '?' },
                    program,
                    now
                )
            ).toBe(`${url}?from=1775808000`);
        }
    );

    it('allows spaces before an unquoted query with an equals sign', () => {
        const channel = importChannel('catchup-source= ?from={utc}');
        expect(resolveM3uCatchupUrl(channel, program, now)).toBe(
            `${url}?from=1775808000`
        );
    });

    it.each([
        'catchup="append" catchup-type="shift" catchup-days="2" tvg-rec="0"',
        'catchup-days=2 tvg-rec="0"',
        'timeshift=\'2\' tvg-rec="0"',
        'tvg-rec = "2"',
    ])('keeps channel precedence for %s', (attributes) => {
        const channel = importChannel(attributes);
        expect(getM3uArchiveDays(channel)).toBe(2);
        expect(resolveM3uCatchupUrl(channel, program, now)).toBe(
            `${url}?begin=1775808000`
        );
    });

    it('ignores override text in quoted values and the display name', () => {
        const channel = importChannel(
            'group-title="One, catchup-enable=0" catchup-enable="1",Demo catchup-type=none catchup-days="0"'
        );
        expect(getM3uArchiveDays(channel)).toBe(7);
        expect(resolveM3uCatchupUrl(channel, program, now)).toBe(
            `${url}?begin=1775808000`
        );
    });
});

describe('createUrlPlaylistImportStream', () => {
    const KEY = '0123456789abcdef0123456789abcdef';
    const GUIDES = ['de', 'fr', 'es', 'it', 'pl', 'uk', 'us']
        .map((code) => `https://guide.example.test/guides/${code}/epg.xml`)
        .join(',');
    const PLAYLISTS: Record<string, string> = {
        basic: M3U,
        edges:
            [
                '\uFEFF',
                '',
                `#EXTM3U url-tvg="${GUIDES}"`,
                '#KODIPROP:inputstream.adaptive.license_type=clearkey',
                `#KODIPROP:inputstream.adaptive.license_key=${KEY}:${KEY}`,
                '#EXTINF:-1 tvg-id="one.de" tvg-country="DE" tvg-language="German" group-title="A",One',
                '#EXTVLCOPT:http-user-agent=Synthetic/3.0',
                '#EXTGRP:Grouped',
                '',
                'https://media.example.test/one.m3u8|Referer=https://ref.example.test/',
                '# a comment between entries',
                '#EXTINF:-1,Dropped without a URL',
                '#EXTINF:-1 tvg-id="two.fr",Two',
                '|User-Agent=an-empty-url-keeps-the-entry-open',
                'https://media.example.test/two.ts',
                'https://media.example.test/stray-without-extinf.ts',
                '#EXTINF:-1,Trailing without a URL',
            ].join('\r\n') + '\r\n',
        carriageReturns:
            '#EXTM3U\n#EXTINF:-1,Lone\rCarriage\nhttps://media.example.test/a.ts\r\r\n#EXTINF:-1,Last\nhttps://media.example.test/b.ts',
        headerCatchup: [
            '#EXTM3U catchup="append" catchup-source="?playbackbegin=${(b)yyyyMMddHHmmss}&playbackend=${(e)yyyyMMddHHmmss}"',
            '#EXTINF:-1 tvg-id="c1",Inherited',
            'https://media.example.test/c1',
            '#EXTINF:-1 tvg-id="c2" catchup="none",Opted Out',
            'https://media.example.test/c2',
        ].join('\n'),
        headerOnly: '#EXTM3U',
        openAtEnd: '#EXTM3U\n#EXTINF:-1,Open',
    };

    /** Deterministic chunk sizes, including one character at a time. */
    function chunkings(text: string): string[][] {
        let seed = 7;
        const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const randomly: string[] = [];
        for (let at = 0; at < text.length;) {
            const size = 1 + Math.floor(random() * 40);
            randomly.push(text.slice(at, at + size));
            at += size;
        }
        return [[text], text.split(''), randomly];
    }

    function streamed(chunks: string[], batchItems: number) {
        const stream = createUrlPlaylistImportStream(
            importOptions('Synthetic-Agent/2.0'),
            batchItems
        );
        return (
            chunks.map((chunk) => stream.write(chunk)).join('') + stream.end()
        );
    }

    it.each(Object.keys(PLAYLISTS))(
        'gives the %s playlist the same document in any parts and batches',
        (name) => {
            const text = PLAYLISTS[name];
            const expected = JSON.parse(
                JSON.stringify(
                    createUrlPlaylistImport(
                        text,
                        importOptions('Synthetic-Agent/2.0')
                    )
                )
            );
            for (const batchItems of [1, 2, 3, 500])
                for (const chunks of chunkings(text))
                    expect(
                        JSON.parse(streamed(chunks, batchItems))
                    ).toStrictEqual(expected);
        }
    );

    it('ends a batch early once its text passes the budget, with the same document', () => {
        const logo = `data:image/png;base64,${'A'.repeat(2000)}`;
        const text = [
            '#EXTM3U',
            ...Array.from({ length: 6 }, (_, i) => [
                `#EXTINF:-1 tvg-logo="${logo}",Inline ${i}`,
                `https://media.example.test/${i}.ts`,
            ]).flat(),
        ].join('\n');
        const expected = JSON.parse(
            JSON.stringify(createUrlPlaylistImport(text, importOptions()))
        );
        for (const chunks of chunkings(text)) {
            const stream = createUrlPlaylistImportStream(
                importOptions(),
                500,
                4096
            );
            const early = chunks.map((chunk) => stream.write(chunk)).join('');
            // Two entries pass the budget, so their batch is out before the end.
            expect(early).toContain('Inline 1');
            expect(JSON.parse(early + stream.end())).toStrictEqual(expected);
        }
    });

    it('rejects a body that is not an M3U playlist before returning JSON', () => {
        for (const text of ['<html></html>', '\n\n<html>\n</html>', '']) {
            const stream = createUrlPlaylistImportStream(importOptions());
            let json = '';
            expect(() => {
                for (const char of text) json += stream.write(char);
                json += stream.end();
            }).toThrow('Playlist is not valid');
            expect(json).toBe('');
        }
    });
});
