import { sourceProbeControl } from './source-probe-control';
import type { SourceProbeContext } from '@iptvnator/shared/interfaces';
/**
 * This module handles all Stalker portal related IPC communications
 * between the frontend and the electron backend.
 */

import { ipcMain } from 'electron';
import {
    classifyStalkerAuthFailureBody,
    createPortalRequestFailureEnvelope,
    createStalkerAuthFailureMarker,
    normalizeStalkerPortalPageResponse,
    PortalDebugEvent,
    STALKER_REQUEST,
    buildStalkerIdentityRequestContext,
    buildStalkerRequestUrl,
} from '@iptvnator/shared/interfaces';
import { rememberStalkerPlaybackContext } from '../services/stalker-playback-context.service';
import { emitPortalDebugEvent } from './portal-debug.events';
import {
    classifyExpectedPortalFailure,
    logPortalRequestFailure,
} from './portal-request-outcome';
import { assertRemoteUrlAllowed } from './url-safety';
import {
    requestWithValidatedRedirects,
    ValidatedAxiosRequestConfig,
} from '../util/validated-axios';
import { loadAxios } from '../util/lazy-axios';
import {
    HostConnectivityGuardError,
    HostRequestToken,
    beginGuardedHostRequest,
    observeGuardedHostRequest,
    reportGuardedHostConnected,
    reportGuardedHostFailure,
    reportGuardedHostSuccess,
    releaseGuardedHostRequest,
} from '../util/host-connectivity-guard';

