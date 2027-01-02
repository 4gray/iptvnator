import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    applyHelperEvent,
    buildLoadPlaybackCommand,
    createInitialSnapshot,
} from './embedded-mpv-frame-copy-protocol';
import { frameCopyWideGamutArgs } from './embedded-mpv-frame-copy-spawn';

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

describe('frameCopyWideGamutArgs', () => {
    it('asks the helper for Display P3 on macOS only', () => {
        expect(frameCopyWideGamutArgs('darwin')).toEqual([
            '--wide-gamut',
            'display-p3',
        ]);
        expect(frameCopyWideGamutArgs('linux')).toEqual([]);
        expect(frameCopyWideGamutArgs('win32')).toEqual([]);
    });

    it("leaves a user's own target primaries alone", () => {
        expect(
            frameCopyWideGamutArgs('darwin', [
                'network-timeout=10',
                'target-prim=bt.709',
            ])
        ).toEqual([]);
    });
});

describe('applyHelperEvent colour space', () => {
    const shmEvent = { event: 'shm', name: '/impv-test-g1', generation: 1 };
    const handlers = {
        resolveReaderPath: () => '/native/reader.node',
        onFrameSourceChanged: jest.fn(),
    } as unknown as Parameters<typeof applyHelperEvent>[2];

    const createTarget = (): Parameters<typeof applyHelperEvent>[0] => ({
        id: 'impv-test',
        snapshot: createInitialSnapshot(),
        frameSource: null,
    });

    it('tags the frame source once the helper renders wide gamut', () => {
        const session = createTarget();
        applyHelperEvent(
            session,
            { event: 'color-space', value: 'display-p3' },
            handlers
        );
        applyHelperEvent(session, shmEvent, handlers);
        expect(session.frameSource).toMatchObject({
            shmName: '/impv-test-g1',
            colorSpace: 'display-p3',
        });
    });

    it('re-announces the same segment when the next source is BT.709', () => {
        const session = createTarget();
        applyHelperEvent(
            session,
            { event: 'color-space', value: 'display-p3' },
            handlers
        );
        applyHelperEvent(session, shmEvent, handlers);
        jest.mocked(handlers.onFrameSourceChanged).mockClear();
        applyHelperEvent(
            session,
            { event: 'color-space', value: 'srgb' },
            handlers
        );
        expect(session.frameSource).not.toHaveProperty('colorSpace');
        expect(handlers.onFrameSourceChanged).toHaveBeenCalledWith(
            'impv-test',
            expect.objectContaining({ shmName: '/impv-test-g1' })
        );
    });

    it('leaves an sRGB session untagged', () => {
        const session = createTarget();
        applyHelperEvent(session, shmEvent, handlers);
        expect(session.frameSource).not.toHaveProperty('colorSpace');
    });
});
