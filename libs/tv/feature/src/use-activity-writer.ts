import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
    activityWriteEnabled,
    sameActivityView,
    TvActivityWriter,
    type ActivityConflict,
    type ActivityWriteStatus,
} from '@iptvnator/tv/data-access';
import type { PlayerSaveScope } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

export function useActivityWriter(user: ReturnType<typeof useUserData>) {
    const [status, setStatus] = useState<ActivityWriteStatus>();
    const [summary, setSummary] = useState<{
        pending: number;
        conflicts: ActivityConflict[];
    }>({ pending: 0, conflicts: [] });
    const current = () => user.repo.current!.data;
    const started = user.data;
    const enabled = activityWriteEnabled(started);
    const consent = started.activityReadConsent;
    const writer = useMemo(() => {
        if (!enabled) return;
        const owns = () =>
            user.ownsView() &&
            activityWriteEnabled(current()) &&
            sameActivityView(current(), started);
        let sequence = 0;
        const engine = new TvActivityWriter({
            started,
            current,
            owns,
            signal: user.viewSignal,
            status: (value) => {
                if (owns()) setStatus(value);
            },
            changed: () => {
                const check = ++sequence;
                void engine.summary().then(
                    (value) => {
                        if (owns() && sequence === check) setSummary(value);
                    },
                    () => undefined
                );
            },
            remember: (contexts) => {
                if (!owns()) return;
                void user
                    .update((data) => {
                        const consent = data.activityReadConsent;
                        if (
                            !owns() ||
                            !consent ||
                            JSON.stringify(consent.contexts ?? []) ===
                                JSON.stringify(contexts)
                        )
                            return data;
                        return {
                            ...data,
                            activityReadConsent: { ...consent, contexts },
                        };
                    })
                    .catch(() => undefined);
            },
        });
        return engine;
    }, [
        enabled,
        consent?.generation,
        started.library?.url,
        started.library?.instanceId,
        libraryCredentialKey(started.library),
        started.activityDeviceId,
        user.viewSignal,
    ]);
    user.activityWriter.current = writer;
    useEffect(() => {
        setStatus(undefined);
        setSummary({ pending: 0, conflicts: [] });
        if (!writer) return;
        void writer.summary().then(
            (value) => {
                if (user.ownsView() && user.activityWriter.current === writer)
                    setSummary(value);
            },
            () => undefined
        );
        return () => writer.dispose();
    }, [writer]);
    return {
        writer,
        status,
        ...summary,
        playback: (item: Media, local: PlayerSaveScope) =>
            writer?.playback(item, local) ?? local,
        resolve: async (conflict: ActivityConflict, local: boolean) => {
            try {
                await writer?.resolve(conflict.address, local);
            } catch {
                if (user.ownsView() && user.activityWriter.current === writer)
                    setStatus('offline');
            }
        },
    };
}