export default class StalkerEvents {
    static bootstrapStalkerEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

type StalkerResponseData = {
    js?: {
        cmd?: unknown;
    };
    [key: string]: unknown;
};

/**
 * Handle Stalker API requests with MAC address cookie and optional Bearer token
 */
ipcMain.handle(
    STALKER_REQUEST,
    async (
        event,
        payload: {
            url: string;
            macAddress: string;
            params: Record<string, string | number>;
            token?: string;
            serialNumber?: string;
            requestId?: string;
            probe?: SourceProbeContext;
            /**
             * Set by endpoint discovery only. Its probes walk several candidate
             * paths on one host and expect most of them to fail, so their
             * failures must not count towards the connectivity guard — and they
             * must not be fast-failed by it either, since discovery is how a
             * portal gets reclassified in the first place.
             */
            skipConnectionGuard?: boolean;
        }
    ) => {
        const probeControl = sourceProbeControl(
            event.sender?.id ?? 0,
            payload.probe
        );
        const startedAt = Date.now();
        let debugRequest: Record<string, unknown> | undefined;
        let requestUrlForLog = payload.url;
        let guardToken: HostRequestToken | null = null;
        // Set by the transport once the portal accepts the TCP connection, so
        // a timeout can be told apart from a host that never answered at all.
        let socketConnected = false;
        const countsTowardsGuard = !payload.skipConnectionGuard;
        try {
            const { url, macAddress, params, token, serialNumber, requestId } =
                payload;
            const { requestParams, headers, effectiveSerialNumber } =
                buildStalkerIdentityRequestContext({
                    macAddress,
                    params,
                    token,
                    serialNumber,
                });

            // SSRF/LFI guard: block non-http(s)/credentialed portal URLs.
            // Private/LAN targets remain allowed (users run local Stalker servers).
            await assertRemoteUrlAllowed(url, { allowPrivateNetworks: true });

            const fullUrl = buildStalkerRequestUrl(url, requestParams);
            requestUrlForLog = fullUrl;

            // Navigating a dead portal would otherwise queue dozens of
            // 15-second timeouts in a row. Exempt probes still report a
            // success, so a candidate that answers clears whatever the other
            // candidates' authentication attempts recorded.
            guardToken = countsTowardsGuard
                ? beginGuardedHostRequest(fullUrl)
                : observeGuardedHostRequest(fullUrl);

            // Determine timeout based on action type
            // create_link requests can take longer as server generates stream URL
            const isCreateLink = requestParams.action === 'create_link';
            const requestTimeout = isCreateLink ? 30000 : 15000;

            // Configure axios request
            const config: ValidatedAxiosRequestConfig = {
                onConnect: () => {
                    socketConnected = true;
                    reportGuardedHostConnected(guardToken);
                },
                method: 'GET',
                signal: probeControl.signal,
                url: fullUrl,
                headers,
                timeout: requestTimeout,
                validateStatus: (status) => status < 500, // Don't throw on 4xx errors
            };
            debugRequest = {
                method: config.method ?? 'GET',
                url: fullUrl,
                headers,
                timeout: requestTimeout,
                params: requestParams,
            };

            const response =
                await requestWithValidatedRedirects<StalkerResponseData>(
                    fullUrl,
                    config,
                    { allowPrivateNetworks: true }
                );

            // The host answered — whatever the status says, it is reachable.
            reportGuardedHostSuccess(guardToken);
            guardToken = null;

            // Check if response is successful
            if (response.status >= 400) {
                // The numeric code must live in the MESSAGE: ipcRenderer
                // strips custom properties from rejected values, and the
                // renderer's endpoint discovery needs to tell a 404 (probe
                // next candidate) from a network failure (stop probing).
                const httpError = new Error(
                    `HTTP Error ${response.status}: ${response.statusText}`
                ) as Error & { status: number; statusText?: string };
                httpError.status = response.status;
                httpError.statusText = response.statusText;
                throw httpError;
            }

            // The portal answers auth failures with HTTP 200 and a plain
            // text/html body ("Authorization failed.", "Access denied.",
            // "Unauthorized request."). Classify them here so the renderer
            // receives a structured marker instead of pattern-matching raw
            // response text.
            const authFailureBody = classifyStalkerAuthFailureBody(
                response.data
            );
            // An HTML page reached through redirects names where the portal
            // really lives; endpoint discovery derives its next candidates
            // from that address.
            const responseData = authFailureBody
                ? createStalkerAuthFailureMarker(authFailureBody)
                : normalizeStalkerPortalPageResponse(
                      response.data,
                      response.finalUrl
                  );

            // Return the response data
            if (
                params.action === 'create_link' &&
                response.data?.js?.cmd &&
                typeof response.data.js.cmd === 'string'
            ) {
                rememberStalkerPlaybackContext({
                    streamUrl: response.data.js.cmd,
                    portalUrl: url,
                    macAddress,
                    serialNumber: effectiveSerialNumber,
                    token,
                });
            }

            if (requestId) {
                const debugEvent: PortalDebugEvent = {
                    requestId,
                    provider: 'stalker',
                    operation: String(params.action ?? 'unknown'),
                    transport: 'electron-main',
                    startedAt: new Date(startedAt).toISOString(),
                    durationMs: Date.now() - startedAt,
                    status: 'success',
                    request: debugRequest,
                    response: responseData,
                };
                emitPortalDebugEvent(debugEvent);
            }

            return responseData;
        } catch (error) {
            if (payload.requestId) {
                const debugEvent: PortalDebugEvent = {
                    requestId: payload.requestId,
                    provider: 'stalker',
                    operation: String(payload.params?.action ?? 'unknown'),
                    transport: 'electron-main',
                    startedAt: new Date(startedAt).toISOString(),
                    durationMs: Date.now() - startedAt,
                    status: 'error',
                    request: debugRequest ?? {
                        method: 'GET',
                        url: payload.url,
                        params: payload.params,
                    },
                    error,
                };
                emitPortalDebugEvent(debugEvent);
            }

            if (error instanceof HostConnectivityGuardError) {
                // The failures that tripped the guard were logged when they
                // happened; a line per skipped request would be the very log
                // spam the guard exists to stop.
                throw error;
            }

            // Exempt probes never count failures, but an error carrying an
            // HTTP response still proves the origin answered — dropping that is
            // what would let the breaker open mid-discovery.
            reportGuardedHostFailure(guardToken, error, {
                countFailures: countsTowardsGuard,
                requestUrl: requestUrlForLog,
                connected: socketConnected,
            });

            // A cancelled request and an HTTP 401/403 are routine: resolve
            // them as a structured envelope so Electron does not log the
            // handler as failed. The renderer's data service rethrows them as
            // the errors the Stalker layers classify (an AbortError, or an
            // `HTTP Error <code>` carrying `status`), so a cancellation is
            // never read as an empty answer. Everything else keeps the
            // rejection shapes below and their error log.
            const expected = classifyExpectedPortalFailure(error);
            logPortalRequestFailure(
                STALKER_REQUEST,
                expected,
                error,
                requestUrlForLog,
                String(payload.params?.action ?? 'unknown')
            );
            if (expected) {
                return createPortalRequestFailureEnvelope(expected);
            }

            // Format error response
            if (loadAxios().isAxiosError(error) && error.response) {
                // A real HTTP response (5xx lands here via validateStatus).
                // Same parseable message shape as the 4xx branch: only the
                // message crosses ipcRenderer.invoke, and the renderer's
                // endpoint discovery must tell "this endpoint answered 5xx —
                // try the next candidate" from a host-level failure.
                const httpError = new Error(
                    `HTTP Error ${error.response.status}: ${error.response.statusText ?? ''}`
                ) as Error & { status: number };
                httpError.status = error.response.status;
                throw httpError;
            } else if (loadAxios().isAxiosError(error)) {
                // A real Error, not a plain object: Electron serializes
                // handler rejections via toString(), so a plain object
                // reaches the renderer as "[object Object]" and its
                // timeout-vs-connection classification is lost — discovery
                // would stop probing as if the whole host were unreachable.
                const message =
                    error.message || 'Failed to fetch data from Stalker portal';
                throw new Error(message, { cause: error });
            } else if (
                error &&
                typeof error === 'object' &&
                'message' in error
            ) {
                throw error;
            } else {
                throw {
                    type: 'ERROR',
                    message: 'An unknown error occurred',
                    status: 500,
                };
            }
        } finally {
            probeControl.dispose();
            releaseGuardedHostRequest(guardToken);
        }
    }
);
