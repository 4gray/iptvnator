import { backendJson, backendUrl, BackendRequestError } from './backend';
import { nativePairingJson, needsNativePairing } from './native-pairing';

export interface TvDeviceClaim {
    backend: string;
    instanceId: string;
    expiresAt: number;
    claimId: string;
    claimSecret: string;
    confirmationCode: string;
    approvalUrl: string;
}

export interface TvPairedDevice {
    backend: string;
    instanceId: string;
    token: string;
}

const opaque = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const checkAbort = (signal: AbortSignal) => {
    if (signal.aborted)
        throw new DOMException('Pairing cancelled.', 'AbortError');
};
const MAX_CLAIM_MS = 300000;
// The native helper verifies identity then sends the action, with 12s per request.
const pairingTimeout = () => (needsNativePairing() ? 25000 : 15000);

async function pairingPost(
    backend: string,
    action: 'start' | 'complete',
    body: { name?: string; claimId?: string; claimSecret?: string },
    instanceId: string,
    signal: AbortSignal,
    timeout = pairingTimeout()
) {
    checkAbort(signal);
    const reply = needsNativePairing()
        ? await nativePairingJson(
              backend,
              action,
              signal,
              instanceId,
              body,
              timeout
          )
        : await backendJson(
              backend + '/v1/device-pairing/' + action,
              signal,
              {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body),
                  credentials: 'omit',
              },
              timeout
          );
    checkAbort(signal);
    return reply;
}

async function pairingInstance(backend: string, signal: AbortSignal) {
    checkAbort(signal);
    const info = needsNativePairing()
        ? await nativePairingJson(backend, 'instance', signal)
        : await backendJson(backend + '/v1/instance', signal, {
              credentials: 'omit',
          });
    checkAbort(signal);
    if (
        info?.service !== 'iptvnator' ||
        info.apiVersion !== 1 ||
        info.storage !== 'server' ||
        typeof info.instanceId !== 'string' ||
        !info.instanceId ||
        !['none', 'token'].includes(info.auth)
    )
        throw new Error(
            'This server does not offer a compatible shared library.'
        );
    return info.instanceId as string;
}

async function verifiedApprovalUrl(
    backend: string,
    instanceId: string,
    claimId: string,
    approvalUrl: unknown,
    signal: AbortSignal
) {
    const origin = new URL(backend).origin;
    const path = '/approve-device/' + claimId;
    if (approvalUrl != null && typeof approvalUrl !== 'string')
        throw new Error('Invalid pairing approval address.');
    const url = new URL(approvalUrl ?? path, origin);
    const mismatch = () =>
        new Error('Pairing approval address does not match this server.');
    if (
        url.pathname !== path ||
        url.search ||
        url.hash ||
        url.username ||
        url.password
    )
        throw mismatch();
    if (url.origin !== origin) {
        if (url.protocol !== 'https:') throw mismatch();
        // Never send the claim secret, bearer token or cookies to another origin.
        // backendJson also refuses redirects during public instance discovery.
        const remoteId = await pairingInstance(url.origin + '/api', signal);
        if (remoteId !== instanceId) throw mismatch();
        // A public ID is only a continuity check; the TV asks the viewer
        // to confirm this alternate origin before revealing its QR code.
    }
    return url.href;
}

/** The QR contains the public claim identifier only, never its secret. */
export async function startDevicePairing(
    address: string,
    signal: AbortSignal
): Promise<TvDeviceClaim> {
    const backend = backendUrl(address);
    const instanceId = await pairingInstance(backend, signal);
    const deadline = Date.now() + MAX_CLAIM_MS;
    const reply = await pairingPost(
        backend,
        'start',
        { name: 'IPTVnator TV' },
        instanceId,
        signal
    );
    if (
        !opaque(reply?.claimId) ||
        !opaque(reply?.claimSecret) ||
        typeof reply.confirmationCode !== 'string' ||
        !/^\d{6}$/.test(reply.confirmationCode) ||
        typeof reply.expiresAt !== 'string'
    )
        throw new Error('Invalid device pairing response.');
    const expiresAt = Math.min(deadline, Date.parse(reply.expiresAt));
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
        throw new Error('Pairing claim has expired.');
    const approvalUrl = await verifiedApprovalUrl(
        backend,
        instanceId,
        reply.claimId,
        reply.approvalUrl,
        signal
    );
    return {
        backend,
        instanceId,
        expiresAt,
        claimId: reply.claimId,
        claimSecret: reply.claimSecret,
        confirmationCode: reply.confirmationCode,
        approvalUrl,
    };
}

export function retryableDevicePairingFailure(error: unknown) {
    return error instanceof BackendRequestError && error.retryable;
}

export async function completeDevicePairing(
    claim: TvDeviceClaim,
    signal: AbortSignal
): Promise<TvPairedDevice | undefined> {
    checkAbort(signal);
    const remaining = claim.expiresAt - Date.now();
    if (remaining <= 0) throw new Error('Pairing claim has expired.');
    const reply = await pairingPost(
        claim.backend,
        'complete',
        { claimId: claim.claimId, claimSecret: claim.claimSecret },
        claim.instanceId,
        signal,
        Math.min(pairingTimeout(), remaining)
    );
    if (claim.expiresAt <= Date.now())
        throw new Error('Pairing claim has expired.');
    if (reply?.status === 'pending') return undefined;
    if (
        reply?.status !== 'approved' ||
        !opaque(reply.token) ||
        reply.instanceId !== claim.instanceId
    )
        throw new Error('Invalid device pairing completion.');
    return {
        backend: claim.backend,
        instanceId: claim.instanceId,
        token: reply.token,
    };
}
