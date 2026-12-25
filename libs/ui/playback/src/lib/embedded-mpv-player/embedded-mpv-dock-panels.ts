import { Signal, computed } from '@angular/core';
import { EmbeddedMpvAudioTrack } from '@iptvnator/shared/interfaces';
import type { VideoFitMode } from '../player-controls/video-fit';
import type { EmbeddedMpvOverflowAction } from './embedded-mpv-dock-layout';
import type { EmbeddedMpvDockSubtitleActions } from './embedded-mpv-dock-subtitle-actions';
import { ASPECT_PRESETS, SPEED_PRESETS } from './embedded-mpv-format.utils';
import type { EmbeddedMpvMenuState } from './embedded-mpv-ui-state';

export type EmbeddedMpvDockPanelKind =
    'audio' | 'subtitle' | 'speed' | 'aspect' | 'fit' | 'picture' | 'more';

const VIDEO_FIT_MODES: readonly VideoFitMode[] = [
    'original',
    'crop',
    'stretch',
];

export interface EmbeddedMpvDockChip {
    readonly id: string;
    readonly label: string;
    readonly selected: boolean;
    /** Leading icon; set on action chips. */
    readonly icon?: string;
    /** Runs an action (menuitem) inside a panel of radio chips. */
    readonly action?: boolean;
    /** Tooltip and accessible name when the label is empty or partial. */
    readonly description?: string;
}

export interface EmbeddedMpvDockPanelView {
    /** `subtitle-style` replaces the subtitle panel while it is open. */
    readonly kind: EmbeddedMpvDockPanelKind | 'subtitle-style';
    readonly title: string;
    readonly chips: readonly EmbeddedMpvDockChip[];
    /** Chips run actions (menuitem) instead of picking a value (radio). */
    readonly actions?: boolean;
}

const OVERFLOW_ACTION_VIEW: Record<
    EmbeddedMpvOverflowAction,
    { readonly icon: string; readonly labelKey: string }
> = {
    audio: { icon: 'graphic_eq', labelKey: 'EMBEDDED_MPV.PLAYER.AUDIO_TRACKS' },
    subtitle: { icon: 'subtitles', labelKey: 'EMBEDDED_MPV.PLAYER.SUBTITLES' },
    speed: { icon: 'speed', labelKey: 'EMBEDDED_MPV.PLAYER.PLAYBACK_SPEED' },
    fit: { icon: 'tune', labelKey: 'PLAYER_VIDEO_FIT.TITLE' },
    picture: { icon: 'tonality', labelKey: 'PLAYER_PICTURE.TITLE' },
    aspect: {
        icon: 'aspect_ratio',
        labelKey: 'EMBEDDED_MPV.PLAYER.ASPECT_RATIO',
    },
    record: {
        icon: 'fiber_manual_record',
        labelKey: 'EMBEDDED_MPV.PLAYER.START_RECORDING',
    },
};

/** Chip id representing the "subtitles off" (-1) selection. */
const SUBTITLES_OFF_CHIP_ID = 'off';

export interface EmbeddedMpvDockPanelDeps {
    readonly menus: EmbeddedMpvMenuState;
    readonly audioTracks: Signal<EmbeddedMpvAudioTrack[]>;
    readonly subtitleTracks: Signal<EmbeddedMpvAudioTrack[]>;
    readonly selectedSubtitleTrackId: Signal<number | null>;
    readonly subtitleActions: EmbeddedMpvDockSubtitleActions;
    readonly playbackSpeed: Signal<number>;
    readonly aspectOverride: Signal<string>;
    readonly videoFitMode: Signal<VideoFitMode>;
    readonly translateLabel: (key: string) => string;
    readonly audioTrackLabel: (
        track: EmbeddedMpvAudioTrack,
        index: number
    ) => string;
    readonly subtitleTrackLabel: (
        track: EmbeddedMpvAudioTrack,
        index: number
    ) => string;
    readonly aspectLabel: (aspect: string) => string;
    readonly selectAudioTrack: (trackId: number) => void;
    readonly selectSubtitleTrack: (trackId: number) => void;
    readonly selectSpeed: (speed: number) => void;
    readonly selectAspect: (aspect: string) => void;
    readonly selectVideoFit: (mode: VideoFitMode) => void;
    /** Dock actions folded into the More ribbon at the current width. */
    readonly overflowActions: () => readonly EmbeddedMpvOverflowAction[];
    readonly isRecording: Signal<boolean>;
    readonly toggleRecording: () => void;
    readonly closePanels: () => void;
    readonly playerRoot: () => HTMLElement | null;
    readonly revealControls: () => void;
}

