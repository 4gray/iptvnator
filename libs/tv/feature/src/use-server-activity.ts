import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    activityReadEnabled,
    serverActivityMode,
    createActivityReadConsent,
    favoritePersonalScope,
    projectServerActivity,
    readServerActivity,
    sameActivitySource,
    sameActivityView,
    ServerLibrary,
    type ActivitySnapshot,
} from '@iptvnator/tv/data-access';
import { LatestRequest, type UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { useActivityWriter } from './use-activity-writer';
import { createRandomId } from '@iptvnator/shared/interfaces';

function client(data: UserData) {
    const library = data.library!;
    return new ServerLibrary(library.url, library.token, library.instanceId);
}
function sameLibrary(a: UserData, b: UserData) {
    return (
        !!a.library &&
        a.library.url === b.library?.url &&
        a.library.instanceId === b.library.instanceId &&
        a.library.token === b.library.token &&
        favoritePersonalScope(a) === favoritePersonalScope(b)
    );
}

/** Remote activity is view-owned and opt-in. It is never fed to repository updates. */
export function useServerActivity(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const outgoing = useActivityWriter(user);
    const [snapshot, setSnapshot] = useState<ActivitySnapshot>();
    const latestSnapshot = useRef<ActivitySnapshot>();
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const lane = useRef(new LatestRequest());
    const latest = useRef({ playing, user });
    latest.current = { playing, user };
    const current = () => user.repo.current!.data;
    const replace = (value?: ActivitySnapshot) => {
        latestSnapshot.current = value;
        setSnapshot(value);
    };
    const projection = (data: UserData) =>
        projectServerActivity(data, latestSnapshot.current);
    async function refresh() {
        const started = current();
        if (
            !user.ownsView() ||
            latest.current.playing ||
            !activityReadEnabled(started)
        )
            return;
        const job = lane.current.start();
        const cancel = () => job.abort();
        user.viewSignal.addEventListener('abort', cancel);
        const owns = () =>
            user.ownsView() &&
            lane.current.owns(job) &&
            sameActivityView(current(), started);
        setBusy(true);
        setStatus('Reading server progress');
        setError('');
        try {
            const result = outgoing.writer
                ? await outgoing.writer.refresh().then((results) => ({
                      results,
                      failed:
                          results.length !==
                          started.sources.filter(
                              (s) => s.libraryId && s.provider === 'xtream'
                          ).length,
                  }))
                : await receiveActivity(started, current, owns, job.signal);
            if (!result || !owns()) return;
            const { failed, results } = result;
            replace({ started, sources: results });
            setStatus(
                failed
                    ? 'Server progress unavailable'
                    : results.length
                      ? 'Server progress received'
                      : 'No linked Xtream sources'
            );
            if (failed)
                setError(
                    'Some linked sources could not be read. Local viewing progress is preserved.'
                );
        } catch {
            if (owns()) {
                replace(undefined);
                setStatus('Server progress unavailable');
                setError('Local viewing progress is preserved.');
            }
        } finally {
            user.viewSignal.removeEventListener('abort', cancel);
            if (lane.current.owns(job)) setBusy(false);
        }
    }

    const { setting, setMode } = useActivityConsent(
        user,
        lane.current,
        replace,
        setBusy,
        setStatus,
        setError
    );

    const enabled = activityReadEnabled(user.data);
    useActivityRefresh(user, enabled, playing, lane.current, setBusy, refresh);

    return {
        data: useMemo(
            () => projectServerActivity(user.data, snapshot),
            [user.data, snapshot]
        ),
        projection,
        enabled,
        busy,
        setting,
        status,
        error,
        setMode,
        mode: serverActivityMode(user.data),
        outgoing,
        playback: outgoing.playback,
        refresh,
    };
}

async function receiveActivity(
    started: UserData,
    current: () => UserData,
    owns: () => boolean,
    signal: AbortSignal
) {
    const results: ActivitySnapshot['sources'] = [];
    let failed = false;
    let count = 0;
    const server = client(started);
    for (const source of started.sources.filter(
        (s) => s.libraryId && s.provider === 'xtream'
    )) {
        if (!owns()) return;
        try {
            const entries = await readServerActivity(
                server,
                source,
                started.library!.instanceId,
                favoritePersonalScope(started),
                signal
            );
            if (owns() && sameActivitySource(current(), source)) {
                count += entries.length;
                if (count > 10000) failed = true;
                else results.push({ source, entries });
            }
        } catch {
            failed = true;
        }
    }
    return { results, failed };
}

function useActivityRefresh(
    user: ReturnType<typeof useUserData>,
    enabled: boolean,
    playing: boolean,
    lane: LatestRequest,
    setBusy: (busy: boolean) => void,
    refresh: () => Promise<void>
) {
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
        if (!user.storageReady || !enabled || playing) return;
        void latest.current();
        const visible = () => {
            if (document.visibilityState !== 'hidden') void latest.current();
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
        user.data.activityReadConsent?.generation,
        user.data.library?.url,
        user.data.library?.instanceId,
        user.data.library?.token,
        user.data.sources,
        playing,
    ]);
}

function useActivityConsent(
    user: ReturnType<typeof useUserData>,
    lane: LatestRequest,
    replace: (value?: ActivitySnapshot) => void,
    setBusy: (busy: boolean) => void,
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
        if (serverActivityMode(started) === mode) return;
        const job = consentLane.current.start();
        const cancel = () => job.abort();
        user.viewSignal.addEventListener('abort', cancel);
        const owns = () =>
            user.ownsView() &&
            consentLane.current.owns(job) &&
            sameLibrary(current(), started);
        setSetting(true);
        setError('');
        try {
            if (
                enabled &&
                (!started.library ||
                    !(await client(started).supportsActivity(job.signal)))
            ) {
                if (owns())
                    setError(
                        'This library does not support server viewing progress.'
                    );
                return;
            }
            if (!owns()) return;
            lane.cancel();
            setBusy(false);
            replace(undefined);
            setStatus(
                enabled
                    ? 'Reading server progress'
                    : 'Viewing progress stays on this TV.'
            );
            if (mode === 'write' && !started.activityDeviceId) {
                await user.update((data) =>
                    owns()
                        ? {
                              ...data,
                              activityDeviceId:
                                  data.activityDeviceId || createRandomId(),
                          }
                        : data
                );
            }
            if (!owns()) return;
            await user.update((data) =>
                owns()
                    ? {
                          ...data,
                          activityReadConsent: enabled
                              ? createActivityReadConsent(
                                    data,
                                    mode === 'write'
                                )
                              : undefined,
                      }
                    : data
            );
        } catch {
            if (owns())
                setError(
                    'Viewing progress settings could not be saved or the library is unavailable.'
                );
        } finally {
            user.viewSignal.removeEventListener('abort', cancel);
            if (consentLane.current.owns(job)) setSetting(false);
        }
    }

    return { setting, setMode };
}
