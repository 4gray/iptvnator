import type {
    VideoJsPlayer,
    VideoPlayerOptions,
    VideoPlayerSource,
} from './vjs-player.types';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('VideoPlayer');

/**
 * Set to `off` in localStorage to keep Video.js's own control bar, live
 * tracker and quality button under the shared controls.
 */
export const VJS_SHARED_CONTROLS_LEAN_KILL_SWITCH_KEY =
    'video-js:shared-controls-lean';

/**
 * Under shared controls Video.js's own control bar is never shown, yet its
 * seek bar and the live tracker each run a 30 ms interval (the seek bar also
 * requests an animation frame per update) for as long as a live stream plays,
 * paused or hidden included. The shared controls read none of it.
 */
function omitsVjsOwnControls(sharedControls: boolean): boolean {
    if (!sharedControls) return false;
    try {
        return (
            globalThis.localStorage?.getItem(
                VJS_SHARED_CONTROLS_LEAN_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

export function createVjsPlayerOptions(
    options: VideoPlayerOptions,
    isMpegTs: boolean,
    sharedControls: boolean
): VideoPlayerOptions {
    const baseOptions = isMpegTs
        ? { ...options, sources: [], autoplay: false }
        : { ...options, autoplay: true };
    if (!sharedControls) {
        // Controls must be enabled through the constructor, not a `[controls]`
        // template binding: `player.reset()` (raw MPEG-TS/live path) replaces
        // the tech <video> element, and a binding to the original element can
        // never reach the replacement — Video.js's own control bar lives
        // outside the tech element and survives the swap.
        return { ...baseOptions, controls: true };
    }
    return {
        ...baseOptions,
        controls: false,
        userActions: {
            ...options.userActions,
            click: false,
            doubleClick: false,
            hotkeys: false,
        },
        spatialNavigation: {
            ...options.spatialNavigation,
            enabled: false,
        },
        ...(omitsVjsOwnControls(sharedControls)
            ? { controlBar: false, liveTracker: false }
            : {}),
    };
}

export function hasVjsPlaybackInputChanged(
    previousOptions: VideoPlayerOptions,
    currentOptions: VideoPlayerOptions,
    previousSource: VideoPlayerSource | undefined,
    currentSource: VideoPlayerSource | undefined
): boolean {
    return (
        previousOptions.reloadToken !== currentOptions.reloadToken ||
        previousSource?.src !== currentSource?.src ||
        previousSource?.type !== currentSource?.type
    );
}

export function hasVjsMpegTsModeChanged(
    previousOptions: VideoPlayerOptions,
    currentOptions: VideoPlayerOptions,
    isMpegTsSource: boolean
): boolean {
    return (
        isMpegTsSource &&
        (previousOptions.isLive !== false) !== (currentOptions.isLive !== false)
    );
}

export function shouldChangeVjsSource(
    previousOptions: VideoPlayerOptions,
    currentOptions: VideoPlayerOptions,
    isMpegTsSource: (source?: VideoPlayerSource) => boolean
): boolean {
    const previousSource = previousOptions.sources?.[0];
    const currentSource = currentOptions.sources?.[0];
    return (
        hasVjsPlaybackInputChanged(
            previousOptions,
            currentOptions,
            previousSource,
            currentSource
        ) ||
        hasVjsMpegTsModeChanged(
            previousOptions,
            currentOptions,
            isMpegTsSource(currentSource)
        )
    );
}

/** The plugin only adds a button to Video.js's own control bar. */
export function initializeVjsQualitySelector(
    player: VideoJsPlayer,
    sharedControls = false
): void {
    if (omitsVjsOwnControls(sharedControls)) return;
    try {
        player.qualitySelectorHls?.({ displayCurrentQuality: true });
    } catch (error) {
        logger.warn('qualitySelectorHls plugin failed to initialize:', error);
    }
}

export function exitOwnedVjsFullscreen(
    sharedControls: boolean,
    surface: HTMLElement | undefined,
    reportError: (error: unknown) => void
): void {
    if (
        !sharedControls ||
        document.fullscreenElement !== surface ||
        typeof document.exitFullscreen !== 'function'
    ) {
        return;
    }
    try {
        void Promise.resolve(document.exitFullscreen()).catch(reportError);
    } catch (error: unknown) {
        reportError(error);
    }
}

export function queueVjsTask(callback: () => void): void {
    if (typeof queueMicrotask === 'function') {
        queueMicrotask(callback);
    } else {
        void Promise.resolve().then(callback);
    }
}

/** Bind and release the exact listeners owned by one Video.js component. */
export function bindVjsPlayerEvents(
    player: VideoJsPlayer,
    bind: boolean,
    events: Record<string, () => void>
): void {
    for (const [event, listener] of Object.entries(events)) {
        if (bind) player.on(event, listener);
        else player.off(event, listener);
    }
}
