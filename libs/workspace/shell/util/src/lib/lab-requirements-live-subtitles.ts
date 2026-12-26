import { DestroyRef, inject, signal } from '@angular/core';
import { probeLiveSubtitleEngine } from '@iptvnator/playback/util';
import { SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import type { LabRequirementStatus } from './lab-requirements';

const ENGINE_PROBE_EVERY_MS = 5000;

/** The players whose audio the app can read before it is played. */
const TAPPED_PLAYERS: readonly string[] = [
    VideoPlayer.VideoJs,
    VideoPlayer.Html5Player,
    VideoPlayer.ArtPlayer,
];

/** Status checks of the Live subtitles lab, by requirement `check` id. */
export const LIVE_SUBTITLES_REQUIREMENT_CHECKS: Readonly<
    Record<string, () => () => LabRequirementStatus>
> = {
    /** Audio is taken from Media Source buffers and decoded by WebCodecs. */
    'live-subtitles-runtime': () => () =>
        typeof MediaSource === 'function' &&
        typeof AudioDecoder === 'function' &&
        typeof WebSocket === 'function'
            ? 'ok'
            : 'unavailable',
    /**
     * The engine answers at the saved address. It is a program the user
     * starts, so the address is asked again while the list is on screen.
     */
    'live-subtitles-engine': () => {
        const settings = inject(SettingsStore);
        const found = signal(false);
        let alive = true;
        const probe = async () => {
            const url = settings.resolvedLabs().liveSubtitlesOptions.engineUrl;
            const hello = await probeLiveSubtitleEngine(url);
            if (alive) found.set(!!hello);
        };
        void probe();
        const timer = setInterval(() => void probe(), ENGINE_PROBE_EVERY_MS);
        inject(DestroyRef).onDestroy(() => {
            alive = false;
            clearInterval(timer);
        });
        return () => (found() ? 'ok' : 'missing');
    },
    /**
     * External players decode the sound themselves. Embedded MPV hands it
     * over with the frame-copy engine, where that can read it ahead.
     */
    'live-subtitles-player': () => {
        const settings = inject(SettingsStore);
        const mpvReadsAhead = signal(false);
        const support = window.electron?.getEmbeddedMpvSupport?.();
        void support?.then(
            (answer) =>
                mpvReadsAhead.set(answer.capabilities?.audioAhead === true),
            () => undefined
        );
        return () => {
            const player = settings.player?.() ?? VideoPlayer.VideoJs;
            return TAPPED_PLAYERS.includes(player) ||
                (player === VideoPlayer.EmbeddedMpv && mpvReadsAhead())
                ? 'ok'
                : 'missing';
        };
    },
};
