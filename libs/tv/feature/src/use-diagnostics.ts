import { tvStorageKey } from '@iptvnator/tv/util';
import { useEffect, useState } from 'preact/hooks';
import {
    providerGatewayMode,
    readDeviceServiceLog,
    tvLog,
    type TvLogEntry,
} from '@iptvnator/tv/data-access';
import {
    createDiagnosticsTimeFormatter,
    type UserData,
} from '@iptvnator/tv/util';

const DIAGNOSTICS_FORMATTER_KILL_SWITCH =
    'iptvnator.tv.disableDiagnosticsFormatterCache';

function cacheLogFormatters() {
    try {
        return (
            localStorage.getItem(
                tvStorageKey(DIAGNOSTICS_FORMATTER_KILL_SWITCH)
            ) !== '1'
        );
    } catch {
        return true;
    }
}
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

async function storageUse() {
    try {
        const estimate = await navigator.storage?.estimate?.();
        return estimate?.quota
            ? `${megabytes(estimate.usage ?? 0)} of ${megabytes(estimate.quota)}`
            : 'Not reported';
    } catch {
        return 'Not reported';
    }
}

/** Chromium's heap figures; other engines report none. */
function memoryUse() {
    const memory = (
        performance as unknown as {
            memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        }
    ).memory;
    return memory
        ? `${megabytes(memory.usedJSHeapSize)} of ${megabytes(memory.jsHeapSizeLimit)}`
        : 'Not reported';
}

/** Both logs are oldest first; merging keeps equal times in their order. */
function newestFirst(a: TvLogEntry[], b: TvLogEntry[]) {
    const merged: TvLogEntry[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length)
        merged.push(
            j >= b.length || (i < a.length && a[i].at <= b[j].at)
                ? a[i++]
                : b[j++]
        );
    return merged.reverse();
}

/** The TV log, with the TV service's own log when that service carries requests. */
export function useDiagnostics(
    data: Pick<UserData, 'backend' | 'backendToken'>
) {
    const log = tvLog();
    const mode = providerGatewayMode(data);
    const [, changed] = useState(0);
    const [revision, setRevision] = useState(0);
    const [storage, setStorage] = useState('…');
    const [service, setService] = useState<{
        entries: TvLogEntry[];
        note: string;
    }>({ entries: [], note: '' });
    useEffect(() => log.watch(() => changed((value) => value + 1)), [log]);
    useEffect(() => {
        const abort = new AbortController();
        void storageUse().then((text) => {
            if (!abort.signal.aborted) setStorage(text);
        });
        if (mode !== 'device') {
            setService({ entries: [], note: '' });
            return () => abort.abort();
        }
        setService((current) => ({
            ...current,
            note: 'Reading the TV service’s log…',
        }));
        readDeviceServiceLog(abort.signal).then(
            (entries) => {
                if (!abort.signal.aborted) setService({ entries, note: '' });
            },
            () => {
                if (!abort.signal.aborted)
                    setService({
                        entries: [],
                        note: 'The TV service’s log could not be read. Refresh to try again.',
                    });
            }
        );
        return () => abort.abort();
    }, [mode, revision]);
    return {
        mode,
        storage,
        memory: memoryUse(),
        serviceNote: service.note,
        logTime: createDiagnosticsTimeFormatter(
            Date.now(),
            cacheLogFormatters()
        ),
        entries: newestFirst(
            log.list(),
            service.entries.filter((entry) => entry.at > log.cleared)
        ),
        refresh: () => setRevision((value) => value + 1),
        clear: () => {
            log.clear();
            setService({ entries: [], note: '' });
        },
    };
}
