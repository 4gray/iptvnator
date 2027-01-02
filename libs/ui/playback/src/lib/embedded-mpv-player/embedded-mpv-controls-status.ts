import type {
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';
import { playbackHttpErrorKey } from '../playback-diagnostic-panel/playback-http-error';
import type { PlayerControlsState } from '../player-controls/player-controls.model';

/** The native bridge sends a bounded token, never an HTTP reason or URL. */
export function embeddedMpvHttpStatus(error?: string): number | undefined {
    const match = /^HTTP ([45]\d{2})$/.exec(error ?? '');
    return match ? Number(match[1]) : undefined;
}

export function embeddedMpvErrorLabel(
    error: string | undefined,
    translate: TranslateService
): string {
    const key = playbackHttpErrorKey(embeddedMpvHttpStatus(error));
    if (key) return `${error}\n${translate.instant(key)}`;
    if (error === 'loading failed') {
        return translate.instant('PLAYBACK_DIAGNOSTICS.NETWORK_ERROR.TITLE');
    }
    // An older native runtime can still forward the entire request URL.
    if (
        !error ||
        /:\/\/|^HTTP\b/i.test(error) ||
        error === 'Embedded MPV engine failed.'
    ) {
        return translate.instant('EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED');
    }
    return error;
}

export function mapEmbeddedMpvControlsStatus(
    support: EmbeddedMpvSupport | null,
    session: EmbeddedMpvSession | null,
    isLive: boolean,
    translate: TranslateService
): Pick<PlayerControlsState, 'status' | 'statusMessage'> {
    if (!support) {
        return {
            status: 'loading',
            statusMessage: translate.instant(
                'EMBEDDED_MPV.PLAYER.CHECKING_SUPPORT'
            ),
        };
    }

    if (!support.supported) {
        return {
            status: 'idle',
            statusMessage:
                support.reason ||
                translate.instant('EMBEDDED_MPV.PLAYER.NOT_AVAILABLE'),
        };
    }

    if (session?.reconnect) {
        // A dropped stream the main process is reloading: a spinner with
        // the attempt count reads better than the underlying mpv error.
        return {
            status: 'loading',
            statusMessage: translate.instant(
                'EMBEDDED_MPV.PLAYER.RECONNECTING',
                {
                    attempt: session.reconnect.attempt,
                    maxAttempts: session.reconnect.maxAttempts,
                }
            ),
        };
    }

    if (!session || session.status === 'loading') {
        return {
            status: 'loading',
            statusMessage: translate.instant(
                'EMBEDDED_MPV.PLAYER.LOADING_STREAM'
            ),
        };
    }

    switch (session.status) {
        case 'playing':
        case 'paused':
        case 'idle':
            return { status: session.status, statusMessage: '' };
        case 'ended':
        case 'closed':
            if (session.status === 'ended' && isLive) {
                // A broadcast never ends on its own: surface it like an
                // error so the shared controls offer a way back.
                return {
                    status: 'error',
                    statusMessage: translate.instant(
                        'EMBEDDED_MPV.PLAYER.STREAM_ENDED'
                    ),
                };
            }
            return { status: 'ended', statusMessage: '' };
        case 'error':
            return {
                status: 'error',
                statusMessage: embeddedMpvErrorLabel(session.error, translate),
            };
    }
}
