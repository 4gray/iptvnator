import { PassThrough } from 'node:stream';

const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();
const axiosMock = Object.assign(jest.fn(), {
    isAxiosError: jest.fn(),
});

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                registeredHandlers.set(channel, handler);
            }
        ),
    },
}));

jest.mock('axios', () => ({
    __esModule: true,
    default: axiosMock,
}));

describe('stream probe', () => {
    beforeEach(async () => {
        jest.resetModules();
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();

        const { registerStreamProbeHandlers } = await import('./stream-probe');
        registerStreamProbeHandlers();
    });

    it('registers both the generic and the legacy Xtream channel', () => {
        expect(registeredHandlers.get('STREAM_PROBE_URL')).toBeDefined();
        // The catchup variant probe still calls the old channel.
        expect(registeredHandlers.get('XTREAM_PROBE_URL')).toBeDefined();
    });

    it('defaults to HEAD and reports latency', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; latencyMs?: number };

        expect(result.status).toBe(200);
        expect(typeof result.latencyMs).toBe('number');
        expect(result.latencyMs).toBeGreaterThanOrEqual(0);

        const request = axiosMock.mock.calls[0][0] as {
            method?: string;
            headers?: Record<string, string>;
            responseType?: string;
        };
        expect(request.method).toBe('HEAD');
        // No Range header on HEAD — that is only the GET fallback's job.
        expect(request.headers?.['Range']).toBeUndefined();
        expect(request.responseType).toBeUndefined();
    });

    it('probes with the playlist headers the stream needs', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        await probeHandler?.(
            {},
            {
                url: 'http://example.com/movie.mkv',
                userAgent: 'MyPlayer/2.0',
                referer: 'http://example.com/',
                origin: 'http://example.com',
            }
        );

        // A panel configured to require these answers 401/403 without them,
        // and reporting a stream that plays fine as dead is the one thing
        // this probe must not do.
        const request = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
        };
        expect(request.headers?.['User-Agent']).toBe('MyPlayer/2.0');
        expect(request.headers?.['Referer']).toBe('http://example.com/');
        expect(request.headers?.['Origin']).toBe('http://example.com');
    });

    it('keeps its own client User-Agent when the playlist sets none', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv', userAgent: '   ' }
        );

        const request = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
        };
        expect(request.headers?.['User-Agent']).toContain('VLC');
        expect(request.headers?.['Referer']).toBeUndefined();
    });

    it('follows validated redirects for range GET media probes', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        const destroyProbeBody = jest.fn();
        expect(probeHandler).toBeDefined();

        axiosMock
            .mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 302,
                    headers: { location: '/media.ts' },
                    config,
                })
            )
            .mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 206,
                    headers: {},
                    data: { destroy: destroyProbeBody },
                    config,
                })
            );

        const result = (await probeHandler?.(
            {},
            {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
                method: 'GET',
            }
        )) as { status: number; url: string };

        expect(result.status).toBe(206);
        expect(result.url).toBe('http://localhost:3211/media.ts');
        expect(axiosMock).toHaveBeenCalledTimes(2);
        const firstRequest = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
            maxRedirects?: number;
            method?: string;
            responseType?: string;
        };
        expect(firstRequest.method).toBe('GET');
        expect(firstRequest.headers).toEqual(
            expect.objectContaining({ Range: 'bytes=0-4095' })
        );
        expect(firstRequest.headers?.['User-Agent']).not.toBe(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        );
        expect(firstRequest.maxRedirects).toBe(0);
        expect(firstRequest.responseType).toBe('stream');
        // The ranged GET opens a stream nobody reads — it must be released.
        expect(destroyProbeBody).toHaveBeenCalledTimes(1);
    });

    it('rejects private cross-origin redirects for range GET media probes', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        expect(probeHandler).toBeDefined();

        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: { location: 'http://127.0.0.1/admin' },
            config: {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
            },
        });

        const result = (await probeHandler?.(
            {},
            {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
                method: 'GET',
            }
        )) as { error?: string; status: number; url: string };

        // A policy rejection carries no latency: it never left the process,
        // and callers must be able to tell it apart from a real timing.
        expect(result).toEqual({
            error: 'URL points to a private or local network address',
            status: 0,
            url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
        });
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('reports a refusal status rather than treating it as unreachable', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        const refusal = Object.assign(new Error('forbidden'), {
            response: { status: 403 },
        });
        axiosMock.mockRejectedValueOnce(refusal);
        axiosMock.isAxiosError.mockImplementation(
            (error: unknown) => error === refusal
        );

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; latencyMs?: number };

        // 403 answers "is anything there" — it is a fact, not a failure to check.
        expect(result.status).toBe(403);
        expect(typeof result.latencyMs).toBe('number');
    });

    it('returns status 0 without latency when no response is obtained', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockRejectedValueOnce(new Error('ETIMEDOUT'));
        axiosMock.isAxiosError.mockReturnValue(false);

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; url: string; latencyMs?: number };

        expect(result).toEqual({
            status: 0,
            url: 'http://example.com/movie.mkv',
        });
    });

    describe('STREAM_SNIFF_URL', () => {
        function liveBody(chunks: Buffer[], end = false): PassThrough {
            const body = new PassThrough();
            setImmediate(() => {
                for (const chunk of chunks) body.write(chunk);
                if (end) body.end();
            });
            return body;
        }

        it('returns the first KiB of a never-ending stream and closes it', async () => {
            const sniff = registeredHandlers.get('STREAM_SNIFF_URL');
            const body = liveBody([Buffer.alloc(700, 0x47), Buffer.alloc(700)]);
            axiosMock.mockImplementation((config: { url?: string }) =>
                Promise.resolve({
                    status: 200,
                    headers: { 'content-type': 'video/mp2t' },
                    data: body,
                    config,
                })
            );

            const result = (await sniff?.(
                {},
                { url: 'http://example.com/live/u/p/1', userAgent: 'Box/1' }
            )) as { status: number; contentType?: string; head?: Uint8Array };

            expect(result.status).toBe(200);
            expect(result.contentType).toBe('video/mp2t');
            expect(result.head).toBeInstanceOf(Uint8Array);
            expect(result.head?.length).toBe(1024);
            expect(result.head?.[0]).toBe(0x47);
            expect(body.destroyed).toBe(true);

            const request = axiosMock.mock.calls[0][0] as {
                method?: string;
                headers?: Record<string, string>;
                responseType?: string;
            };
            expect(request.method).toBe('GET');
            expect(request.responseType).toBe('stream');
            expect(request.headers?.['User-Agent']).toBe('Box/1');
            expect(request.headers?.['Range']).toBeUndefined();
        });

        it('returns a short body whole when the response ends', async () => {
            const sniff = registeredHandlers.get('STREAM_SNIFF_URL');
            axiosMock.mockImplementation((config: { url?: string }) =>
                Promise.resolve({
                    status: 200,
                    headers: {
                        'content-type': 'application/vnd.apple.mpegurl',
                    },
                    data: liveBody([Buffer.from('#EXTM3U\n')], true),
                    config,
                })
            );

            const result = (await sniff?.(
                {},
                { url: 'http://example.com/live/u/p/2' }
            )) as { head?: Uint8Array; contentType?: string };

            expect(Buffer.from(result.head ?? []).toString()).toBe('#EXTM3U\n');
            expect(result.contentType).toBe('application/vnd.apple.mpegurl');
        });

        it('does not read the body of an error response', async () => {
            const sniff = registeredHandlers.get('STREAM_SNIFF_URL');
            const body = liveBody([Buffer.from('<html>denied</html>')], true);
            axiosMock.mockImplementation((config: { url?: string }) =>
                Promise.resolve({
                    status: 403,
                    headers: { 'content-type': 'text/html' },
                    data: body,
                    config,
                })
            );

            const result = (await sniff?.(
                {},
                { url: 'http://example.com/live/u/p/3' }
            )) as { status: number; head?: Uint8Array };

            expect(result.status).toBe(403);
            expect(result.head).toBeUndefined();
            expect(body.destroyed).toBe(true);
        });

        it('reports a connection limit only for a 503 that names it', async () => {
            const sniff = registeredHandlers.get('STREAM_SNIFF_URL');
            const limit = 'media-gateway; error=connection_limit_reached';
            const answer = (status: number, proxyStatus?: string) => {
                axiosMock.mockImplementationOnce((config: { url?: string }) =>
                    Promise.resolve({
                        status,
                        headers: { 'proxy-status': proxyStatus },
                        data: liveBody([Buffer.from('refused')], true),
                        config,
                    })
                );
                return sniff?.(
                    {},
                    { url: 'http://example.com/movie/u/p/5.mp4' }
                );
            };

            await expect(answer(503, limit)).resolves.toEqual({
                status: 503,
                connectionLimitReached: true,
            });
            await expect(answer(503)).resolves.toEqual({ status: 503 });
            await expect(answer(429, limit)).resolves.toEqual({ status: 429 });
        });

        it('returns status 0 when the request fails', async () => {
            const sniff = registeredHandlers.get('STREAM_SNIFF_URL');
            axiosMock.mockRejectedValueOnce(new Error('ECONNRESET'));

            await expect(
                sniff?.({}, { url: 'http://example.com/live/u/p/4' })
            ).resolves.toEqual({ status: 0 });
        });
    });
});
