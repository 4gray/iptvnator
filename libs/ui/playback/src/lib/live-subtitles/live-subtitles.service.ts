import { Injectable, effect, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import {
    DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS,
    isLabEnabled,
    liveSubtitlesTargetLanguage,
} from '@iptvnator/shared/interfaces';
import {
    LiveSubtitleSession,
    type LiveSubtitleStatus,
    type LiveSubtitleView,
} from './live-subtitle-session';
import type { LiveSubtitleRun, LiveSubtitlesPort } from './live-subtitle-track';
import { MediaSourceTap } from './media-source-tap';

/** How far a held live picture runs behind its audio, in seconds. */
export const LIVE_SUBTITLE_LEAD_SECONDS = 12;

const TEXT = 'LIVE_SUBTITLES';

/** Whether this runtime can read and decode a player's buffered audio. */
export function liveSubtitlesSupported(
    scope: typeof globalThis = globalThis
): boolean {
    return (
        typeof scope.MediaSource === 'function' &&
        typeof scope.AudioDecoder === 'function' &&
        typeof scope.WebSocket === 'function'
    );
}

/**
 * The live subtitles lab at runtime. While the lab is on it keeps the Media
 * Source tap installed (the tap has to see a stream's first append, so it
 * cannot wait for the viewer to pick the subtitle entry) and starts a
 * session for each player that asks. With the lab off nothing is wrapped.
 */
@Injectable({ providedIn: 'root' })
export class LiveSubtitlesService implements LiveSubtitlesPort {
    private readonly settings = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly tap = new MediaSourceTap();
    private readonly supported = liveSubtitlesSupported();

    constructor() {
        effect(() => {
            if (this.enabled()) {
                this.tap.install();
            } else {
                this.tap.uninstall();
            }
        });
    }

    available(): boolean {
        return this.enabled();
    }

    trackLabel(): string {
        return this.translate.instant(`${TEXT}.TRACK`);
    }

    describe(status: LiveSubtitleStatus): string | null {
        switch (status.kind) {
            case 'connecting':
            case 'waiting':
                return this.translate.instant(`${TEXT}.CONNECTING`);
            case 'holding':
                return this.translate.instant(`${TEXT}.HOLDING`, {
                    seconds: status.seconds,
                });
            case 'listening':
                return this.translate.instant(`${TEXT}.LISTENING`);
            case 'running':
                return null;
            case 'problem':
                return this.translate.instant(
                    `${TEXT}.PROBLEM_${status.problem
                        .toUpperCase()
                        .replace(/-/g, '_')}`
                );
        }
    }

    start(
        video: HTMLVideoElement,
        isLive: () => boolean,
        onView: (view: LiveSubtitleView) => void
    ): LiveSubtitleRun {
        const options =
            this.settings.resolvedLabs().liveSubtitlesOptions ??
            DEFAULT_LIVE_SUBTITLES_LAB_OPTIONS;
        return new LiveSubtitleSession({
            video,
            tap: this.tap,
            engineUrl: options.engineUrl,
            sourceLanguage: options.sourceLanguage,
            targetLanguage: liveSubtitlesTargetLanguage(
                options,
                this.settings.language?.()
            ),
            isLive,
            leadSeconds: options.holdLivePicture
                ? LIVE_SUBTITLE_LEAD_SECONDS
                : 0,
            onView,
        });
    }

    private enabled(): boolean {
        return (
            this.supported &&
            isLabEnabled(this.settings.labs?.(), 'liveSubtitles')
        );
    }
}
