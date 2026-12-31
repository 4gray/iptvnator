import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    ACTIVITY_EPISODE_LOOKUP_LIMIT,
    activityReadEnabled,
    serverActivityMode,
    createActivityReadConsent,
    currentEpisodeMappings,
    favoritePersonalScope,
    projectServerActivity,
    resolveActivityEpisodes,
    loggedProviderGateway,
    readServerActivity,
    sameActivitySource,
    sameActivityView,
    ServerLibrary,
    type ActivitySnapshot,
    type TvActivityWriter,
} from '@iptvnator/tv/data-access';
import { LatestRequest, type UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { useActivityWriter } from './use-activity-writer';
import { createRandomId } from '@iptvnator/shared/interfaces';

function client(data: UserData) {
    const library = data.library!;
    return new ServerLibrary(
        library.url,
        library.token,
        library.instanceId,
        library.access
    );
}
function sameLibrary(a: UserData, b: UserData) {
    return (
        !!a.library &&
        a.library.url === b.library?.url &&
        a.library.instanceId === b.library.instanceId &&
        libraryCredentialKey(a.library) === libraryCredentialKey(b.library) &&
        favoritePersonalScope(a) === favoritePersonalScope(b)
    );
}

function activityStatus(failed: boolean, count: number) {
    return failed
        ? count
            ? 'Server progress partially received'
            : 'Server progress unavailable'
        : count
          ? 'Server progress received'
          : 'No linked Xtream sources';
}

/** Remote activity is view-owned and opt-in. It is never fed to repository updates. */
export function useServerActivity(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const outgoing = useActivityWriter(user);
    const [snapshot, setSnapshot] = useState<ActivitySnapshot>();
    const latestSnapshot = useRef<ActivitySnapshot>();
    const [busy, setBusyState] = useState(false);
    const reading = useRef(false);
    const setBusy = (value: boolean) => {
        reading.current = value;
        setBusyState(value);
    };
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
    async function refresh(automatic = false) {
        if (automatic && reading.current) return;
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
            const result = await receiveActivity(
                started,
                current,
                owns,
                job.signal,
                outgoing.writer,
                latestSnapshot.current,
                (sources) => {
                    if (owns()) replace({ started, sources });
                }
            );
            if (!result || !owns()) return;
            const { failed, results } = result;
            replace({ started, sources: results });
            setStatus(activityStatus(failed, results.length));
            if (failed)
                setError(
                    'Some server progress could not be matched or read. Local viewing progress is preserved.'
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
    signal: AbortSignal,
    writer: TvActivityWriter | undefined,
    previous: ActivitySnapshot | undefined,
    publish: (sources: ActivitySnapshot['sources']) => void
) {
    const received: ActivitySnapshot['sources'] = [];
    const linked = started.sources.filter(
        (s) => s.libraryId && s.provider === 'xtream'
    );
    let failed = false;
    if (writer) {
        received.push(...(await writer.refresh()));
        failed = received.length !== linked.length;
    } else {
        const server = client(started);
        for (const source of linked) {
            if (!owns()) return;
            try {
                const entries = await readServerActivity(
                    server,
                    source,
                    started.library!.instanceId,
                    favoritePersonalScope(started),
                    signal
                );
                received.push({ source, entries });
            } catch {
                failed = true;
            }
        }
    }
    if (!owns()) return;
    const results: ActivitySnapshot['sources'] = [];
    let count = 0;
    for (const { source, entries } of received) {
        // A durable writer may have finished after the source or account changed.
        if (
            !sameActivitySource(started, source) ||
            !sameActivitySource(current(), source)
        ) {
            failed = true;
            continue;
        }
        count += entries.length;
        if (count > 10000) {
            failed = true;
            continue;
        }
        const prior =
            previous && sameActivityView(started, previous.started)
                ? previous.sources.find((candidate) =>
                      sameActivitySource(
                          { ...started, sources: [source] },
                          candidate.source
                      )
                  )
                : undefined;
        results.push({
            source,
            entries,
            resolvedEpisodes: currentEpisodeMappings(
                entries,
                prior?.resolvedEpisodes
            ),
        });
    }
    // Show safe movies and locally known episodes without waiting on provider details.
    publish(results.map((result) => ({ ...result })));
    const budget = { remaining: ACTIVITY_EPISODE_LOOKUP_LIMIT };
    for (const result of results) {
        const source = result.source;
        const ownsSource = () =>
            owns() && sameActivitySource(current(), source);
        if (!owns()) return;
        if (!ownsSource()) continue;
        try {
            const episodes = await resolveActivityEpisodes(
                source,
                result.entries,
                started,
                loggedProviderGateway(started, source),
                signal,
                ownsSource,
                budget,
                result.resolvedEpisodes,
                (resolvedEpisodes) => {
                    if (!ownsSource()) return;
                    result.resolvedEpisodes = resolvedEpisodes;
                    publish(results.map((item) => ({ ...item })));
                }
            );
            if (!ownsSource()) continue;
            result.resolvedEpisodes = episodes.resolved;
            failed ||= episodes.failed;
        } catch {
            failed = true;
        }
    }
    return { results: [...results], failed };
}

function useActivityRefresh(
    user: ReturnType<typeof useUserData>,
    enabled: boolean,
    playing: boolean,
    lane: LatestRequest,
    setBusy: (busy: boolean) => void,
    refresh: (automatic?: boolean) => Promise<void>
) {
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
        if (!user.storageReady || !enabled || playing) return;
        void latest.current(true);
        const visible = () => {
            if (document.visibilityState !== 'hidden')
                void latest.current(true);
        };
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        const retire = () => {
            lane.cancel();
            setBusy(false);
        };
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
        libraryCredentialKey(user.data.library),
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
