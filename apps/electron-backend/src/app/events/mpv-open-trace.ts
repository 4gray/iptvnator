import {
    parseExternalPlayerArguments,
    type PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import { maskUrlForLogs, traceExternalPlayer } from './external-player-runtime';

/** Emit the structured "open mpv player" trace line. */
export function traceOpenMpvPlayer(info: {
    launchContext: { playerPath: string; mode: string };
    requestedReuseInstance: boolean;
    reuseInstance: boolean;
    url: string;
    playback: {
        effectiveUserAgent?: string;
        effectiveReferer?: string;
        effectiveOrigin?: string;
        headerFields: unknown[];
    };
    contentInfo?: PlayerContentInfo;
    startTime?: number;
    customArguments: Parameters<typeof parseExternalPlayerArguments>[0];
}): void {
    traceExternalPlayer('open mpv player', {
        path: info.launchContext.playerPath,
        launchMode: info.launchContext.mode,
        requestedReuseInstance: info.requestedReuseInstance,
        reuseInstance: info.reuseInstance,
        stream: maskUrlForLogs(info.url),
        hasUserAgent: Boolean(info.playback.effectiveUserAgent),
        hasReferer: Boolean(info.playback.effectiveReferer),
        hasOrigin: Boolean(info.playback.effectiveOrigin),
        headerCount: info.playback.headerFields.length,
        hasContentInfo: Boolean(info.contentInfo),
        startTime: info.startTime ?? null,
        customArgumentCount: parseExternalPlayerArguments(info.customArguments)
            .length,
    });
}
