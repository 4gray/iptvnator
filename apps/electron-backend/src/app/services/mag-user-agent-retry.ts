/**
 * Some reseller stream servers answer HTTP 401 to the browser-style MAG
 * User-Agent (`Mozilla/5.0 (QtEmbedded; …) MAG250`) that Stalker streams get
 * by default, yet serve the same URL to the short STB form — while other
 * portals filter streams on the MAG UA, so neither form can be the default.
 *
 * A 401 answering the QtEmbedded UA is therefore turned into a 307 back to the
 * same URL. The repeat passes the header listener again, which now sends the
 * short UA for that origin; the origin keeps it for the rest of the process.
 * One retry per origin: a second 401 is the stream's real answer.
 */
export const MAG_STREAM_FALLBACK_USER_AGENT = 'MAG200 stbapp ver: 2 rev: 250';

const QT_EMBEDDED_USER_AGENT = /QtEmbedded/i;
/** Bounds requests that never report headers (aborted, network errors). */
const MAX_PENDING_REQUESTS = 500;

const rejectingOrigins = new Set<string>();
const pendingRequestOrigins = new Map<number, string>();

/** The UA to send: the short STB form once the origin refused the long one. */
export function selectStreamUserAgent(
    origin: string | undefined,
    userAgent: string
): string {
    return origin &&
        rejectingOrigins.has(origin) &&
        QT_EMBEDDED_USER_AGENT.test(userAgent)
        ? MAG_STREAM_FALLBACK_USER_AGENT
        : userAgent;
}

/** Remembers a request that leaves with the QtEmbedded UA. */
export function trackMagUserAgentRequest(
    requestId: number,
    origin: string | undefined,
    userAgent: string
): void {
    if (!origin || !QT_EMBEDDED_USER_AGENT.test(userAgent)) {
        return;
    }
    if (pendingRequestOrigins.size >= MAX_PENDING_REQUESTS) {
        pendingRequestOrigins.clear();
    }
    pendingRequestOrigins.set(requestId, origin);
}

export function handleMagUserAgentRejection(
    details: Electron.OnHeadersReceivedListenerDetails
): Electron.HeadersReceivedResponse {
    const origin = pendingRequestOrigins.get(details.id);
    pendingRequestOrigins.delete(details.id);

    if (
        !origin ||
        details.statusCode !== 401 ||
        details.method !== 'GET' ||
        rejectingOrigins.has(origin)
    ) {
        return {};
    }

    rejectingOrigins.add(origin);
    // Keep the server's own headers: its CORS answer must still cover the
    // redirect for fetch-based players loading from file://.
    const responseHeaders = Object.fromEntries(
        Object.entries(details.responseHeaders ?? {}).filter(
            ([name]) => name.toLowerCase() !== 'location'
        )
    );
    responseHeaders['Location'] = [details.url];
    return {
        statusLine: 'HTTP/1.1 307 Temporary Redirect',
        responseHeaders,
    };
}

// Four sequential probes and two retry delays must fit under the 10 s
// external-playback launch timeout.
const PROBE_TIMEOUT_MS = 2000;
const PROBE_RETRY_DELAY_MS = 250;

function isTransientProbeStatus(status: number): boolean {
    return (
        status === 0 ||
        status === 408 ||
        status === 425 ||
        status === 429 ||
        (status >= 500 && status < 600)
    );
}

async function probeStatus(
    url: string,
    userAgent: string,
    headers: Record<string, string>
): Promise<number> {
    // The player's own headers (portal cookie, Bearer token) minus the two set
    // here, so a credential-gated stream answers the probe as it would the
    // player.
    const probeHeaders = Object.fromEntries(
        Object.entries(headers).filter(
            ([name]) => !/^(user-agent|range)$/i.test(name)
        )
    );
    try {
        const response = await fetch(url, {
            headers: {
                ...probeHeaders,
                'User-Agent': userAgent,
                Range: 'bytes=0-0',
            },
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        await response.body?.cancel();
        return response.status;
    } catch {
        return 0;
    }
}

async function probeStatusWithTransientRetry(
    url: string,
    userAgent: string,
    headers: Record<string, string>
): Promise<number> {
    const status = await probeStatus(url, userAgent, headers);
    if (!isTransientProbeStatus(status)) {
        return status;
    }
    if (status !== 0) {
        await new Promise<void>((resolve) =>
            setTimeout(resolve, PROBE_RETRY_DELAY_MS)
        );
    }
    return probeStatus(url, userAgent, headers);
}

/** Whether a launch with this UA may wait for a pre-launch probe. */
export function mayProbeStreamUserAgent(
    userAgent: string | undefined
): boolean {
    return !!userAgent && QT_EMBEDDED_USER_AGENT.test(userAgent);
}

/**
 * External players cannot be redirected mid-request, so their UA is chosen
 * before launch: an origin already known to refuse the QtEmbedded UA gets the
 * short form at once; otherwise one ranged probe checks for that 401 and a
 * second confirms the short UA is accepted. Transient probe failures get one
 * retry before the requested UA is used. Only QtEmbedded UAs are probed — the
 * same-host Stalker streams — so other players and providers see no extra
 * request.
 */
export async function resolveExternalStreamUserAgent(
    url: string,
    userAgent: string | undefined,
    headers: Record<string, string> = {}
): Promise<string | undefined> {
    if (!userAgent || !mayProbeStreamUserAgent(userAgent)) {
        return userAgent;
    }
    let origin: string;
    try {
        origin = new URL(url).origin;
    } catch {
        return userAgent;
    }
    if (rejectingOrigins.has(origin)) {
        return MAG_STREAM_FALLBACK_USER_AGENT;
    }
    if (
        (await probeStatusWithTransientRetry(url, userAgent, headers)) !== 401
    ) {
        return userAgent;
    }
    const fallbackStatus = await probeStatusWithTransientRetry(
        url,
        MAG_STREAM_FALLBACK_USER_AGENT,
        headers
    );
    if (fallbackStatus === 401 || isTransientProbeStatus(fallbackStatus)) {
        return userAgent;
    }
    rejectingOrigins.add(origin);
    return MAG_STREAM_FALLBACK_USER_AGENT;
}

/** Test seam: the state is process-wide on purpose. */
export function resetMagUserAgentRetryState(): void {
    rejectingOrigins.clear();
    pendingRequestOrigins.clear();
}
