import {
    isXtreamCatchupHlsUrl,
    probeXtreamCatchupInBrowser,
} from './xtream-catchup-browser-probe';

const HLS =
    'http://demo.example/timeshift/demo/secret/60/2026-04-04:10-00/101.m3u8';
const TS =
    'http://demo.example/timeshift/demo/secret/60/2026-04-04:10-00/101.ts';
const LEGACY_HLS =
    'http://demo.example/streaming/timeshift.php?stream=101&extension=m3u8';

const fakeResponse = (body: string, status = 200) =>
    ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => body,
    }) as Response;

describe('xtream catch-up browser probe', () => {
    it('recognizes REST and legacy HLS catch-up URLs only', () => {
        expect(isXtreamCatchupHlsUrl(HLS)).toBe(true);
        expect(isXtreamCatchupHlsUrl(LEGACY_HLS)).toBe(true);
        expect(isXtreamCatchupHlsUrl(TS)).toBe(false);
        expect(isXtreamCatchupHlsUrl('not a url')).toBe(false);
    });

    it('never opens an MPEG-TS candidate', async () => {
        const fetchFn = jest.fn();
        await expect(
            probeXtreamCatchupInBrowser(TS, fetchFn as unknown as typeof fetch)
        ).resolves.toBe(0);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('answers 0 without fetch', async () => {
        await expect(probeXtreamCatchupInBrowser(HLS, undefined)).resolves.toBe(
            0
        );
    });

    it('accepts a playlist and rejects other bodies', async () => {
        const reply = (body: string, status = 200) =>
            jest.fn(async () => fakeResponse(body, status));

        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                reply('\n#EXTM3U\n') as unknown as typeof fetch
            )
        ).resolves.toBe(200);
        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                reply('<html>error</html>') as unknown as typeof fetch
            )
        ).resolves.toBe(0);
        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                reply('', 404) as unknown as typeof fetch
            )
        ).resolves.toBe(404);
    });

    it('answers 0 when the request fails or times out', async () => {
        jest.useFakeTimers();
        try {
            const hanging = jest.fn(
                (_url: string, init?: RequestInit) =>
                    new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () =>
                            reject(new DOMException('aborted', 'AbortError'))
                        );
                    })
            );
            const pending = probeXtreamCatchupInBrowser(
                HLS,
                hanging as unknown as typeof fetch
            );
            jest.advanceTimersByTime(8_000);
            await expect(pending).resolves.toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });
});
