import { computed, effect, inject, untracked } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    normalizeTrackLanguage,
    preferredLanguageTrackId,
} from '@iptvnator/shared/interfaces';
import type {
    PlayerController,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';

/** The viewer's track languages (Settings > Playback); '' means none. */
export interface TrackLanguagePreference {
    audio: string;
    subtitle: string;
    /** A track picked in the player becomes the new preference. */
    remember: boolean;
}

export interface TrackLanguageMemory {
    playerAudioLanguage?: string;
    playerSubtitleLanguage?: string;
}

export interface ControlsTrackLanguageDeps {
    state: () => PlayerControlsState;
    commands: () => PlayerControlsCommands;
    preference: () => TrackLanguagePreference;
    remember: (memory: TrackLanguageMemory) => void;
}

type TrackKind = 'audio' | 'subtitle';

/**
 * Opens a stream in the viewer's languages and remembers the ones they
 * pick. When a track list appears (or changes, as a new episode does), the
 * first audio track in the preferred language is selected, and so is a
 * subtitle track in the preferred subtitle language. A pick made in the
 * settings panel is the viewer's and is never overridden for that list;
 * with `remember` on it also becomes the preference, and turning subtitles
 * off clears the subtitle language. Tracks without a language are left
 * alone. Subtitles are not touched on live streams, where the host keeps
 * its own per-session choice.
 */
export class ControlsTrackLanguage {
    private readonly applied: Record<TrackKind, string> = {
        audio: '',
        subtitle: '',
    };
    private readonly picked: Record<TrackKind, boolean> = {
        audio: false,
        subtitle: false,
    };

    constructor(private readonly deps: ControlsTrackLanguageDeps) {}

    /** Call whenever a track list may have changed. */
    sync(): void {
        const state = this.deps.state();
        const preference = this.deps.preference();
        this.apply('audio', state.audioTracks, preference.audio, (id) =>
            this.deps.commands().setAudioTrack(id)
        );
        this.apply(
            'subtitle',
            state.isLive ? [] : state.subtitleTracks,
            preference.subtitle,
            (id) => this.deps.commands().setSubtitleTrack(id)
        );
    }

    audioPicked(trackId: number): void {
        this.picked.audio = true;
        const language = this.languageOf(
            this.deps.state().audioTracks,
            trackId
        );
        if (language && this.deps.preference().remember) {
            this.deps.remember({ playerAudioLanguage: language });
        }
    }

    /** `trackId` -1 turns subtitles off. */
    subtitlePicked(trackId: number): void {
        this.picked.subtitle = true;
        const state = this.deps.state();
        if (state.isLive || !this.deps.preference().remember) {
            return;
        }
        if (trackId < 0) {
            this.deps.remember({ playerSubtitleLanguage: '' });
            return;
        }
        const language = this.languageOf(state.subtitleTracks, trackId);
        if (language) {
            this.deps.remember({ playerSubtitleLanguage: language });
        }
    }

    /**
     * The viewer is loading a subtitle file. It joins the list as a new
     * track, and that change must not switch back to an embedded track in
     * the preferred language.
     */
    subtitleFileOpened(): void {
        this.picked.subtitle = true;
    }

    private apply(
        kind: TrackKind,
        tracks: readonly PlayerTrack[],
        preferred: string,
        select: (trackId: number) => void
    ): void {
        const signature = trackListSignature(tracks);
        if (!signature) {
            // No list: the next one belongs to another stream.
            this.applied[kind] = '';
            this.picked[kind] = false;
            return;
        }
        if (signature === this.applied[kind] || this.picked[kind]) {
            return;
        }
        this.applied[kind] = signature;
        const trackId = preferredLanguageTrackId(tracks, preferred);
        if (trackId !== null) {
            select(trackId);
        }
    }

    private languageOf(
        tracks: readonly PlayerTrack[],
        trackId: number
    ): string | null {
        return normalizeTrackLanguage(
            tracks.find((track) => track.id === trackId)?.language
        );
    }
}

/** Ids and languages only: a changed selection is not a new list. */
function trackListSignature(tracks: readonly PlayerTrack[]): string {
    return tracks
        .map((track) => `${track.id}:${track.language ?? ''}`)
        .join('|');
}

/**
 * A `ControlsTrackLanguage` bound to the viewer's settings that follows the
 * controller's track lists. Call in an injection context.
 */
export function injectControlsTrackLanguage(
    controller: () => PlayerController
): ControlsTrackLanguage {
    const settings = inject(SettingsStore);
    const state = () => controller().state();
    const trackLanguage = new ControlsTrackLanguage({
        state,
        commands: () => controller().commands,
        preference: () => ({
            audio: settings.playerAudioLanguage?.() ?? '',
            subtitle: settings.playerSubtitleLanguage?.() ?? '',
            remember: settings.playerRememberTrackLanguage?.() !== false,
        }),
        remember: (memory) => {
            // A save writes the whole settings object. Until the saved one
            // has been read (or after a failed read) that object holds
            // defaults, and writing it would replace the viewer's settings.
            if (!settings.initialReadComplete() || settings.storageFailure()) {
                return;
            }
            // The store logs a failed save and flags it for Settings.
            void settings.updateSettings(memory).catch(() => undefined);
        },
    });
    const lists = computed(() => {
        const current = state();
        return [
            trackListSignature(current.audioTracks),
            current.isLive ? '' : trackListSignature(current.subtitleTracks),
        ].join('\n');
    });
    effect(() => {
        lists();
        untracked(() => trackLanguage.sync());
    });
    return trackLanguage;
}
