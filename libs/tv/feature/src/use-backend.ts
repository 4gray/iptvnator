import { useEffect, useRef, useState } from 'preact/hooks';
import {
    BackendInfo,
    backendUrl,
    checkBackend,
    discoverBackends,
    providerGatewayMode,
} from '@iptvnator/tv/data-access';
import { LatestRequest, UserData } from '@iptvnator/tv/util';
import { BackendSetup } from './backend-setup';
const NO_BACKEND = 'Not using a home server';
const HEALTH_CHECK_MS = 30_000;

const failureText = (error: unknown) =>
    error instanceof Error ? error.message : 'Backend is unavailable.';

/** Recheck the saved backend while nothing else is being entered or set up. */
function useHealthCheck(enabled: boolean, check: () => void) {
    const latest = useRef(check);
    latest.current = check;
    useEffect(() => {
        if (!enabled) return;
        const timer = setInterval(() => {
            if (!document.hidden) latest.current();
        }, HEALTH_CHECK_MS);
        return () => clearInterval(timer);
    }, [enabled]);
}

export function useBackend(
    data: UserData,
    ready: boolean,
    update: (change: (data: UserData) => UserData) => Promise<void>
) {
    const [url, setUrl] = useState('');
    const [token, setToken] = useState('');
    const [status, setStatus] = useState(NO_BACKEND);
    const [connected, setConnected] = useState(false);
    const [searching, setSearching] = useState(false);
    const [found, setFound] = useState<BackendInfo[]>([]);
    const lane = useRef(new LatestRequest());
    const setup = useRef(new BackendSetup());
    const initialized = useRef(false);
    const latest = useRef({ data, update });
    latest.current = { data, update };
    function editUrl(value: string) {
        lane.current.cancel();
        setSearching(false);
        setConnected(false);
        setStatus('Not checked');
        setUrl(value);
        if (value.replace(/\/$/, '') !== data.backend.replace(/\/$/, ''))
            setToken('');
    }
    function editToken(value: string) {
        lane.current.cancel();
        setSearching(false);
        setConnected(false);
        setStatus('Not checked');
        setToken(value);
    }
    async function connect(value = url, secret = token, persist = true) {
        const job = lane.current.start();
        setup.current.begin(persist ? job : undefined);
        setSearching(false);
        setConnected(false);
        setStatus('Checking backend…');
        try {
            const info = await checkBackend(value, secret, job.signal);
            if (!lane.current.owns(job)) return false;
            if (persist) {
                // The verified settings write is serialized by the repository;
                // once queued it is a commit, not a cancellable network check.
                setup.current.commit(job);
                setStatus('Saving backend settings.');
                await latest.current.update((d) => ({
                    ...d,
                    backend: info.url,
                    backendToken: secret,
                }));
            }
            if (!lane.current.owns(job)) return false;
            setUrl(info.url);
            setToken(secret);
            setStatus('Connected');
            setConnected(true);
            setFound([]);
            return true;
        } catch (error) {
            if (lane.current.owns(job)) setStatus(failureText(error));
            return false;
        } finally {
            setup.current.end(job);
        }
    }
    async function find() {
        const job = lane.current.start();
        setup.current.begin(job);
        setSearching(true);
        setConnected(false);
        setFound([]);
        setStatus('Looking for IPTVnator in your local network…');
        const matches: BackendInfo[] = [];
        await discoverBackends(job.signal, (info) => {
            if (
                lane.current.owns(job) &&
                !matches.some((x) => x.url === info.url)
            ) {
                matches.push(info);
                setFound([...matches]);
            }
        });
        if (!lane.current.owns(job)) return;
        setup.current.end(job);
        setSearching(false);
        if (matches.length === 1 && matches[0].auth === 'none') {
            setUrl(matches[0].url);
            setToken('');
            await connect(matches[0].url, '');
        } else
            setStatus(
                matches.length
                    ? 'Choose your backend below.'
                    : 'No backend found. Enter its address manually, or continue without one.'
            );
    }
    function cancel() {
        lane.current.cancel();
        setSearching(false);
        setStatus('Connection cancelled. Enter an address or search again.');
    }
    /** Back cancels setup or discovery, never the periodic health check. */
    function cancelPending() {
        if (!setup.current.cancellable) return false;
        cancel();
        return true;
    }
    /** Sources then connect from this TV; the server stays available to reconnect. */
    async function forget() {
        lane.current.cancel();
        setSearching(false);
        setFound([]);
        const saved = latest.current.data;
        try {
            if (saved.backend || saved.backendToken)
                await latest.current.update((d) => ({
                    ...d,
                    backend: '',
                    backendToken: '',
                }));
        } catch {
            setStatus('The setting was not saved. Free TV storage and retry.');
            return false;
        }
        setUrl('');
        setToken('');
        setConnected(false);
        setStatus(NO_BACKEND);
        return true;
    }
    useEffect(() => {
        if (!ready || initialized.current) return;
        initialized.current = true;
        setUrl(data.backend);
        setToken(data.backendToken);
        if (data.backend) void connect(data.backend, data.backendToken, false);
        // Search only during first setup: a TV with sources may run without a server.
        else if (!data.sources.length) void find();
    }, [ready]);
    useEffect(() => () => lane.current.cancel(), []);
    const settled = url === data.backend && token === data.backendToken;
    useHealthCheck(ready && !!data.backend && settled && !searching, () => {
        if (!setup.current.active)
            void connect(data.backend, data.backendToken, false);
    });
    return {
        url,
        token,
        status,
        searching,
        found,
        editUrl,
        editToken,
        connect,
        find,
        cancel,
        cancelPending,
        forget,
        connected: connected && settled,
        /** How provider requests leave this TV with the saved settings. */
        mode: providerGatewayMode(data),
        /** How they would leave it without a home server. */
        withoutServer: providerGatewayMode({ backend: '', backendToken: '' }),
        choose: (info: BackendInfo) => {
            lane.current.cancel();
            setSearching(false);
            setUrl(info.url);
            setToken('');
            setFound([]);
            if (info.auth === 'token') {
                setConnected(false);
                setStatus('Enter this backend’s access token, then connect.');
            } else void connect(info.url, '');
        },
        normalized: () => backendUrl(url),
    };
}