/**
 * View model for the horizontal in-dock chip panels of the native-view
 * embedded MPV dock (audio, subtitle, speed, aspect). The panels morph the
 * controls row inside its fixed-height strip, so opening one never changes
 * the native MPV view bounds — unlike the removed popover-era bottom cutout.
 */
export class EmbeddedMpvDockPanelState {
    readonly active: Signal<EmbeddedMpvDockPanelView | null>;

    private openerKind: EmbeddedMpvDockPanelKind | null = null;

    constructor(private readonly deps: EmbeddedMpvDockPanelDeps) {
        this.active = computed(() => this.buildActivePanel());
    }

    toggle(kind: EmbeddedMpvDockPanelKind): void {
        // Always remember the button that opened a panel so focus returns to
        // it when the panel closes. restoreOpenerFocus() only acts when focus
        // has fallen to document.body, so re-toggling a panel with focus still
        // on its button never steals focus.
        this.openerKind = kind;
        this.deps.subtitleActions.styleOpen.set(false);
        this.deps.menus.toggle(kind);
        this.deps.revealControls();
    }

    /**
     * Call whenever `menus.dockPanelOpen()` changes. When a panel closes it
     * takes keyboard focus down with it (the dock row re-renders, so the
     * pre-open button instance no longer exists); focus is handed to the
     * freshly rendered toggle button of the menu that was open.
     */
    handlePanelOpenChange(panelOpen: boolean): void {
        if (panelOpen) {
            return;
        }
        this.deps.subtitleActions.styleOpen.set(false);
        const kind = this.openerKind;
        this.openerKind = null;
        if (!kind) {
            return;
        }
        queueMicrotask(() => this.restoreOpenerFocus(kind));
    }

    select(chipId: string): void {
        const panel = this.active();
        if (!panel) {
            return;
        }
        switch (panel.kind) {
            case 'audio':
                this.deps.selectAudioTrack(Number(chipId));
                return;
            case 'subtitle':
            case 'subtitle-style':
                if (!this.deps.subtitleActions.run(chipId)) {
                    this.deps.selectSubtitleTrack(
                        chipId === SUBTITLES_OFF_CHIP_ID ? -1 : Number(chipId)
                    );
                }
                return;
            case 'speed':
                this.deps.selectSpeed(Number(chipId));
                return;
            case 'aspect':
                this.deps.selectAspect(chipId);
                return;
            case 'fit':
                this.deps.selectVideoFit(chipId as VideoFitMode);
                return;
            case 'picture':
                // Sliders, not chips: the picture strip renders on its own.
                return;
            case 'more':
                this.runOverflowAction(chipId as EmbeddedMpvOverflowAction);
                return;
        }
    }

    /**
     * A More chip opens its panel in place of the ribbon (focus returns to
     * the More button when it closes) or, for recording, acts at once.
     */
    private runOverflowAction(action: EmbeddedMpvOverflowAction): void {
        if (action === 'record') {
            this.deps.toggleRecording();
            this.deps.closePanels();
            return;
        }
        this.openerKind = 'more';
        this.deps.menus.open(action);
        this.deps.revealControls();
    }

    /** Back leads from the appearance panel to the tracks, then to the dock. */
    back(): void {
        const { styleOpen } = this.deps.subtitleActions;
        if (styleOpen()) {
            styleOpen.set(false);
            return;
        }
        this.close();
    }

    close(): void {
        this.deps.closePanels();
    }

