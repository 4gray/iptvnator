import { useEffect, useRef, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { TvDialog } from '@iptvnator/tv/ui';
import {
    startDevicePairing,
    completeDevicePairing,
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
    useEffect(() => {
        const abort = new AbortController();
        controller.current = abort;
        const signal = abort.signal;
        let timer: ReturnType<typeof setTimeout>;
        const deadline = Date.now() + 300000;
        const fail = () => {
            if (!signal.aborted)
                setError(
                    'Pairing could not finish. Check your server and start again.'
                );
        };
        async function poll(current: TvDeviceClaim) {
            if (signal.aborted) return;
            if (Date.now() >= deadline) {
                fail();
                return;
            }
            try {
                const approved = await completeDevicePairing(current, signal);
                if (signal.aborted) return;
                if (!approved) {
                    timer = setTimeout(() => void poll(current), 3000);
                    return;
                }
                // Keep the one-time approved device in memory until its local
                // write succeeds. Retrying a failed write must not re-claim it.
                setDevice(approved);
                await save(approved, signal);
            } catch {
                fail();
            }
        }
        setError('');
        setDevice(undefined);
        setClaim(undefined);
        setQr('');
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
                void poll(next);
            })
            .catch(fail);
        return () => {
            abort.abort();
            clearTimeout(timer);
        };
    }, [url, retry]);

    return (
        <TvDialog title="Pair this TV" close={cancel}>
            {claim && qr && !device && !error ? (
                <>
                    <img
                        class="pairing-qr"
                        src={qr}
                        alt="Scan to approve this TV"
                    />
                    <p>
                        Scan with an approved IPTVnator phone and confirm that
                        the codes match. You can also approve this TV in Server
                        settings on your computer. Browser approval requires
                        HTTPS.
                    </p>
                    <p role="status">
                        Confirmation code:{' '}
                        <strong>{claim.confirmationCode}</strong>
                    </p>
                </>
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
