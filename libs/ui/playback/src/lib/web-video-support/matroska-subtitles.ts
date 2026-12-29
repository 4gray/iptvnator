import { getPlaybackMediaExtensionFromUrl } from '@iptvnator/playback/util';
import type { IndexedSubtitle } from './matroska-subtitle-index';

export interface SubtitleHost {
    video: HTMLVideoElement;
    isLive: () => boolean;
    hasSubtitles: () => boolean;
    showCaptions: () => boolean;
    refresh: () => void;
    addTrack: (entry: IndexedSubtitle) => {
        track: Pick<TextTrack, 'mode' | 'addCue' | 'removeCue'>;
        ready?: Promise<void>;
        remove: () => void;
    };
}

/** An empty, local WebVTT document makes the track removable. Chromium
 * clears any programmatic cues added before the initial load settles. */
export function prepareSubtitleTrack(
    element: HTMLTrackElement,
    remove: () => void
) {
    const ready = new Promise<void>((resolve) => {
        element.onload = element.onerror = () => resolve();
        element.src = 'data:text/vtt,WEBVTT%0A%0A';
    });
    return { track: element.track, ready, remove };
}

/** One optional probe per source, only when the viewer opens the settings. */
export class MatroskaSubtitles {
    private source?: AbortController;
    private update?: () => void;

    discover(host: SubtitleHost): void {
        const { currentSrc, duration } = host.video;
        if (
            this.source ||
            host.isLive() ||
            !Number.isFinite(duration) ||
            duration <= 0 ||
            !/^https?:\/\//i.test(currentSrc) ||
            getPlaybackMediaExtensionFromUrl(currentSrc) !== 'mkv' ||
            host.hasSubtitles()
        )
            return;
        const source = new AbortController();
        this.source = source;
        void import('./matroska-subtitle-reader')
            .then(async ({ bindMatroskaSubtitles }) => {
                if (source.signal.aborted) return;
                const update = await bindMatroskaSubtitles(
                    host,
                    currentSrc,
                    source.signal
                );
                if (!source.signal.aborted) this.update = update;
            })
            .catch(() => {
                // Optional subtitles must never turn a playable URL into an error.
                source.abort();
            });
    }

    refresh(): void {
        this.update?.();
    }

    clear(): void {
        this.source?.abort();
        this.source = undefined;
        this.update = undefined;
    }
}
