/**
 * Per-route provider request timeouts in milliseconds, shared by every gateway
 * transport and matching the Electron handlers, so all runtimes give up at the
 * same point:
 *
 * - `xtream` — `xtream.events.ts` (30 s for the Xtream API)
 * - `stalker` / `stalkerCreateLink` — `stalker.events.ts`; `create_link` gets
 *   longer because the portal mints a stream URL before answering
 * - `playlist` — `PLAYLIST_FETCH_TIMEOUT_MS` in `playlist-source.ts` (120 s:
 *   some panels build the M3U on demand before sending the first byte)
 * - `backgroundPlaylist` — the 30 s idle timeout for source synchronization
 * - `epg` — the EPG worker streams its download with no explicit timeout, so
 *   there is no number to copy; 30 s bounds a silent host without capping a
 *   healthy long transfer.
 *
 * Each value bounds the wait for response headers and then the body's
 * inactivity, as the web backend's axios transport applies it. It is not a
 * wall-clock deadline: a large download that keeps delivering bytes is never
 * cut off, only a stalled one.
 */
export const PROVIDER_REQUEST_TIMEOUT_MS = {
    backgroundPlaylist: 30000,
    epg: 30000,
    playlist: 120000,
    stalker: 15000,
    stalkerCreateLink: 30000,
    xtream: 30000,
} as const;

/** One provider request, ready for a transport to send. */
export interface ProviderHttpRequest {
    /** Absolute URL to request. */
    readonly url: string;
    /** Query params to serialize separately (Xtream only). */
    readonly params?: Record<string, string>;
    readonly headers?: Record<string, string>;
    readonly timeoutMs: number;
}

/** The JSON error body a gateway route answers with. */
export interface ProviderGatewayFailure {
    readonly status: number;
    readonly message: string;
    readonly code?: string;
}

/**
 * Builds a gateway error body. Keys are inserted as `message`, `status`,
 * `code` — the order the web backend has always serialized — so every
 * transport emits the same JSON bytes.
 */
export function providerGatewayFailure(
    status: number,
    message: string,
    code?: string
): ProviderGatewayFailure {
    return code ? { message, status, code } : { message, status };
}

/**
 * Answer for a `targetId` the gateway does not know (restarted, expired or
 * evicted), sent before any provider request. Clients match this code or the
 * exact message to register the target again.
 */
export const PROVIDER_TARGET_NOT_FOUND: ProviderGatewayFailure = Object.freeze(
    providerGatewayFailure(
        404,
        'Provider target not found',
        'PROVIDER_TARGET_NOT_FOUND'
    )
);

/**
 * Answer for a request without the gateway's current token. A client that
 * holds an older one (a restarted device service) locates the gateway again;
 * a provider's own 401, which the `parse` route relays, carries no code.
 */
export const PROVIDER_GATEWAY_TOKEN_REJECTED: ProviderGatewayFailure =
    Object.freeze(
        providerGatewayFailure(401, 'Unauthorized', 'GATEWAY_TOKEN_REJECTED')
    );

/**
 * Names a relayed reply of the TV device service. A relay can only end early
 * once it has started, so after one breaks off the client asks
 * `GET /replies/<id>` whether the gateway's size limit cut it.
 */
export const PROVIDER_REPLY_HEADER = 'X-Iptvnator-Reply';
