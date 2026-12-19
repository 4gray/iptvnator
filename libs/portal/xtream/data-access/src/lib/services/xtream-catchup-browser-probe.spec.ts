import {
    isXtreamCatchupHlsUrl,
    probeXtreamCatchupInBrowser,
    toXtreamCatchupTsUrl,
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

    it('turns an HLS catch-up URL into its MPEG-TS form', () => {
        expect(toXtreamCatchupTsUrl(HLS)).toBe(TS);
        expect(toXtreamCatchupTsUrl(LEGACY_HLS)).toBe(
            'http://demo.example/streaming/timeshift.php?stream=101&extension=ts'
        );
        expect(toXtreamCatchupTsUrl(TS)).toBeUndefined();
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

    it('accepts an archive only when its first segment answers too', async () => {
        const replies = (bodies: Record<string, [string, number?]>) =>
            jest.fn(async (url: string) => {
                const [body, status] = bodies[url] ?? ['', 404];
                return fakeResponse(body, status);
            }) as unknown as typeof fetch;
        const SEGMENT = new URL('seg-1.ts', HLS).href;
        const MEDIA = '#EXTM3U\n#EXTINF:10,\nseg-1.ts\n';

        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                replies({ [HLS]: [MEDIA], [SEGMENT]: ['ts'] })
            )
        ).resolves.toBe(200);
        // Playlist answered, segment refused (CORS or missing): keep TS.
        await expect(
            probeXtreamCatchupInBrowser(HLS, replies({ [HLS]: [MEDIA] }))
        ).resolves.toBe(0);
        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                replies({ [HLS]: ['#EXTM3U\n#EXT-X-ENDLIST\n'] })
            )
        ).resolves.toBe(0);
        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                replies({ [HLS]: ['<html>error</html>'] })
            )
        ).resolves.toBe(0);
        await expect(
            probeXtreamCatchupInBrowser(HLS, replies({ [HLS]: ['', 404] }))
        ).resolves.toBe(404);
    });

    it('follows a master playlist to the first segment of its first variant', async () => {
        const VARIANT = 'http://cdn.example/archive/101/index.m3u8';
        const SEGMENT = 'http://cdn.example/archive/101/0001.ts';
        const fetchFn = jest.fn(async (url: string) => {
            if (url === HLS) {
                return fakeResponse(
                    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${VARIANT}\n`
                );
            }
            if (url === VARIANT) {
                return fakeResponse('#EXTM3U\n#EXTINF:10,\n0001.ts\n');
            }
            return fakeResponse('', url === SEGMENT ? 200 : 404);
        });

        await expect(
            probeXtreamCatchupInBrowser(HLS, fetchFn as unknown as typeof fetch)
        ).resolves.toBe(200);
        expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
            HLS,
            VARIANT,
            SEGMENT,
        ]);
    });

    it('trusts the playlist where the browser plays HLS natively', async () => {
        const fetchFn = jest.fn(async (url: string) =>
            fakeResponse(
                url === HLS ? '#EXTM3U\n#EXTINF:10,\nseg-1.ts\n' : '',
                url === HLS ? 200 : 404
            )
        );

        await expect(
            probeXtreamCatchupInBrowser(
                HLS,
                fetchFn as unknown as typeof fetch,
                () => true
            )
        ).resolves.toBe(200);
        expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('stops the segment download once its headers arrive', async () => {
        let segmentSignal: AbortSignal | undefined;
        let abortedBeforeResolve = false;
        const fetchFn = jest.fn(async (url: string, init?: RequestInit) => {
            if (url === HLS) {
                return fakeResponse('#EXTM3U\n#EXTINF:10,\nseg-1.ts\n');
            }
            segmentSignal = init?.signal ?? undefined;
            return fakeResponse('');
        });

        const status = await probeXtreamCatchupInBrowser(
            HLS,
            fetchFn as unknown as typeof fetch,
            () => false
        ).then((result) => {
            abortedBeforeResolve = segmentSignal?.aborted === true;
            return result;
        });

        expect(status).toBe(200);
        expect(abortedBeforeResolve).toBe(true);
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
