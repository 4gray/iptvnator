import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';

/** Xtream timeshift URLs start on whole minutes. */
const XTREAM_ARCHIVE_SEEK_STEP_SECONDS = 60;

/** Longer windows than this get no seek URLs (12 h = 720 URLs). */
const MAX_ARCHIVE_SEEK_SECONDS = 12 * 60 * 60;

/** What catch-up playback carries besides its URL. */
export interface XtreamCatchupPlaybackExtras {
    archiveTsUrl?: string;
    archiveSeek?: ArchiveSeekSource;
}

/**
 * Seek URLs for an Xtream MPEG-TS archive: one per minute of the window,
 * each playing from that minute to the programme's end, so the player can
 * reopen the archive anywhere (`ArchiveSeekSource`). Only for a programme
 * that has ended: later starts of a running one don't exist yet.
 */
export function buildXtreamArchiveSeek(
    startTimestamp: number,
    stopTimestamp: number,
    urlFrom: (startTimestamp: number) => string,
    nowSeconds = Math.floor(Date.now() / 1000)
): ArchiveSeekSource | undefined {
    const durationSeconds = stopTimestamp - startTimestamp;
    if (
        !Number.isFinite(durationSeconds) ||
        durationSeconds <= 0 ||
        durationSeconds > MAX_ARCHIVE_SEEK_SECONDS ||
        stopTimestamp > nowSeconds
    ) {
        return undefined;
    }
    const urls: string[] = [];
    for (
        let from = startTimestamp;
        from < stopTimestamp;
        from += XTREAM_ARCHIVE_SEEK_STEP_SECONDS
    ) {
        const url = urlFrom(from);
        if (!url) return undefined;
        urls.push(url);
    }
    return {
        durationSeconds,
        stepSeconds: XTREAM_ARCHIVE_SEEK_STEP_SECONDS,
        urls,
    };
}
