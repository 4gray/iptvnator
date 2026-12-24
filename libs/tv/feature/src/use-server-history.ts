import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    createHistoryConsent,
    favoritePersonalScope,
    historyReadEnabled,
    projectServerHistory,
    readServerHistory,
    sameActivitySource,
    sameHistoryOwner,
    sameHistoryView,
    ServerLibrary,
    type HistorySnapshot,
} from '@iptvnator/tv/data-access';
import { LatestRequest, type UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

function client(data: UserData) {
    const lib = data.library!;
    return new ServerLibrary(lib.url, lib.token, lib.instanceId);
}
async function receive(
    started: UserData,
    current: () => UserData,
    owns: () => boolean,
    signal: AbortSignal
) {
    const server = client(started);
    const sources: HistorySnapshot['sources'] = [];
    let failed = false,
        count = 0;
    for (const source of started.sources.filter(
        (s) => s.libraryId && s.provider === 'xtream'
    )) {
        if (!owns()) return;
        try {
            const state = await readServerHistory(
                server,
                source,
                started.library!.instanceId,
                favoritePersonalScope(started),
                signal
            );
            if (owns() && sameActivitySource(current(), source)) {
                count += state.items.length;
                if (count > 10000) failed = true;
                else sources.push({ source, state });
            }
        } catch {
            failed = true;
        }
    }
    return { sources, failed };
}

export function useServerHistory(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const [snapshot, setSnapshot] = useState<HistorySnapshot>();
    const [busy, setBusy] = useState(false);
    const [setting, setSetting] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const lane = useRef(new LatestRequest());
    const consentLane = useRef(new LatestRequest());
    const current = () => user.repo.current!.data;
    const latest = useRef({ playing, user });
    latest.current = { playing, user };
    async function refresh() {
        const started = current();
        if (
            !user.ownsView() ||
            latest.current.playing ||
            !historyReadEnabled(started)
        )
            return;
        const job = lane.current.start();
        const cancel = () => job.abort();
        user.viewSignal.addEventListener('abort', cancel);
        const owns = () =>
            user.ownsView() &&
            lane.current.owns(job) &&
            sameHistoryView(current(), started);
        setBusy(true);
        setError('');
        setStatus('Reading server history');
        try {
            const result = await receive(started, current, owns, job.signal);
            if (!result || !owns()) return;
            setSnapshot({ started, sources: result.sources });
            setStatus(
                result.failed
                    ? 'Server history unavailable'
                    : result.sources.length
                      ? 'Server history received'
                      : 'No linked Xtream sources'
            );
            if (result.failed)
                setError(
                    'Some server history could not be read. History on this TV is preserved.'
                );
        } catch {
            if (owns()) {
                setSnapshot(undefined);
                setStatus('Server history unavailable');
                setError('History on this TV is preserved.');
            }
        } finally {
            user.viewSignal.removeEventListener('abort', cancel);
            if (lane.current.owns(job)) setBusy(false);
        }
    }
    async function setEnabled(enabled: boolean) {
        if (!user.ownsView()) return;
        const started = current();
        if (enabled === historyReadEnabled(started)) return;
        const job = consentLane.current.start();
        const cancel = () => job.abort();
        user.viewSignal.addEventListener('abort', cancel);
        const owns = () =>
            user.ownsView() &&
            consentLane.current.owns(job) &&
            sameHistoryOwner(current(), started);
        setSetting(true);
        setError('');
        try {
            if (
                enabled &&
                (!started.library ||
                    !(await client(started).supportsHistory(job.signal)))
            ) {
                if (owns())
                    setError('This library does not support server history.');
                return;
            }
            if (!owns()) return;
            lane.current.cancel();
            setBusy(false);
            setSnapshot(undefined);
            await user.update((data) =>
                owns()
                    ? {
                          ...data,
                          historyReadConsent: enabled
                              ? createHistoryConsent(data)
                              : undefined,
                      }
                    : data
            );
            if (owns())
                setStatus(
                    enabled
                        ? 'Reading server history'
                        : 'History stays on this TV.'
                );
        } catch {
            if (owns())
                setError(
                    'History settings could not be saved or the library is unavailable.'
                );
        } finally {
            user.viewSignal.removeEventListener('abort', cancel);
            if (consentLane.current.owns(job)) setSetting(false);
        }
    }
    const enabled = historyReadEnabled(user.data);
    useHistoryRefresh(user, enabled, playing, lane.current, setBusy, refresh);
    return {
        enabled,
        busy,
        setting,
        status,
        error,
        refresh,
        setEnabled,
        entries: useMemo(
            () => projectServerHistory(user.data, snapshot),
            [user.data, snapshot]
        ),
    };
}

function useHistoryRefresh(
    user: ReturnType<typeof useUserData>,
    enabled: boolean,
    playing: boolean,
    lane: LatestRequest,
    setBusy: (value: boolean) => void,
    refresh: () => Promise<void>
) {
    const latestRefresh = useRef(refresh);
    latestRefresh.current = refresh;
    useEffect(() => {
        if (!user.storageReady || !enabled || playing) return;
        void latestRefresh.current();
        const visible = () => {
            if (document.visibilityState !== 'hidden')
                void latestRefresh.current();
        };
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        const retire = () => lane.cancel();
        user.viewSignal.addEventListener('abort', retire);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
            user.viewSignal.removeEventListener('abort', retire);
            lane.cancel();
            setBusy(false);
        };
    }, [
        user.storageReady,
        enabled,
        user.data.historyReadConsent?.generation,
        user.data.library?.url,
        user.data.library?.instanceId,
        user.data.library?.token,
        user.data.sources,
        playing,
    ]);
}
