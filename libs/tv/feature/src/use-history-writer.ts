import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
    historyWriteEnabled,
    sameHistoryView,
    TvHistoryWriter,
} from '@iptvnator/tv/data-access';
import type { useUserData } from './user-data';
import type { Media } from '@iptvnator/tv/util';
import type { PlayerSaveScope } from '@iptvnator/tv/data-access';

export function useHistoryWriter(user: ReturnType<typeof useUserData>) {
    const [status, setStatus] = useState<
        'ready' | 'pending' | 'offline' | 'local-only'
    >();
    const [pending, setPending] = useState(0);
    const current = () => user.repo.current!.data;
    const started = user.data;
    const consent = started.historyReadConsent;
    const enabled = historyWriteEnabled(started);
    const writer = useMemo(() => {
        if (!enabled) return;
        const owns = () =>
            user.ownsView() &&
            historyWriteEnabled(current()) &&
            sameHistoryView(current(), started);
        let sequence = 0;
        const engine = new TvHistoryWriter({
            started,
            current,
            owns,
            signal: user.viewSignal,
            status: (value) => {
                if (owns()) setStatus(value);
            },
            changed: () => {
                const check = ++sequence;
                void engine.pending().then(
                    (value) => {
                        if (owns() && check === sequence) setPending(value);
                    },
                    () => undefined
                );
            },
            remember: async (contexts) => {
                if (!owns()) return;
                await user.update((data) => {
                    const consent = data.historyReadConsent;
                    if (
                        !owns() ||
                        !consent ||
                        JSON.stringify(consent.contexts ?? []) ===
                            JSON.stringify(contexts)
                    )
                        return data;
                    return {
                        ...data,
                        historyReadConsent: { ...consent, contexts },
                    };
                });
            },
        });
        return engine;
    }, [
        enabled,
        consent?.generation,
        started.library?.url,
        started.library?.instanceId,
        libraryCredentialKey(started.library),
        started.historyDeviceId,
        user.viewSignal,
    ]);
    useEffect(() => {
        setPending(0);
        setStatus(undefined);
        if (!writer) return;
        let active = true;
        void writer.pending().then(
            (value) => {
                if (active && user.ownsView()) setPending(value);
            },
            () => undefined
        );
        return () => {
            active = false;
            writer.dispose();
        };
    }, [writer]);
    return {
        writer,
        pending,
        status,
        playback: (item: Media, local: PlayerSaveScope) =>
            writer?.playback(item, local) ?? local,
    };
}
