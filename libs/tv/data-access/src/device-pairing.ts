import { backendJson, backendUrl } from './backend';

export interface TvDeviceClaim {
    backend: string;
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

async function pairingPost(
    backend: string,
    action: 'start' | 'complete',
    body: object,
    signal: AbortSignal
) {
    checkAbort(signal);
    const reply = await backendJson(
        backend + '/v1/device-pairing/' + action,
        signal,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            credentials: 'omit',
        },
        15000
    );
    checkAbort(signal);
    return reply;
}

/** The QR contains the public claim identifier only, never its secret. */
export async function startDevicePairing(
    address: string,
    signal: AbortSignal
): Promise<TvDeviceClaim> {
    const backend = backendUrl(address);
    const reply = await pairingPost(
        backend,
        'start',
        { name: 'IPTVnator TV' },
        signal
    );
    if (
        !opaque(reply?.claimId) ||
        !opaque(reply?.claimSecret) ||
        typeof reply.confirmationCode !== 'string' ||
        !/^\d{6}$/.test(reply.confirmationCode)
    )
        throw new Error('Invalid device pairing response.');
    const origin = new URL(backend).origin;
    const path = '/approve-device/' + reply.claimId;
    const url = new URL(reply.approvalUrl ?? path, origin);
    if (
        url.origin !== origin ||
        url.pathname !== path ||
        url.search ||
        url.hash ||
        url.username ||
        url.password
    )
        throw new Error('Pairing approval address does not match this server.');
    return {
        backend,
        claimId: reply.claimId,
        claimSecret: reply.claimSecret,
        confirmationCode: reply.confirmationCode,
        approvalUrl: url.href,
    };
}

export async function completeDevicePairing(
    claim: TvDeviceClaim,
    signal: AbortSignal
): Promise<TvPairedDevice | undefined> {
    const reply = await pairingPost(
        claim.backend,
        'complete',
        { claimId: claim.claimId, claimSecret: claim.claimSecret },
        signal
    );
    if (reply?.status === 'pending') return undefined;
    if (
        reply?.status !== 'approved' ||
        !opaque(reply.token) ||
        typeof reply.instanceId !== 'string' ||
        !reply.instanceId
    )
        throw new Error('Invalid device pairing completion.');
    return {
        backend: claim.backend,
        instanceId: reply.instanceId,
        token: reply.token,
    };
}
