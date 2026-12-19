import { buildM3uPlaylist } from './m3u-writer.util';

describe('buildM3uPlaylist', () => {
    it('writes channels from their fields with headers as EXTVLCOPT', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'News "One"',
                    url: 'https://stream.example.test/news.m3u8',
                    tvgId: 'news.example',
                    logo: 'https://img.example.test/news.png',
                    group: 'Morning',
                    userAgent: 'TestAgent/1.0',
                    referrer: 'https://example.test/',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1 tvg-id="news.example" tvg-logo="https://img.example.test/news.png" group-title="Morning",News "One"',
                '#EXTVLCOPT:http-user-agent=TestAgent/1.0',
                '#EXTVLCOPT:http-referrer=https://example.test/',
                'https://stream.example.test/news.m3u8',
                '',
            ].join('\n')
        );
    });

    it('keeps the original block, including properties it does not model', () => {
        const raw = [
            '#EXTINF:-1 tvg-id="a" group-title="Old, group",Alpha, HD',
            '#KODIPROP:inputstream.adaptive.license_type=clearkey',
            'https://stream.example.test/a.mpd',
        ].join('\n');

        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.mpd',
                    raw,
                },
            ])
        ).toBe(`#EXTM3U\n${raw}\n`);
    });

    it('replaces the group of a raw block with the folder name', () => {
        const raw = [
            '#EXTINF:-1 tvg-id="a" group-title="Old, group",Alpha, HD',
            '#EXTGRP:Old group',
            'https://stream.example.test/a.m3u8',
        ].join('\n');

        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw,
                    group: 'Sports',
                },
                {
                    name: 'Beta',
                    url: 'https://stream.example.test/b.m3u8',
                    raw: '#EXTINF:-1 tvg-id="b",Beta',
                    group: 'Sports',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1 tvg-id="a" group-title="Sports",Alpha, HD',
                'https://stream.example.test/a.m3u8',
                '#EXTINF:-1 tvg-id="b" group-title="Sports",Beta',
                'https://stream.example.test/b.m3u8',
                '',
            ].join('\n')
        );
    });

    it('keeps headers carried after the URL with a pipe', () => {
        const raw =
            '#EXTINF:-1,Alpha\nhttps://stream.example.test/a.m3u8|User-Agent=Test&Referer=https://example.test/';

        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw,
                    userAgent: 'Test',
                    referrer: 'https://example.test/',
                },
            ])
        ).toBe(`#EXTM3U\n${raw}\n`);
    });

    it('adds playlist-wide headers a raw block does not set', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw: '#EXTINF:-1,Alpha\n#EXTVLCOPT:http-referrer=https://example.test/\nhttps://stream.example.test/a.m3u8',
                    userAgent: 'PlaylistAgent/2.0',
                    referrer: 'https://example.test/',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1,Alpha',
                '#EXTVLCOPT:http-referrer=https://example.test/',
                '#EXTVLCOPT:http-user-agent=PlaylistAgent/2.0',
                'https://stream.example.test/a.m3u8',
                '',
            ].join('\n')
        );
    });

    it('writes a folder name with replacement tokens literally', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw: '#EXTINF:-1 group-title="Old",Alpha\nhttps://stream.example.test/a.m3u8',
                    group: "Sports $& $'",
                },
            ])
        ).toContain('#EXTINF:-1 group-title="Sports $& $\'",Alpha\n');
    });

    it('keeps a single group-title when the group is unchanged', () => {
        const text = buildM3uPlaylist([
            {
                name: 'Alpha',
                url: 'https://stream.example.test/a.m3u8',
                raw: '#EXTINF:-1 group-title="News",Alpha\nhttps://stream.example.test/a.m3u8',
                group: 'News',
            },
        ]);
        expect(text).toContain('#EXTINF:-1 group-title="News",Alpha\n');
        expect(text.match(/group-title=/g)).toHaveLength(1);
    });

    it('restores a missing URL line and rebuilds blocks without #EXTINF', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw: '#EXTINF:-1,Alpha\nhttps://stream.example.test/old.m3u8',
                },
                {
                    name: 'Beta',
                    url: 'https://stream.example.test/b.m3u8',
                    raw: '#EXTVLCOPT:network-caching=1000',
                    group: 'Kids',
                },
                {
                    name: 'Gamma',
                    url: 'https://stream.example.test/c.m3u8',
                    raw: '#EXTINF:-1 tvg-id="c"',
                    group: 'Kids',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1,Alpha',
                'https://stream.example.test/a.m3u8',
                '#EXTINF:-1 group-title="Kids",Beta',
                'https://stream.example.test/b.m3u8',
                '#EXTINF:-1 tvg-id="c" group-title="Kids"',
                'https://stream.example.test/c.m3u8',
                '',
            ].join('\n')
        );
    });

    it('does not mistake header names in other values for declarations', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8?x=1&origin=tv',
                    raw: '#EXTINF:-1 tvg-logo="https://img.example.test/user-agent.png",Alpha\nhttps://stream.example.test/a.m3u8?x=1&origin=tv',
                    userAgent: 'PlaylistAgent/2.0',
                    origin: 'https://example.test',
                },
                {
                    name: 'Beta',
                    url: 'https://stream.example.test/b.m3u8',
                    raw: '#EXTINF:-1 user-agent="ChannelAgent",Beta\nhttps://stream.example.test/b.m3u8|Origin=https://example.test',
                    userAgent: 'ChannelAgent',
                    origin: 'https://example.test',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1 tvg-logo="https://img.example.test/user-agent.png",Alpha',
                '#EXTVLCOPT:http-user-agent=PlaylistAgent/2.0',
                '#EXTVLCOPT:http-origin=https://example.test',
                'https://stream.example.test/a.m3u8?x=1&origin=tv',
                '#EXTINF:-1 user-agent="ChannelAgent",Beta',
                'https://stream.example.test/b.m3u8|Origin=https://example.test',
                '',
            ].join('\n')
        );
    });

    it('adds fallback headers over empty declarations', () => {
        expect(
            buildM3uPlaylist([
                {
                    name: 'Alpha',
                    url: 'https://stream.example.test/a.m3u8',
                    raw: '#EXTINF:-1 http-referrer="",Alpha\n#EXTVLCOPT:http-user-agent=\nhttps://stream.example.test/a.m3u8',
                    userAgent: 'PlaylistAgent/2.0',
                    referrer: 'https://example.test/',
                },
            ])
        ).toBe(
            [
                '#EXTM3U',
                '#EXTINF:-1 http-referrer="",Alpha',
                '#EXTVLCOPT:http-user-agent=',
                '#EXTVLCOPT:http-user-agent=PlaylistAgent/2.0',
                '#EXTVLCOPT:http-referrer=https://example.test/',
                'https://stream.example.test/a.m3u8',
                '',
            ].join('\n')
        );
    });

    it('drops entries without a URL', () => {
        expect(buildM3uPlaylist([{ name: 'Empty', url: ' ' }])).toBe(
            '#EXTM3U\n'
        );
    });
});
