import { computed, effect, inject, untracked } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { preferredLanguageTrackId } from '@iptvnator/shared/interfaces';
import type {
    PlayerController,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';
import {
    PLAYER_SERIES_KEY,
    type SeriesTrackChoice,
    SeriesTrackChoiceStore,
    describeSeriesTrack,
    findSeriesTrack,
} from './series-track-choice';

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
    /** Tracks picked earlier in the playing series; empty without one. */
    seriesChoice: () => SeriesTrackChoice;
    /** Keeps a pick for the playing series; does nothing without one. */
    rememberForSeries: (choice: SeriesTrackChoice) => void;
}

type TrackKind = 'audio' | 'subtitle';

/**
 * Opens a stream in the viewer's languages and remembers the ones they
 * pick. When a track list appears (or changes, as a new episode does), the
 * first audio track in the preferred language is selected, and so is a
 * subtitle track in the preferred subtitle language. In a series the track
 * picked there earlier (or subtitles turned off) comes first, and the
 * language applies only when this list has no such track. A pick made in the
 * settings panel is the viewer's and is never overridden for that list;
 * with `remember` on it also becomes the preference, and turning subtitles
 * off clears the subtitle language. A track without a language is remembered
 * for its series only. Subtitles are not touched on live streams, where the host keeps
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
        const series = preference.remember ? this.deps.seriesChoice() : {};
        this.apply(
            'audio',
            state.audioTracks,
            series.audio,
            preference.audio,
            (id) => this.deps.commands().setAudioTrack(id)
        );
        this.apply(
            'subtitle',
            state.isLive ? [] : state.subtitleTracks,
            series.subtitle,
            preference.subtitle,
            (id) => this.deps.commands().setSubtitleTrack(id)
        );
    }

    audioPicked(trackId: number): void {
        this.picked.audio = true;
        if (!this.deps.preference().remember) {
            return;
        }
        const audio = describeSeriesTrack(
            this.deps.state().audioTracks,
            trackId
        );
        if (!audio) {
            return;
        }
        this.deps.rememberForSeries({ audio });
        if (audio.language) {
            this.deps.remember({ playerAudioLanguage: audio.language });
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
            this.deps.rememberForSeries({ subtitle: 'off' });
            this.deps.remember({ playerSubtitleLanguage: '' });
            return;
        }
        const subtitle = describeSeriesTrack(state.subtitleTracks, trackId);
        if (!subtitle) {
            return;
        }
        this.deps.rememberForSeries({ subtitle });
        if (subtitle.language) {
            this.deps.remember({ playerSubtitleLanguage: subtitle.language });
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
        series: SeriesTrackChoice[TrackKind],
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
        if (series === 'off') {
            // Sent whatever the list says: an engine can publish its tracks
            // before it has turned the file's default subtitles on.
            select(-1);
            return;
        }
        const chosen = series ? findSeriesTrack(tracks, series) : null;
        if (chosen) {
            if (!chosen.selected) {
                select(chosen.id);
            }
            return;
        }
        const trackId = preferredLanguageTrackId(tracks, preferred);
        if (trackId !== null) {
            select(trackId);
        }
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
    const seriesTracks = inject(SeriesTrackChoiceStore);
    const seriesKey = inject(PLAYER_SERIES_KEY, { optional: true });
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
        seriesChoice: () => {
            const key = seriesKey?.();
            return key ? seriesTracks.get(key) : {};
        },
        rememberForSeries: (choice) => {
            const key = seriesKey?.();
            if (key) {
                seriesTracks.save(key, choice);
            }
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
