import { fetchStreamHead, readStreamHead } from './stream-head-reader';

function streamingResponse(
    chunks: Uint8Array[],
    init: { status?: number; contentType?: string; proxyStatus?: string } = {}
) {
    let index = 0;
    const cancel = jest.fn(async () => undefined);
    const reader = {
        read: jest.fn(async () =>
            index < chunks.length
                ? { done: false, value: chunks[index++] }
                : { done: true, value: undefined }
        ),
        cancel,
    };
    const status = init.status ?? 200;
    return {
        response: {
            ok: status >= 200 && status < 300,
            status,
            headers: {
                get: (name: string) =>
                    ({
                        'content-type': init.contentType,
                        'proxy-status': init.proxyStatus,
                    })[name.toLowerCase()] ?? null,
            },
            body: { getReader: () => reader },
        },
        reader,
    };
}

describe('stream head reader', () => {
    const originalFetch = globalThis.fetch;
    afterEach(() => {
        globalThis.fetch = originalFetch;
        delete (window as { electron?: unknown }).electron;
    });

    it('reads only the first KiB of an endless stream and cancels it', async () => {
        const { response, reader } = streamingResponse(
            Array.from({ length: 100 }, () => new Uint8Array(600).fill(0x47)),
            { contentType: 'video/mp2t' }
        );
        globalThis.fetch = jest.fn(async () => response) as never;

        const result = await fetchStreamHead(
            'https://fixture.test/live/1',
            new AbortController().signal
        );

        expect(result?.head?.length).toBe(1024);
        expect(result?.contentType).toBe('video/mp2t');
        expect(reader.read).toHaveBeenCalledTimes(2);
        expect(reader.cancel).toHaveBeenCalled();
        const init = (globalThis.fetch as jest.Mock).mock.calls[0][1];
        expect(init).toEqual(
            expect.objectContaining({ cache: 'no-store', credentials: 'omit' })
        );
    });

    it('returns a short body whole', async () => {
        const body = new TextEncoder().encode('#EXTM3U\n');
        globalThis.fetch = jest.fn(
            async () => streamingResponse([body]).response
        ) as never;

        const result = await fetchStreamHead(
            'https://fixture.test/play.htm',
            new AbortController().signal
        );

        expect(new TextDecoder().decode(result?.head)).toBe('#EXTM3U\n');
    });

    it('returns null for an HTTP error or a blocked request', async () => {
        globalThis.fetch = jest.fn(
            async () => streamingResponse([], { status: 403 }).response
        ) as never;
        await expect(
            fetchStreamHead('https://x.test/1', new AbortController().signal)
        ).resolves.toBeNull();

        globalThis.fetch = jest.fn(async () => {
            throw new TypeError('Failed to fetch');
        }) as never;
        await expect(
            fetchStreamHead('https://x.test/1', new AbortController().signal)
        ).resolves.toBeNull();
    });

    it('reports a connection limit only for a 503 that names it', async () => {
        const limit = 'media-gateway; error=connection_limit_reached';
        const read = (status: number, proxyStatus?: string) => {
            globalThis.fetch = jest.fn(
                async () =>
                    streamingResponse([], { status, proxyStatus }).response
            ) as never;
            return fetchStreamHead(
                'https://fixture.test/movie/u/p/5.mp4',
                new AbortController().signal
            );
        };

        await expect(read(503, limit)).resolves.toEqual({
            connectionLimitReached: true,
        });
        // The field is absent, or hidden from a page on another origin.
        await expect(read(503)).resolves.toBeNull();
        await expect(read(429, limit)).resolves.toBeNull();
    });

    it('asks the Electron main process with the playlist headers', async () => {
        const head = new Uint8Array([1, 2, 3]);
        const sniffStreamUrl = jest.fn(async () => ({
            status: 200,
            head,
            contentType: 'video/mp4',
        }));
        (window as { electron?: unknown }).electron = { sniffStreamUrl };
        globalThis.fetch = jest.fn() as never;

        const result = await readStreamHead(
            {
                streamUrl: 'https://fixture.test/live/1',
                title: 't',
                userAgent: 'Box/1',
                headers: { Referer: 'https://ref.test/' },
            },
            new AbortController().signal
        );

        expect(result).toEqual({ head, contentType: 'video/mp4' });
        expect(sniffStreamUrl).toHaveBeenCalledWith(
            'https://fixture.test/live/1',
            {
                userAgent: 'Box/1',
                referer: 'https://ref.test/',
                origin: undefined,
            }
        );
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('ignores an Electron answer with an error status', async () => {
        (window as { electron?: unknown }).electron = {
            sniffStreamUrl: jest.fn(async () => ({ status: 404 })),
        };
        await expect(
            readStreamHead(
                { streamUrl: 'https://x.test/1', title: 't' },
                new AbortController().signal
            )
        ).resolves.toBeNull();
    });

    it('passes on a connection limit the Electron main process found', async () => {
        (window as { electron?: unknown }).electron = {
            sniffStreamUrl: jest.fn(async () => ({
                status: 503,
                connectionLimitReached: true,
            })),
        };
        await expect(
            readStreamHead(
                { streamUrl: 'https://x.test/1', title: 't' },
                new AbortController().signal
            )
        ).resolves.toEqual({ connectionLimitReached: true });
    });
});
