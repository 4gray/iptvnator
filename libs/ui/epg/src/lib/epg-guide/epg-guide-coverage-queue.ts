import type { EpgGuideChannel } from './epg-guide-source';

/**
 * Channels per `loadCoverage` call when all chunks go out at once: half the
 * coverage IPC's 2000-key cap, as headroom for a host that appends keys.
 */
const COVERAGE_CHUNK = 1000;
/** One at a time a chunk uses the whole cap, which shortens the full scan. */
const QUEUED_COVERAGE_CHUNK = 2000;

/**
 * Rollback: `localStorage['epg-guide:rows-first'] = 'off'` sends every
 * coverage chunk at once again, ahead of the visible rows' programmes. It is
 * read when the guide opens.
 */
export const EPG_GUIDE_ROWS_FIRST_KILL_SWITCH_KEY = 'epg-guide:rows-first';

function isRowsFirstEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                EPG_GUIDE_ROWS_FIRST_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/** Answers one chunk: the covered ids, or `null` when the read failed. */
type LoadCoverageChunk = (
    channels: EpgGuideChannel[]
) => Promise<Set<string> | null>;

/** One entry per answered chunk. */
type CoverageAnswers = Array<Set<string> | null>;

/**
 * Sends the coverage chunks of a scan. The host answers calls strictly in
 * order, so a queued scan keeps at most one of them in flight, across scans
 * too: programme requests wait for one chunk instead of the whole scope.
 */
export function createCoverageQueue() {
    const rowsFirst = isRowsFirstEnabled();
    let inFlight: Promise<unknown> = Promise.resolve();

    /** Stops after a failed chunk, and before the next one once aborted. */
    async function sendQueued(
        chunks: EpgGuideChannel[][],
        signal: AbortSignal,
        load: LoadCoverageChunk
    ): Promise<CoverageAnswers> {
        // At least one microtask, so that programme requests made in the same
        // synchronous block go first; longer while an aborted scan's last
        // chunk is still being answered.
        await inFlight;
        const answers: CoverageAnswers = [];
        for (const chunk of chunks) {
            if (signal.aborted) break;
            const request = load(chunk);
            inFlight = request;
            const answer = await request;
            answers.push(answer);
            if (answer === null) break;
        }
        return answers;
    }

    return (
        channels: readonly EpgGuideChannel[],
        signal: AbortSignal,
        parallel: boolean,
        load: LoadCoverageChunk
    ): Promise<CoverageAnswers> => {
        const queued = rowsFirst && !parallel;
        const size = queued ? QUEUED_COVERAGE_CHUNK : COVERAGE_CHUNK;
        const chunks: EpgGuideChannel[][] = [];
        for (let start = 0; start < channels.length; start += size)
            chunks.push(channels.slice(start, start + size));
        return queued
            ? sendQueued(chunks, signal, load)
            : Promise.all(chunks.map(load));
    };
}
