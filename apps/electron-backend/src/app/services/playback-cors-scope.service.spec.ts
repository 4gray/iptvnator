export {};

type BeforeSendListener = (
    details: Electron.OnBeforeSendHeadersListenerDetails,
    callback: (response: Electron.BeforeSendResponse) => void
) => void;
type HeadersReceivedListener = (
    details: Electron.OnHeadersReceivedListenerDetails,
    callback: (response: Electron.HeadersReceivedResponse) => void
) => void;
type CompletedListener = (details: { id: number }) => void;

const mockOnBeforeSendHeaders = jest.fn<void, [unknown, BeforeSendListener]>();
const mockOnHeadersReceived = jest.fn<
    void,
    [unknown, HeadersReceivedListener]
>();
const mockOnCompleted = jest.fn<void, [unknown, CompletedListener]>();
const mockOnErrorOccurred = jest.fn<void, [unknown, CompletedListener]>();

jest.mock('electron', () => ({
    session: {
        defaultSession: {
            webRequest: {
                onBeforeSendHeaders: mockOnBeforeSendHeaders,
                onHeadersReceived: mockOnHeadersReceived,
                onCompleted: mockOnCompleted,
                onErrorOccurred: mockOnErrorOccurred,
            },
        },
    },
}));

const APP_ORIGIN = 'http://localhost:4200';
const STREAM = 'https://panel.example.com/live/user/pass/42.ts';
const REDIRECTED = 'http://edge.example.net/live/42.ts?token=abc';
const PLAYLIST = 'https://panel.example.com/live/user/pass/42.m3u8';
const PLAYLIST_FINAL = 'https://cdn.example.net/hls/42/index.m3u8';

let scopeModule: typeof import('./playback-cors-scope.service');

function send(
    id: number,
    url: string,
    overrides: Partial<Electron.OnBeforeSendHeadersListenerDetails> = {},
    origin: string | null = APP_ORIGIN
): Record<string, string> {
    const listener = mockOnBeforeSendHeaders.mock.calls[0][1];
    let result: Electron.BeforeSendResponse = {};
    listener(
        {
            id,
            url,
            method: 'GET',
            resourceType: 'xhr',
            webContentsId: 7,
            referrer: '',
            timestamp: 0,
            requestHeaders: origin === null ? {} : { Origin: origin },
            ...overrides,
        } as Electron.OnBeforeSendHeadersListenerDetails,
        (response) => (result = response)
    );
    return result.requestHeaders as Record<string, string>;
}

function receive(
    id: number,
    url: string,
    responseHeaders: Record<string, string[]> = {},
    statusCode = 200
): Record<string, string[]> | undefined {
    const listener = mockOnHeadersReceived.mock.calls[0][1];
    let result: Electron.HeadersReceivedResponse = {};
    listener(
        {
            id,
            url,
            statusCode,
            responseHeaders,
        } as Electron.OnHeadersReceivedListenerDetails,
        (response) => (result = response)
    );
    return result.responseHeaders as Record<string, string[]> | undefined;
}

function complete(id: number): void {
    mockOnCompleted.mock.calls[0][1]({ id });
}

describe('playback CORS scope', () => {
    beforeEach(async () => {
        jest.resetModules();
        jest.clearAllMocks();
        scopeModule = await import('./playback-cors-scope.service');
        const overrides = await import('./request-header-overrides.service');
        overrides.registerStaticHeaderShims();
    });

    it('adds the missing header to the redirect and the final response', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);

        send(1, STREAM);
        expect(receive(1, STREAM, { Location: [REDIRECTED] }, 302)).toEqual({
            Location: [REDIRECTED],
            'Access-Control-Allow-Origin': [APP_ORIGIN],
        });

        // Chromium sends an opaque Origin after a cross-origin redirect.
        send(1, REDIRECTED, {}, 'null');
        expect(
            receive(1, REDIRECTED, { 'Content-Type': ['video/mp2t'] })
        ).toEqual({
            'Content-Type': ['video/mp2t'],
            'Access-Control-Allow-Origin': ['null'],
        });
    });

    it('never adds credentials and never replaces an existing policy', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);

        send(1, STREAM);
        expect(
            receive(1, STREAM, {
                'access-control-allow-origin': ['https://other.example'],
            })
        ).toBeUndefined();

        send(2, STREAM);
        expect(receive(2, STREAM)).not.toHaveProperty(
            'Access-Control-Allow-Credentials'
        );
    });

    it('leaves unrelated URLs, windows, methods and no-cors loads alone', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);

        send(1, 'https://panel.example.com/live/user/pass/43.ts');
        send(2, STREAM, { webContentsId: 8 });
        send(3, STREAM, { method: 'POST' });
        send(4, STREAM, { resourceType: 'script' });
        send(5, STREAM, {}, null);

        for (const id of [1, 2, 3, 4, 5]) {
            expect(receive(id, STREAM)).toBeUndefined();
        }
    });

    it('admits segments in the directory of a loaded HLS playlist', () => {
        scopeModule.setPlaybackCorsScope(PLAYLIST, 7);

        send(1, PLAYLIST);
        receive(1, PLAYLIST, { Location: [PLAYLIST_FINAL] }, 302);
        send(1, PLAYLIST_FINAL);
        receive(1, PLAYLIST_FINAL, {
            'Content-Type': ['application/vnd.apple.mpegurl'],
        });
        complete(1);

        expect(scopeModule.playbackCorsDirectoriesForTesting()).toEqual([
            'https://cdn.example.net/hls/42/',
        ]);

        const segment = 'https://cdn.example.net/hls/42/720p/seg-1.ts';
        send(2, segment);
        expect(receive(2, segment)).toEqual({
            'Access-Control-Allow-Origin': [APP_ORIGIN],
        });

        // Other directories, origins and non-media paths stay blocked.
        for (const [id, url] of [
            [3, 'https://cdn.example.net/other/seg-1.ts'],
            [4, 'https://evil.example/hls/42/seg-1.ts'],
            [5, 'https://cdn.example.net/hls/42/admin.json'],
        ] as const) {
            send(id, url);
            expect(receive(id, url)).toBeUndefined();
        }
    });

    it('drops every grant when another stream takes the scope', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);
        send(1, STREAM);

        scopeModule.setPlaybackCorsScope(PLAYLIST, 7);

        expect(receive(1, STREAM)).toBeUndefined();
        send(2, STREAM);
        expect(receive(2, STREAM)).toBeUndefined();
    });

    it('drops the grant when its own playback is released', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);
        scopeModule.releasePlaybackCorsScope(PLAYLIST);
        send(1, STREAM);
        expect(receive(1, STREAM)).not.toBeUndefined();

        scopeModule.releasePlaybackCorsScope(STREAM);
        send(2, STREAM);
        expect(receive(2, STREAM)).toBeUndefined();
    });

    it('stops treating a completed request id as admitted', () => {
        scopeModule.setPlaybackCorsScope(STREAM, 7);
        send(1, STREAM);
        complete(1);

        expect(receive(1, STREAM)).toBeUndefined();
    });

    it('records the browser Origin before a header override rewrites it', async () => {
        const overrides = await import('./request-header-overrides.service');
        overrides.configureRequestHeaderOverride(
            'ExampleAgent',
            'https://portal.example.com/',
            STREAM
        );
        scopeModule.setPlaybackCorsScope(STREAM, 7);

        const sent = send(1, STREAM);
        expect(sent['Origin']).toBe('https://portal.example.com');
        expect(receive(1, STREAM)).toEqual({
            'Access-Control-Allow-Origin': [APP_ORIGIN],
        });
    });
});
