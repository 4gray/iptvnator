import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    createHistoryConsent,
    favoritePersonalScope,
    historyReadEnabled,
    serverHistoryMode,
    projectServerHistory,
    readServerHistory,
    sameActivitySource,
    sameHistoryOwner,
    sameHistoryView,
    ServerLibrary,
    type HistorySnapshot,
} from '@iptvnator/tv/data-access';
import { createRandomId } from '@iptvnator/shared/interfaces';
import { visibleHistory } from '@iptvnator/shared/interfaces/history-sync';
import { useHistoryWriter } from './use-history-writer';
import { LatestRequest, type UserData, type Media } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

function client(data: UserData) {
    const lib = data.library!;
    return new ServerLibrary(lib.url, lib.token, lib.instanceId, lib.access);
}
async function receive(
    started: UserData,
    current: () => UserData,
    owns: () => boolean,
    signal: AbortSignal,
    publish: (sources: HistorySnapshot['sources']) => void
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
                else {
                    sources.push({ source, state });
                    publish([...sources]);
                }
            }
        } catch {
            failed = true;
        }
    }
    return { sources, failed };
}

export function useServerHistory(
    user: ReturnType<typeof useUserData>,
    playing: boolean,
    automaticReady = true
) {
    const outgoing = useHistoryWriter(user);
    const [snapshot, setSnapshot] = useState<HistorySnapshot>();
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const lane = useRef(new LatestRequest());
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
        const cold =
            !snapshot ||
            !sameHistoryView(started, snapshot.started) ||
            snapshot.sources.length === 0;
        setBusy(true);
        setError('');
        setStatus('Reading server history');
        try {
            const result = outgoing.writer
                ? await outgoing.writer.refresh().then((sources) => ({
                      sources,
                      failed:
                          sources.length !==
                          started.sources.filter(
                              (s) => s.libraryId && s.provider === 'xtream'
                          ).length,
                  }))
                : await receive(
                      started,
                      current,
                      owns,
                      job.signal,
                      (sources) => {
                          if (cold && owns()) setSnapshot({ started, sources });
                      }
                  );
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
    const { setting, setMode } = useHistoryConsent(
        user,
        lane.current,
        setSnapshot,
        setBusy,
        setStatus,
        setError
    );
    const command = async (
        action: 'remove' | 'clear',
        value: Media | string
    ) => {
        if (!outgoing.writer || !user.ownsView()) return;
        try {
            if (action === 'remove')
                await outgoing.writer.remove(value as Media);
            else await outgoing.writer.clear(value as string);
            await refresh();
        } catch {
            if (user.ownsView())
                setError(
                    'Server history change could not be saved. Retry; local history remains.'
                );
        }
    };
    const enabled = historyReadEnabled(user.data);
    useHistoryRefresh(
        user,
        enabled && automaticReady,
        playing,
        lane.current,
        setBusy,
        refresh
    );
    return {
        enabled,
        busy,
        setting,
        status,
        error,
        refresh,
        setMode,
        mode: serverHistoryMode(user.data),
        outgoing,
        playback: outgoing.playback,
        command,
        serverSources:
            snapshot && sameHistoryView(user.data, snapshot.started)
                ? snapshot.sources.map((row) => row.source)
                : [],
        serverHas: (item: Media) =>
            !!snapshot &&
            sameHistoryView(user.data, snapshot.started) &&
            snapshot.sources.some(
                ({ source, state }) =>
                    source.id === item.sourceId &&
                    sameActivitySource(user.data, source) &&
                    visibleHistory(state).some(
                        (row) =>
                            row.reference.provider === 'xtream' &&
                            row.reference.id === item.providerId &&
                            row.reference.kind === item.kind
                    )
            ),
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
    // Object identity changes on routine server source/category sync.
    // Only changes to the verified account set restart the read lane.
    const sourceIdentity = JSON.stringify(
        user.data.sources
            .filter((s) => s.libraryId)
            .map((s) => [
                s.id,
                s.libraryId,
                s.provider,
                s.url,
                s.username,
                s.password,
                s.userAgent,
                s.referrer,
                s.origin,
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    );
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
        libraryCredentialKey(user.data.library),
        sourceIdentity,
        user.viewSignal,
        playing,
    ]);
}

function useHistoryConsent(
    user: ReturnType<typeof useUserData>,
    lane: LatestRequest,
    setSnapshot: (value?: HistorySnapshot) => void,
    setBusy: (value: boolean) => void,
    setStatus: (value: string) => void,
    setError: (value: string) => void
) {
    const [setting, setSetting] = useState(false);
    const consentLane = useRef(new LatestRequest());
    const current = () => user.repo.current!.data;
    async function setMode(mode: 'local' | 'server' | 'write') {
        const enabled = mode !== 'local';
        if (!user.ownsView()) return;
        const started = current();
        if (mode === serverHistoryMode(started)) return;
        const job = consentLane.current.start();
        const cancel = () => job.abort();
        user.viewSignal.addEventListener('abort', cancel);
        const owns = () =>
            user.ownsView() &&
            consentLane.current.owns(job) &&
            current().library?.profileSync?.generation ===
                started.library?.profileSync?.generation &&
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
            lane.cancel();
            setBusy(false);
            setSnapshot(undefined);
            if (mode === 'write' && !started.historyDeviceId)
                await user.update((data) =>
                    owns()
                        ? {
                              ...data,
                              historyDeviceId:
                                  data.historyDeviceId || createRandomId(),
                          }
                        : data
                );
            if (!owns()) return;
            await user.update((data) =>
                owns()
                    ? {
                          ...data,
                          historyReadConsent: enabled
                              ? createHistoryConsent(data, mode === 'write')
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
    return { setting, setMode };
}
