import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { buildLoadPlaybackCommand } from './embedded-mpv-frame-copy-protocol';

describe('buildLoadPlaybackCommand', () => {
    const basePlayback: ResolvedPortalPlayback = {
        streamUrl: 'https://portal.example/ch/1234',
    } as ResolvedPortalPlayback;

    it('escapes commas inside header values for the mpv stringlist parser', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            headers: {
                'X-User-Agent':
                    'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG250',
                Referer: 'https://portal.example/c/',
            },
        });

        const headerField = command
            .split('\t')
            .find((field) => field.startsWith('opt.http-header-fields='));

        expect(headerField).toBeDefined();
        // The comma inside the MAG user agent is mpv-escaped; the comma
        // separating the two header fields is not.
        expect(headerField).toContain('(KHTML\\, like Gecko) MAG250');
        expect(headerField).toContain(',Referer: https://portal.example/c/');
    });

    it('omits the header option when no headers are present', () => {
        const command = buildLoadPlaybackCommand(basePlayback);

        expect(command).not.toContain('opt.http-header-fields=');
    });

    it('reconnects live MPEG-TS streams that end early', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            streamUrl: 'https://portal.example/live/user/pass/123.ts',
            isLive: true,
        });

        expect(command).toContain(
            'opt.stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=1'
        );
        expect(command).toContain('opt.cache-secs=0.5');
        expect(command).toContain('opt.demuxer-max-back-bytes=0');
    });

    it('reconnects live Stalker streams, whose URL only carries extension=ts', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            streamUrl:
                'https://portal.example/play/live.php?mac=00:00:00:00:00:00&stream=1&extension=ts&play_token=abc',
            isLive: true,
        });

        expect(command).toContain('opt.stream-lavf-o=reconnect=1,');
    });

    it('leaves HLS untouched so playlist boundaries are not treated as drops', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            streamUrl: 'https://portal.example/live/user/pass/123.m3u8',
            isLive: true,
        });

        expect(command).not.toContain('opt.stream-lavf-o=');
        expect(command).not.toContain('opt.cache-secs=');
        expect(command).not.toContain('opt.demuxer-max-back-bytes=');
    });

    it('treats a .ts path with an explicit HLS format as HLS', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            streamUrl: 'https://cdn.example/live/channel.ts?extension=m3u8',
            isLive: true,
        });

        expect(command).not.toContain('opt.stream-lavf-o=');
        expect(command).not.toContain('opt.cache-secs=');
    });

    it('leaves VOD and non-live playback untouched', () => {
        const command = buildLoadPlaybackCommand({
            ...basePlayback,
            streamUrl: 'https://portal.example/movie/user/pass/123.ts',
            isLive: false,
        });

        expect(command).not.toContain('opt.stream-lavf-o=');
    });
});
