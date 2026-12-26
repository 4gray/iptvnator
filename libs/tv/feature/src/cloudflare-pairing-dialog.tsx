import { useEffect, useRef, useState } from 'preact/hooks';
import { TvDialog } from '@iptvnator/tv/ui';
import { authorizeTv, TvPairingExpiredError } from '@iptvnator/tv/data-access';
import type { TvAccessSession } from '@iptvnator/tv/util';

export function CloudflarePairingDialog({
    url,
    close,
    connect,
}: {
    url: string;
    close: () => void;
    connect: (session: TvAccessSession, signal: AbortSignal) => Promise<void>;
}) {
    const [qr, setQr] = useState('');
    const [deadline, setDeadline] = useState(0);
    const [remaining, setRemaining] = useState(0);
    const [error, setError] = useState('');
    const [approved, setApproved] = useState<TvAccessSession>();
    const [retry, setRetry] = useState(0);
    const [saving, setSaving] = useState(false);
    const active = useRef<AbortController>();
    const inSave = useRef(false);
    useEffect(() => {
        if (!deadline || error || approved) return;
        const update = () =>
            setRemaining(
                Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
            );
        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, [deadline, error, approved]);
    async function save(session: TvAccessSession, signal: AbortSignal) {
        if (signal.aborted || inSave.current) return;
        inSave.current = true;
        setSaving(true);
        setError('');
        try {
            await connect(session, signal);
            if (!signal.aborted) close();
        } catch {
            if (!signal.aborted)
                setError(
                    'Could not save the approved connection. Retry saving before pairing again.'
                );
        } finally {
            inSave.current = false;
            if (!signal.aborted) setSaving(false);
        }
    }
    useEffect(() => {
        const job = new AbortController();
        active.current = job;
        setQr('');
        setDeadline(0);
        setRemaining(0);
        setError('');
        setApproved(undefined);
        void authorizeTv(url, job.signal, (image, expiry) => {
            if (!job.signal.aborted) {
                setDeadline(expiry);
                setRemaining(
                    Math.max(0, Math.ceil((expiry - Date.now()) / 1000))
                );
                setQr(image);
            }
        })
            .then((session) => {
                if (job.signal.aborted) return;
                setApproved(session);
                setQr('');
                void save(session, job.signal);
            })
            .catch((reason: unknown) => {
                if (!job.signal.aborted)
                    setError(
                        reason instanceof TvPairingExpiredError ||
                            (reason as Error | undefined)?.name ===
                                'TvPairingExpiredError'
                            ? 'This pairing code expired or is no longer available. Select Start again for a new code.'
                            : 'Cloudflare pairing could not finish. Check the server address, phone connection and approval, then try again.'
                    );
            });
        return () => job.abort();
    }, [url, retry]);
    return (
        <TvDialog
            title="Cloudflare TV sign-in"
            close={() => {
                if (!inSave.current) close();
            }}
        >
            {qr && !error ? (
                <>
                    <img
                        class="pairing-qr"
                        src={qr}
                        width={420}
                        height={420}
                        alt="Scan to sign in on your phone"
                    />
                    <p>
                        On your already paired phone, open IPTVnator Settings,
                        select Scan TV QR, then approve this TV and finish
                        secure sign-in. Pair another device is not the scanner.
                    </p>
                    <p>
                        Code expires in {Math.floor(remaining / 60)}:
                        {('0' + (remaining % 60)).slice(-2)}
                    </p>
                </>
            ) : null}
            {saving ? (
                <p role="status">Saving approved connection…</p>
            ) : !qr && !error ? (
                <p role="status">Preparing secure phone sign-in…</p>
            ) : null}
            {error ? (
                <>
                    <p role="alert">{error}</p>
                    {approved ? (
                        <button
                            onClick={() => {
                                if (active.current)
                                    void save(approved, active.current.signal);
                            }}
                        >
                            Retry saving pairing
                        </button>
                    ) : (
                        <button onClick={() => setRetry((n) => n + 1)}>
                            Start again
                        </button>
                    )}
                </>
            ) : null}
            <button disabled={saving} onClick={close}>
                Cancel
            </button>
        </TvDialog>
    );
}
