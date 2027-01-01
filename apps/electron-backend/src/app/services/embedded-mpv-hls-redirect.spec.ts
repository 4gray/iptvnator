import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    EmbeddedMpvHlsRedirectMemory,
    HLS_REDIRECT_TIMEOUT_MS,
    HlsRedirectRequest,
    mayBeHlsPlaylistUrl,
    resolveHlsRedirectForEmbeddedMpv,
} from './embedded-mpv-hls-redirect';

const ORIGINAL = 'https://redirect.example.com/channel-42';
const FINAL = 'https://cdn.example.net/live/42/master.m3u8?token=abc';

function playback(
    overrides: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback {
    return { streamUrl: ORIGINAL, title: 'Channel 42', ...overrides };
}

function respond(
    overrides: {
        status?: number;
        finalUrl?: string;
        contentType?: string;
    } = {}
) {
    const destroy = jest.fn();
    const request = jest.fn<
        ReturnType<HlsRedirectRequest>,
        Parameters<HlsRedirectRequest>
    >(async () => ({
        status: overrides.status ?? 200,
        statusText: 'OK',
        headers: {
            'content-type':
                overrides.contentType ?? 'application/vnd.apple.mpegurl',
        },
        config: {} as never,
        data: { destroy },
        finalUrl: overrides.finalUrl ?? FINAL,
    }));
    return { request, destroy };
}

describe('mayBeHlsPlaylistUrl', () => {
    it.each([
        'https://cdn.example.com/live/index.m3u8',
        'http://cdn.example.com/list.m3u?x=1',
        'https://redirect.example.com/channel-42',
        'https://redirect.example.com/',
    ])('probes %s', (url) => {
        expect(mayBeHlsPlaylistUrl(url)).toBe(true);
    });

    it.each([
        'http://panel.example.com/live/user/pass/1.ts',
        'https://cdn.example.com/movie.mp4',
        'https://cdn.example.com/movie.mkv',
        'rtmp://cdn.example.com/live/index.m3u8',
        'not a url',
    ])('leaves %s alone', (url) => {
        expect(mayBeHlsPlaylistUrl(url)).toBe(false);
    });
});

describe('resolveHlsRedirectForEmbeddedMpv', () => {
    it('hands MPV the redirect target of an HLS playlist', async () => {
        const { request, destroy } = respond();

        const resolved = await resolveHlsRedirectForEmbeddedMpv(
            playback(),
            request
        );

        expect(resolved.streamUrl).toBe(FINAL);
        expect(resolved.title).toBe('Channel 42');
        expect(destroy).toHaveBeenCalled();
    });

    it('requests the playlist with the headers the stream plays with', async () => {
        const { request } = respond();

        await resolveHlsRedirectForEmbeddedMpv(
            playback({
                userAgent: 'TestPlayer/1.0',
                referer: 'https://portal.example.com/',
                headers: { 'X-Test': '1' },
            }),
            request
        );

        const [url, config, policy] = request.mock.calls[0];
        expect(url).toBe(ORIGINAL);
        expect(config.headers).toEqual({
            'X-Test': '1',
            'User-Agent': 'TestPlayer/1.0',
            Referer: 'https://portal.example.com/',
        });
        expect(config.responseType).toBe('stream');
        expect(policy).toEqual(
            expect.objectContaining({ allowPrivateNetworkRedirects: false })
        );
    });

    it('identifies like MPV when the playback sets no User-Agent', async () => {
        const { request } = respond();

        await resolveHlsRedirectForEmbeddedMpv(playback(), request);

        expect(request.mock.calls[0][1].headers).toEqual({
            'User-Agent': 'libmpv',
        });
    });

    it('keeps the original URL when nothing redirected', async () => {
        const { request } = respond({ finalUrl: ORIGINAL });
        const input = playback();

        expect(await resolveHlsRedirectForEmbeddedMpv(input, request)).toBe(
            input
        );
    });

    it('keeps the original URL when the target is not an HLS playlist', async () => {
        const { request } = respond({
            finalUrl: 'https://cdn.example.net/live/42/stream',
            contentType: 'video/mp2t',
        });
        const input = playback();

        expect(await resolveHlsRedirectForEmbeddedMpv(input, request)).toBe(
            input
        );
    });

    it('accepts an .m3u8 target served with a generic content type', async () => {
        const { request } = respond({ contentType: 'text/plain' });

        const resolved = await resolveHlsRedirectForEmbeddedMpv(
            playback(),
            request
        );

        expect(resolved.streamUrl).toBe(FINAL);
    });

    it('keeps the original URL on an error status or a failed request', async () => {
        const { request } = respond({ status: 403 });
        const input = playback();
        expect(await resolveHlsRedirectForEmbeddedMpv(input, request)).toBe(
            input
        );

        const failing: HlsRedirectRequest = async () => {
            throw new Error('timeout');
        };
        expect(await resolveHlsRedirectForEmbeddedMpv(input, failing)).toBe(
            input
        );
    });

    it('never opens a media stream or a DRM source twice', async () => {
        const { request } = respond();

        await resolveHlsRedirectForEmbeddedMpv(
            playback({ streamUrl: 'http://panel.example.com/live/1.ts' }),
            request
        );
        await resolveHlsRedirectForEmbeddedMpv(
            playback({ drm: { type: 'widevine' } as never }),
            request
        );

        expect(request).not.toHaveBeenCalled();
    });

    it('bounds the whole redirect chain by one deadline', async () => {
        jest.useFakeTimers();
        try {
            let signal: AbortSignal | undefined;
            const destroy = jest.fn();
            let answerLate: () => void = () => undefined;
            const hanging: HlsRedirectRequest = (_url, config) =>
                new Promise((resolve) => {
                    signal = config.signal as AbortSignal;
                    answerLate = () =>
                        resolve({
                            status: 200,
                            statusText: 'OK',
                            headers: {},
                            config: {} as never,
                            data: { destroy },
                            finalUrl: FINAL,
                        });
                });
            const input = playback();

            const pending = resolveHlsRedirectForEmbeddedMpv(input, hanging);
            await jest.advanceTimersByTimeAsync(HLS_REDIRECT_TIMEOUT_MS);

            expect(await pending).toBe(input);
            expect(signal?.aborted).toBe(true);

            answerLate();
            await Promise.resolve();
            await Promise.resolve();
            expect(destroy).toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('EmbeddedMpvHlsRedirectMemory', () => {
    it('reloads the last target and refreshes it from the original URL', async () => {
        const fresh = 'https://cdn.example.net/live/42/master.m3u8?token=new';
        const resolve = jest.fn(async (input: ResolvedPortalPlayback) => ({
            ...input,
            streamUrl: fresh,
        }));
        const memory = new EmbeddedMpvHlsRedirectMemory(resolve);
        memory.remember('s1', ORIGINAL, FINAL);

        const first = memory.forReload('s1', playback({ startTime: 30 }));
        expect(first).toEqual(
            expect.objectContaining({ streamUrl: FINAL, startTime: 30 })
        );
        expect(resolve).toHaveBeenCalledWith(
            expect.objectContaining({ streamUrl: ORIGINAL })
        );

        await Promise.resolve();
        expect(memory.forReload('s1', playback()).streamUrl).toBe(fresh);
    });

    it('leaves playback without a remembered redirect untouched', () => {
        const resolve = jest.fn();
        const memory = new EmbeddedMpvHlsRedirectMemory(resolve);
        const input = playback();

        expect(memory.forReload('s1', input)).toBe(input);
        memory.remember('s1', ORIGINAL, ORIGINAL);
        expect(memory.forReload('s1', input)).toBe(input);
        memory.remember('s1', ORIGINAL, FINAL);
        memory.forget('s1');
        expect(memory.forReload('s1', input)).toBe(input);
        expect(resolve).not.toHaveBeenCalled();
    });
});
