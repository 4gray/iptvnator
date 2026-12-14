import { Signal, computed } from '@angular/core';
import { formatTime, volumeIcon } from './controls-format.utils';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';

export interface ControlsViewModelDeps {
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    volume: Signal<number>;
    isFullscreen: Signal<boolean>;
    canFullscreenNative: () => boolean;
    showControls: Signal<boolean>;
    /** Whether the auto-hide layer currently wants the bar visible. */
    autoHideVisible: Signal<boolean>;
    anyMenuOpen: Signal<boolean>;
}

/**
 * Pure, framework-light bundle of the controls' derived presentation signals.
 * Keeps the component lean: it derives status flags, track availability,
 * recording status text, and the volume/fullscreen labels straight from the
 * controller state + capabilities. The component still owns the auto-hide
 * visibility (which depends on transient state) and binds these by name.
 */
export function createControlsViewModel(deps: ControlsViewModelDeps) {
    const { state, capabilities, volume, isFullscreen } = deps;

    const isLoading = computed(() => state().status === 'loading');
    const isPaused = computed(() => {
        const status = state().status;
        return (
            status === 'paused' ||
            status === 'idle' ||
            status === 'ended' ||
            status === 'error'
        );
    });
    const isPlaying = computed(() => state().status === 'playing');
    const canTogglePlay = computed(() => {
        const currentState = state();
        return (
            !currentState.stalled &&
            currentState.status !== 'loading' &&
            currentState.status !== 'error'
        );
    });

    const hasAudioTracks = computed(
        () => capabilities().audioTracks && state().audioTracks.length > 1
    );
    // External subtitle loading renders the button even with no embedded
    // tracks yet — loading a file is what creates the first one.
    const hasSubtitleTracks = computed(
        () =>
            (capabilities().subtitles && state().subtitleTracks.length > 0) ||
            capabilities().externalSubtitles
    );
    const hasQualityLevels = computed(
        () => capabilities().qualityLevels && state().qualityLevels.length > 1
    );
    const canRecord = computed(
        () =>
            capabilities().recording &&
            state().isLive &&
            state().status !== 'error'
    );
    const isRecording = computed(() => state().recording.active);
    const recordingStatusText = computed(() => {
        if (!capabilities().recording) {
            return '';
        }
        const recording = state().recording;
        if (recording.active) {
            return `REC ${formatTime(recording.elapsedSeconds)}`;
        }
        return recording.message;
    });
    const recordingError = computed(
        () =>
            capabilities().recording &&
            !state().recording.active &&
            state().recording.error === true &&
            Boolean(state().recording.message)
    );

    const volumeIconName = computed(() => volumeIcon(volume()));
    const canFullscreen = computed(
        () => capabilities().fullscreen && deps.canFullscreenNative()
    );

    const controlsAreVisible = computed(() => {
        if (!deps.showControls()) {
            return false;
        }
        return (
            deps.autoHideVisible() ||
            isLoading() ||
            isPaused() ||
            deps.anyMenuOpen() ||
            Boolean(state().statusMessage)
        );
    });
    const hideCursor = computed(
        () =>
            deps.showControls() &&
            isFullscreen() &&
            isPlaying() &&
            !controlsAreVisible()
    );

    return {
        isLoading,
        isPaused,
        isPlaying,
        canTogglePlay,
        hasAudioTracks,
        hasSubtitleTracks,
        hasQualityLevels,
        canRecord,
        isRecording,
        recordingStatusText,
        recordingError,
        volumeIcon: volumeIconName,
        canFullscreen,
        controlsAreVisible,
        hideCursor,
    };
}

/** The fullscreen title and one shared backdrop for the top chrome. */
export function createTopChrome(deps: {
    showControls: Signal<boolean>;
    isFullscreen: Signal<boolean>;
    mediaTitle: Signal<PlayerMediaTitle | null>;
    capabilities: Signal<PlayerControlsCapabilities>;
}) {
    const mediaTitle = computed(() => {
        if (!deps.showControls() || !deps.isFullscreen()) return null;
        const title = deps.mediaTitle();
        return title?.primary?.trim() ? title : null;
    });
    const showScrim = computed(
        () =>
            deps.showControls() &&
            (deps.capabilities().streamStats || mediaTitle() !== null)
    );
    return { mediaTitle, showScrim };
}
