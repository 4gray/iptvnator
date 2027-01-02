import { externalPlayerSessions } from './external-player-runtime';
import { sendMpvCommand } from './mpv-ipc-command';
import { isMpvNavigationSession } from './mpv-navigation-session';
import type { MpvReuseOptions } from './mpv-reuse-types';

/**
 * The per-file start of a reuse load: the requested offset, else zero. A
 * `seek` right after `loadfile` runs before the file is loaded and mpv
 * rejects it, so the offset travels with the load itself and no seek is
 * sent on the reuse path.
 */
function reuseStartSeconds(startTime: number | undefined): number {
    return typeof startTime === 'number' &&
        Number.isFinite(startTime) &&
        startTime >= 0
        ? startTime
        : 0;
}

/** Only a committed managed episode replacement can release MPV's automatic
 * pause at held EOF. Do not unpause an ordinary user-paused movie or episode. */
export function reuseFileOptions(
    options: MpvReuseOptions,
    socketPath: string,
    shouldDispatch: () => boolean
): Record<string, string> | Promise<Record<string, string>> {
    const fileOptions: Record<string, string> = {
        ...options.httpOptions,
        start: String(reuseStartSeconds(options.startTime)),
    };
    if (options.title) fileOptions['force-media-title'] = options.title;
    const previous = options.previousProcessSessionId
        ? externalPlayerSessions.getSession(options.previousProcessSessionId)
        : null;
    if (
        isMpvNavigationSession(previous) &&
        previous?.mediaLoaded === true &&
        isMpvNavigationSession(options.session) &&
        previous.contentInfo?.playlistId ===
            options.session.contentInfo?.playlistId
    ) {
        return sendMpvCommand(socketPath, 'get_property', ['eof-reached'], {
            shouldDispatch,
        })
            .catch(() => undefined)
            .then((eof) => {
                if (eof?.data === true) fileOptions.pause = 'no';
                return fileOptions;
            });
    }
    return fileOptions;
}