    private restoreOpenerFocus(kind: EmbeddedMpvDockPanelKind): void {
        if (
            document.activeElement !== document.body &&
            document.activeElement !== null
        ) {
            return;
        }
        const root = this.deps.playerRoot();
        // A widened player drops the More button, so fall back to play.
        const target =
            root?.querySelector<HTMLElement>(
                `[data-embedded-mpv-menu-button="${kind}"]`
            ) ??
            root?.querySelector<HTMLElement>(
                '.embedded-mpv-player__transport button'
            );
        target?.focus();
    }

    private buildActivePanel(): EmbeddedMpvDockPanelView | null {
        const { menus } = this.deps;
        if (menus.moreOpen()) {
            return this.buildMorePanel();
        }
        if (menus.audioOpen()) {
            return {
                kind: 'audio',
                title: this.deps.translateLabel(
                    'EMBEDDED_MPV.PLAYER.AUDIO_TRACKS'
                ),
                chips: this.deps.audioTracks().map((track, index) => ({
                    id: String(track.id),
                    label: this.deps.audioTrackLabel(track, index),
                    selected: track.selected === true,
                })),
            };
        }
        if (menus.subtitleOpen() && this.deps.subtitleActions.styleOpen()) {
            return this.deps.subtitleActions.stylePanel();
        }
        if (menus.subtitleOpen()) {
            return {
                kind: 'subtitle',
                title: this.deps.translateLabel(
                    'EMBEDDED_MPV.PLAYER.SUBTITLES'
                ),
                chips: [
                    {
                        id: SUBTITLES_OFF_CHIP_ID,
                        label: this.deps.translateLabel(
                            'EMBEDDED_MPV.PLAYER.SUBTITLES_OFF'
                        ),
                        selected: this.deps.selectedSubtitleTrackId() === null,
                    },
                    // Ahead of the tracks: a movie can carry dozens of them.
                    ...this.deps.subtitleActions.styleChips(),
                    ...this.deps.subtitleTracks().map((track, index) => ({
                        id: String(track.id),
                        label: this.deps.subtitleTrackLabel(track, index),
                        selected: track.selected === true,
                    })),
                    ...this.deps.subtitleActions.trailingChips(),
                ],
            };
        }
        if (menus.speedOpen()) {
            const speed = this.deps.playbackSpeed();
            return {
                kind: 'speed',
                title: this.deps.translateLabel(
                    'EMBEDDED_MPV.PLAYER.PLAYBACK_SPEED'
                ),
                chips: SPEED_PRESETS.map((preset) => ({
                    id: String(preset.value),
                    label: preset.label,
                    selected: preset.value === speed,
                })),
            };
        }
        if (menus.aspectOpen()) {
            const aspect = this.deps.aspectOverride();
            return {
                kind: 'aspect',
                title: this.deps.translateLabel(
                    'EMBEDDED_MPV.PLAYER.ASPECT_RATIO'
                ),
                chips: ASPECT_PRESETS.map((preset) => ({
                    id: preset.value,
                    label: this.deps.aspectLabel(preset.value),
                    selected: preset.value === aspect,
                })),
            };
        }
        if (menus.fitOpen()) {
            const fit = this.deps.videoFitMode();
            return {
                kind: 'fit',
                title: this.deps.translateLabel('PLAYER_VIDEO_FIT.TITLE'),
                chips: VIDEO_FIT_MODES.map((mode) => ({
                    id: mode,
                    label: this.deps.translateLabel(
                        `PLAYER_VIDEO_FIT.${mode.toUpperCase()}`
                    ),
                    selected: mode === fit,
                })),
            };
        }
        return null;
    }

    private buildMorePanel(): EmbeddedMpvDockPanelView {
        const recording = this.deps.isRecording();
        return {
            kind: 'more',
            title: this.deps.translateLabel('SHOW_MORE'),
            actions: true,
            chips: this.deps.overflowActions().map((action) => {
                const view = OVERFLOW_ACTION_VIEW[action];
                const stop = action === 'record' && recording;
                return {
                    id: action,
                    icon: stop ? 'stop_circle' : view.icon,
                    label: this.deps.translateLabel(
                        stop
                            ? 'EMBEDDED_MPV.PLAYER.STOP_RECORDING'
                            : view.labelKey
                    ),
                    selected: false,
                };
            }),
        };
    }
}
