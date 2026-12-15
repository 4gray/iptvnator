import {
    handleMagUserAgentRejection,
    MAG_STREAM_FALLBACK_USER_AGENT,
    resetMagUserAgentRetryState,
    resolveExternalStreamUserAgent,
    selectStreamUserAgent,
    trackMagUserAgentRequest,
} from './mag-user-agent-retry';

const QT_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) MAG250';
const ORIGIN = 'http://portal.example';
const STREAM = `${ORIGIN}/live/1.ts?play_token=synthetic`;

function rejection(id: number, statusCode = 401, method = 'GET') {
    return handleMagUserAgentRejection({
        id,
        method,
        statusCode,
        url: STREAM,
    } as Electron.OnHeadersReceivedListenerDetails);
}

describe('MAG User-Agent retry state', () => {
    beforeEach(() => resetMagUserAgentRetryState());

    it('redirects without response headers and ignores non-GET requests', () => {
        trackMagUserAgentRequest(1, ORIGIN, QT_UA);
        expect(rejection(1, 401, 'HEAD')).toEqual({});

        trackMagUserAgentRequest(2, ORIGIN, QT_UA);
        expect(rejection(2)).toEqual({
            statusLine: 'HTTP/1.1 307 Temporary Redirect',
            responseHeaders: { Location: [STREAM] },
        });
        expect(selectStreamUserAgent(ORIGIN, QT_UA)).toBe(
            MAG_STREAM_FALLBACK_USER_AGENT
        );
    });

    it('bounds the requests that never report headers', () => {
        trackMagUserAgentRequest(1, ORIGIN, QT_UA);
        for (let id = 2; id <= 501; id++) {
            trackMagUserAgentRequest(id, 'http://other.example', QT_UA);
        }
        // Request 1 was dropped when the map overflowed.
        expect(rejection(1)).toEqual({});
        expect(selectStreamUserAgent(ORIGIN, QT_UA)).toBe(QT_UA);
    });
});

describe('external player preflight', () => {
    const fetchMock = jest.fn();
    const respond = (
        status: number,
        body: { cancel: () => void } | null = null
    ) => Promise.resolve({ status, body });

    beforeEach(() => {
        resetMagUserAgentRetryState();
        fetchMock.mockReset();
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    it('switches to the short UA when only the QtEmbedded UA gets 401', async () => {
        const cancel = jest.fn();
        fetchMock
            .mockImplementationOnce(() => respond(401, { cancel }))
            .mockImplementationOnce(() => respond(206, { cancel }));

        const playerHeaders = {
            Cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
            'user-agent': QT_UA,
            Range: 'bytes=100-',
        };
        await expect(
            resolveExternalStreamUserAgent(STREAM, QT_UA, playerHeaders)
        ).resolves.toBe(MAG_STREAM_FALLBACK_USER_AGENT);
        // The player's credentials travel with the probe; UA and Range are
        // the probe's own.
        expect(fetchMock.mock.calls.map(([, init]) => init.headers)).toEqual([
            {
                Cookie: playerHeaders.Cookie,
                'User-Agent': QT_UA,
                Range: 'bytes=0-0',
            },
            {
                Cookie: playerHeaders.Cookie,
                'User-Agent': MAG_STREAM_FALLBACK_USER_AGENT,
                Range: 'bytes=0-0',
            },
        ]);
        // Probe bodies are released, not downloaded.
        expect(cancel).toHaveBeenCalledTimes(2);

        // The origin is remembered, also for the built-in players.
        await expect(
            resolveExternalStreamUserAgent(`${ORIGIN}/live/2.ts`, QT_UA)
        ).resolves.toBe(MAG_STREAM_FALLBACK_USER_AGENT);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(selectStreamUserAgent(ORIGIN, QT_UA)).toBe(
            MAG_STREAM_FALLBACK_USER_AGENT
        );
    });

    it.each([
        ['the MAG UA works', [200]],
        ['both UAs get 401', [401, 401]],
        ['the short UA probe remains transient', [401, 'error', 'error']],
        ['the first probe remains transient', ['error', 'error']],
        ['the fallback UA remains server-failed', [401, 503, 503]],
        ['the probe is permanently forbidden', [403]],
    ])('keeps the requested UA when %s', async (_case, answers) => {
        for (const answer of answers) {
            fetchMock.mockImplementationOnce(() =>
                answer === 'error'
                    ? Promise.reject(new Error('synthetic network error'))
                    : respond(answer as number)
            );
        }

        await expect(
            resolveExternalStreamUserAgent(STREAM, QT_UA)
        ).resolves.toBe(QT_UA);
        expect(fetchMock).toHaveBeenCalledTimes(answers.length);
        expect(selectStreamUserAgent(ORIGIN, QT_UA)).toBe(QT_UA);
    });

    it('retries a transient initial probe before resolving the accepted UA', async () => {
        fetchMock
            .mockRejectedValueOnce(new Error('synthetic network error'))
            .mockImplementationOnce(() => respond(401))
            .mockImplementationOnce(() => respond(206));

        await expect(
            resolveExternalStreamUserAgent(STREAM, QT_UA)
        ).resolves.toBe(MAG_STREAM_FALLBACK_USER_AGENT);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('retries a transient fallback-UA probe before selecting it', async () => {
        fetchMock
            .mockImplementationOnce(() => respond(401))
            .mockImplementationOnce(() => respond(503))
            .mockImplementationOnce(() => respond(206));

        await expect(
            resolveExternalStreamUserAgent(STREAM, QT_UA)
        ).resolves.toBe(MAG_STREAM_FALLBACK_USER_AGENT);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('finishes the slowest retry sequence before external launch recovery expires', async () => {
        jest.useFakeTimers();
        const statuses = [503, 401, 503, 206];
        fetchMock.mockImplementation(() => {
            const status = statuses.shift();
            return new Promise((resolve) =>
                setTimeout(() => resolve({ status, body: null }), 1900)
            );
        });

        try {
            const startedAt = Date.now();
            const result = resolveExternalStreamUserAgent(STREAM, QT_UA);
            for (const delay of [1900, 250, 1900, 1900, 250, 1900]) {
                await jest.advanceTimersByTimeAsync(delay);
            }

            await expect(result).resolves.toBe(MAG_STREAM_FALLBACK_USER_AGENT);
            expect(Date.now() - startedAt).toBeLessThan(10_000);
            expect(fetchMock).toHaveBeenCalledTimes(4);
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([
        ['another UA', STREAM, 'VLC/3.0'],
        ['no UA', STREAM, undefined],
        ['an unparsable URL', 'not a url', QT_UA],
    ])('does not probe for %s', async (_case, url, userAgent) => {
        await expect(
            resolveExternalStreamUserAgent(url, userAgent)
        ).resolves.toBe(userAgent);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
