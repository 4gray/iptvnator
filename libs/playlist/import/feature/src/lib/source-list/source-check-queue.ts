import type { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import { createSourceChecks, type SourceCheck } from './source-check';
import type { SourceListRow } from './source-list-rows';

const MAX_PARALLEL = 3;

/** Works through the rows server by server, a few servers at a time. */
export function createCheckQueue(hooks: {
    started: (row: SourceListRow) => void;
    answered: (row: SourceListRow, check: SourceCheck) => void;
}) {
    const checks = createSourceChecks();
    /** Per server, what an earlier check may still have on the wire. */
    const onTheWire = new Map<string, Promise<unknown>>();

    async function checkRows(
        pending: SourceListRow[],
        signal: AbortSignal
    ): Promise<void> {
        const servers = new Map<string, SourceListRow[]>();
        for (const row of pending) {
            const host = hostOf(row.candidate);
            servers.set(host, [...(servers.get(host) ?? []), row]);
        }
        const queue = [...servers];

        const work = async () => {
            for (;;) {
                const next = queue.shift();
                if (!next || signal.aborted) return;
                const [host, accounts] = next;
                let silent: SourceCheck | null = null;
                for (const row of accounts) {
                    if (signal.aborted) return;
                    if (silent && row.candidate.kind !== 'm3u-url') {
                        hooks.answered(row, silent);
                        continue;
                    }
                    hooks.started(row);
                    await untilAborted(onTheWire.get(host), signal);
                    if (signal.aborted) return;
                    const { result, settled } = checks.check(
                        row.candidate,
                        signal
                    );
                    onTheWire.set(host, settled);
                    const check = await untilAborted(result, signal);
                    // Stopped: a row without an answer goes back to unchecked.
                    if (signal.aborted || !check) return;
                    hooks.answered(row, check);
                    if (check.silent) silent = check;
                }
            }
        };
        await Promise.all(Array.from({ length: MAX_PARALLEL }, work));
    }

    return checkRows;
}

function hostOf(candidate: ProviderImportCandidate): string {
    const url = candidate.url ?? candidate.serverUrl ?? candidate.portalUrl;
    try {
        return new URL(url ?? '').host;
    } catch {
        return url ?? '';
    }
}

function untilAborted<T>(
    promise: Promise<T> | undefined,
    signal: AbortSignal
): Promise<T | undefined> {
    if (!promise || signal.aborted) return Promise.resolve(undefined);
    return new Promise((resolve) => {
        const stop = () => resolve(undefined);
        signal.addEventListener('abort', stop, { once: true });
        promise
            .then(resolve, stop)
            .finally(() => signal.removeEventListener('abort', stop));
    });
}
