import type { Source, UserData } from '@iptvnator/tv/util';
import { sameActivitySource } from './activity-projection';

type SourceRow = { source: Source };

/** A failed durable sync must not hide the independently verified server view.
 * Read only the linked sources the writer could not supply. The caller retains
 * the writer's failure status; this path never changes consent or queues. */
export async function receivePersonalState<T extends SourceRow>(
    started: UserData,
    current: () => UserData,
    owns: () => boolean,
    read: (source: Source) => Promise<T>,
    size: (row: T) => number,
    writer?: () => Promise<T[]>,
    publish?: (rows: T[]) => void
) {
    const linked = started.sources.filter(
        (source) => source.libraryId && source.provider === 'xtream'
    );
    let written: T[] = [];
    if (writer) {
        try {
            written = await writer();
        } catch {
            // The durable store did not supply a snapshot. Still verify the
            // remote state independently, without claiming a committed write.
        }
    }
    if (!owns()) return;
    const rows: T[] = [];
    let readFailed = false;
    let writeFailed = false;
    let count = 0;
    for (const source of linked) {
        if (!owns()) return;
        if (!sameActivitySource(current(), source)) {
            readFailed = true;
            continue;
        }
        try {
            let row = written.find((candidate) =>
                sameActivitySource(
                    { ...started, sources: [source] },
                    candidate.source
                )
            );
            if (!row) {
                if (writer) writeFailed = true;
                row = await read(source);
            }
            if (!owns()) return;
            if (
                !sameActivitySource(
                    { ...started, sources: [source] },
                    row.source
                ) ||
                !sameActivitySource(current(), row.source)
            ) {
                readFailed = true;
                continue;
            }
            count += size(row);
            if (count > 10000) {
                readFailed = true;
                continue;
            }
            rows.push(row);
            publish?.([...rows]);
        } catch {
            readFailed = true;
        }
    }
    return { rows, readFailed, writeFailed };
}
