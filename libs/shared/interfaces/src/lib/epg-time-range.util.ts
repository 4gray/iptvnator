import { epgDisplayTimeMs } from './epg-display-offset.util';
import type { EpgProgram } from './epg-program.model';

/**
 * Milliseconds for one side of a programme. Reads the pre-computed
 * `startTimestamp`/`stopTimestamp` (unix SECONDS, the contract
 * `getProgramTimeMs` in `@iptvnator/ui/epg` reads) and falls back to the ISO
 * string; zero, negative or non-finite timestamps count as absent.
 */
export function epgProgramTimestampMs(
    program: EpgProgram,
    side: 'start' | 'stop'
): number | null {
    const cached =
        side === 'start' ? program.startTimestamp : program.stopTimestamp;
    if (Number.isFinite(cached) && Number(cached) > 0) {
        return Number(cached) * 1000;
    }
    const iso = side === 'start' ? program.start : program.stop;
    const ms = iso ? new Date(iso).getTime() : NaN;
    return Number.isFinite(ms) ? ms : null;
}

function formatEpgClock(ms: number): string {
    const d = new Date(ms);
    return `${d.getHours().toString().padStart(2, '0')}:${d
        .getMinutes()
        .toString()
        .padStart(2, '0')}`;
}

/** "HH:mm – HH:mm" in display time (raw times + the EPG display offset). */
export function formatEpgTimeRange(
    program: EpgProgram,
    offsetMinutes = 0
): string | null {
    const start = epgProgramTimestampMs(program, 'start');
    const stop = epgProgramTimestampMs(program, 'stop');
    if (start == null || stop == null) {
        return null;
    }
    return `${formatEpgClock(epgDisplayTimeMs(start, offsetMinutes))} – ${formatEpgClock(
        epgDisplayTimeMs(stop, offsetMinutes)
    )}`;
}
