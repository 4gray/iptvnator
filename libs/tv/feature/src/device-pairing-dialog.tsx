import { useEffect, useRef, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { TvDialog } from '@iptvnator/tv/ui';
import {
    startDevicePairing,
    completeDevicePairing,
    retryableDevicePairingFailure,
    type TvDeviceClaim,
    type TvPairedDevice,
} from '@iptvnator/tv/data-access';

export function DevicePairingDialog({
    url,
    close,
    connect,
}: {
    url: string;
    close: () => void;
    connect: (device: TvPairedDevice, signal: AbortSignal) => Promise<void>;
}) {
    const [claim, setClaim] = useState<TvDeviceClaim>();
    const [device, setDevice] = useState<TvPairedDevice>();
    const [qr, setQr] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [retry, setRetry] = useState(0);
    const [confirmedOrigin, setConfirmedOrigin] = useState(false);
    const confirmOrigin = useRef<() => void>();
    const controller = useRef<AbortController>();
    const savingRef = useRef(false);
    const cancel = () => {
        if (!savingRef.current) close();
    };
    async function save(approved: TvPairedDevice, signal: AbortSignal) {
        if (signal.aborted || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        setError('');
        try {
            await connect(approved, signal);
            if (!signal.aborted) close();
        } catch {
            if (!signal.aborted)
                setError(
                    'Could not save pairing. Retry saving or start again.'
                );
        } finally {
            savingRef.current = false;
            if (!signal.aborted) setSaving(false);
        }
    }
    useEffect(
        () =>
            startPairingSession({
                url,
                controller,
                confirmOrigin,
                setError,
                setDevice,
                setClaim,
                setQr,
                setConfirmedOrigin,
                save,
            }),
        [url, retry]
    );

    return (
        <TvDialog title="Pair this TV" close={cancel}>
            {claim && qr && !device && !error ? (
                <PairingApproval
                    claim={claim}
                    qr={qr}
                    confirmed={confirmedOrigin}
                    confirm={() => confirmOrigin.current?.()}
                />
            ) : saving ? (
                <p role="status">Saving approved pairing…</p>
            ) : !error ? (
                <p role="status">Starting pairing…</p>
            ) : null}
            {error && (
                <>
                    <p role="alert">{error}</p>
                    {device && (
                        <button
                            onClick={() => {
                                const active = controller.current?.signal;
                                if (active) void save(device, active);
                            }}
                        >
                            Retry saving pairing
                        </button>
                    )}
                    <button onClick={() => setRetry((value) => value + 1)}>
                        Start again
                    </button>
                </>
            )}
            <button disabled={saving} onClick={cancel}>
                Cancel
            </button>
        </TvDialog>
    );
}

interface PairingSession {
    url: string;
    controller: { current: AbortController | undefined };
    confirmOrigin: { current: (() => void) | undefined };
    setError: (value: string) => void;
    setDevice: (value: TvPairedDevice | undefined) => void;
    setClaim: (value: TvDeviceClaim | undefined) => void;
    setQr: (value: string) => void;
    setConfirmedOrigin: (value: boolean) => void;
    save: (device: TvPairedDevice, signal: AbortSignal) => Promise<void>;
}

function startPairingSession({
    url,
    controller,
    confirmOrigin,
    setError,
    setDevice,
    setClaim,
    setQr,
    setConfirmedOrigin,
    save,
}: PairingSession) {
    const abort = new AbortController();
    controller.current = abort;
    const signal = abort.signal;
    let timer: ReturnType<typeof setTimeout>;
    let retryDelay = 3000;
    const fail = () => {
        if (!signal.aborted)
            setError(
                'Pairing could not finish. Check your server and start again.'
            );
    };
    function schedule(current: TvDeviceClaim, delay: number) {
        timer = setTimeout(
            () => void poll(current),
            Math.max(0, Math.min(delay, current.expiresAt - Date.now()))
        );
    }
    async function poll(current: TvDeviceClaim) {
        if (signal.aborted) return;
        if (Date.now() >= current.expiresAt) {
            fail();
            return;
        }
        try {
            const approved = await completeDevicePairing(current, signal);
            if (signal.aborted) return;
            if (!approved) {
                retryDelay = 3000;
                schedule(current, retryDelay);
                return;
            }
            // Keep the one-time approved device in memory until its local
            // write succeeds. Retrying a failed write must not re-claim it.
            setDevice(approved);
            await save(approved, signal);
        } catch (failure) {
            if (signal.aborted) return;
            if (
                retryableDevicePairingFailure(failure) &&
                Date.now() < current.expiresAt
            ) {
                schedule(current, retryDelay);
                retryDelay = Math.min(10000, retryDelay * 2);
            } else fail();
        }
    }
    setError('');
    setDevice(undefined);
    setClaim(undefined);
    setQr('');
    setConfirmedOrigin(false);
    confirmOrigin.current = undefined;
    void startDevicePairing(url, signal)
        .then(async (next) => {
            const image = await QRCode.toDataURL(next.approvalUrl, {
                width: 360,
                margin: 4,
                errorCorrectionLevel: 'M',
            });
            if (signal.aborted) return;
            setClaim(next);
            setQr(image);
            const sameOrigin =
                new URL(next.backend).origin ===
                new URL(next.approvalUrl).origin;
            if (sameOrigin) {
                setConfirmedOrigin(true);
                void poll(next);
                return;
            }
            // The instance ID is public, not authentication of the alternate address.
            // Only the owner can confirm the configured public origin.
            confirmOrigin.current = () => {
                if (signal.aborted) return;
                confirmOrigin.current = undefined;
                clearTimeout(timer);
                setConfirmedOrigin(true);
                void poll(next);
            };
            timer = setTimeout(fail, Math.max(0, next.expiresAt - Date.now()));
        })
        .catch(fail);
    return () => {
        abort.abort();
        clearTimeout(timer);
        confirmOrigin.current = undefined;
    };
}

function PairingInstructions({
    claim,
    qr,
}: {
    claim: TvDeviceClaim;
    qr: string;
}) {
    return (
        <>
            <img class="pairing-qr" src={qr} alt="Scan to approve this TV" />
            <p>
                Scan with an approved IPTVnator phone and confirm that the codes
                match. You can also approve this TV in Server settings on your
                computer. Browser approval requires HTTPS.
            </p>
            <p role="status">
                Confirmation code: <strong>{claim.confirmationCode}</strong>
            </p>
        </>
    );
}

function PairingApproval({
    claim,
    qr,
    confirmed,
    confirm,
}: {
    claim: TvDeviceClaim;
    qr: string;
    confirmed: boolean;
    confirm: () => void;
}) {
    if (confirmed) return <PairingInstructions claim={claim} qr={qr} />;
    return (
        <>
            <p>The server suggested a separate HTTPS approval address:</p>
            <p>
                <strong>{new URL(claim.approvalUrl).origin}</strong>
            </p>
            <p>
                Check that it exactly matches the HTTPS address you configured
                in Server settings. Only continue if you recognize it.
            </p>
            <button onClick={confirm}>Show QR for this server</button>
        </>
    );
}
