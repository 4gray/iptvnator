import type {
    ExternalPlayerName,
    ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import { mayProbeStreamUserAgent } from '../services/mag-user-agent-retry';
import {
    adaptExternalStreamUserAgent,
    inSelectionOrder,
    resolveEffectiveExternalPlaybackRequest,
} from './external-player-playback-request';
import { externalPlayerSessions } from './external-player-runtime';
import type { OpenExternalPlayerRequest } from './mpv-session.service';

/** The session the dock shows as playing, unless it is already stopping. */
function playingSessionId(): string | null {
    const id = externalPlayerSessions.getActiveSessionId();
    const session = id ? externalPlayerSessions.getSession(id) : null;
    return id &&
        session &&
        session.status !== 'closed' &&
        !externalPlayerSessions.isCloseRequested(id)
        ? id
        : null;
}

/**
 * Adapts the stream UA, then opens the player in selection order. While the
 * UA probe runs the dock still shows the session that was playing, so a Stop
 * on it during that probe was meant for this launch too: the launch ends as a
 * closed session instead of starting a player after Stop. Requests that
 * cannot probe are never held to that, so other providers keep their flow.
 * Call synchronously when the request arrives.
 */
export async function launchExternalPlayer(
    player: ExternalPlayerName,
    ready: Promise<unknown>,
    request: OpenExternalPlayerRequest,
    open: (request: OpenExternalPlayerRequest) => Promise<ExternalPlayerSession>
): Promise<ExternalPlayerSession> {
    const playing = playingSessionId();
    const adapted = await inSelectionOrder(
        ready.then(() => adaptExternalStreamUserAgent(request))
    );
    const stopped =
        playing !== null &&
        mayProbeStreamUserAgent(
            resolveEffectiveExternalPlaybackRequest(request).effectiveUserAgent
        ) &&
        externalPlayerSessions.isCloseRequested(playing);
    if (!stopped) return open(adapted);
    const session = externalPlayerSessions.beginSession({
        ...adapted,
        player,
        streamUrl: adapted.url,
    });
    return externalPlayerSessions.markClosed(session.id, true) ?? session;
}
