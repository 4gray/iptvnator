import { Signal, computed, effect, signal, untracked } from '@angular/core';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import {
    pickRandomEpisode,
    pickRandomEpisodeOrSeason,
} from './pick-random-episode.util';

export interface SeasonRandomEpisodeSources {
    readonly seasons: Signal<Record<string, XtreamSerieEpisode[]>>;
    /** Seasons whose episode lists are not loaded yet (Stalker lazy-VOD). */
    readonly unloadedSeasonKeys: Signal<readonly string[]>;
    readonly selectedSeason: Signal<string | undefined>;
    /**
     * Selects a season the way the picker does, so auto-select keeps it while
     * the season loads. Selecting makes the host load a lazy season.
     */
    selectSeason(seasonKey: string): void;
    /** Plays an episode through the host's ordinary episode path. */
    selectEpisode(episode: XtreamSerieEpisode): void;
    /** Tells the host to load a season; it skips one already loading. */
    readonly seasonSelected: { emit(seasonKey: string): void };
}

export interface SeasonRandomEpisodeState {
    /**
     * Shuffle has its own visibility: it needs playable episodes somewhere in
     * the series (or seasons still to load), not the metadata the grid/list
     * toggle depends on.
     */
    readonly canPlay: Signal<boolean>;
    /** Lets the host retire an older Play still hydrating a season. */
    readonly requestVersion: Signal<number>;
    play(): void;
    /** The host calls this when accepting a newer playback intent. */
    cancel(): void;
}

/**
 * The "play a random episode" action. When the pick lands on a season that is
 * not loaded yet, the season is selected so the host loads it, and a random
 * episode from it plays once its list arrives; a season that turns out empty
 * draws again from the rest. Moving to another season or starting any other
 * playback first drops the pending shuffle. Must be created in an injection
 * context.
 */
export function createSeasonRandomEpisodeState(
    sources: SeasonRandomEpisodeSources
): SeasonRandomEpisodeState {
    const pending = signal<{ seasonKey: string } | null>(null);
    const requestVersion = signal(0);

    effect(() => {
        const waiting = pending();
        if (!waiting) {
            return;
        }
        const { seasonKey } = waiting;
        if (sources.selectedSeason() !== seasonKey) {
            untracked(() => pending.set(null));
            return;
        }
        if (sources.unloadedSeasonKeys().includes(seasonKey)) {
            return;
        }
        const episode = pickRandomEpisode({
            [seasonKey]: sources.seasons()[seasonKey] ?? [],
        });
        untracked(() => {
            pending.set(null);
            if (episode) {
                sources.selectEpisode(episode);
            } else {
                // The empty season no longer weighs in the next draw.
                play();
            }
        });
    });

    function play(): void {
        requestVersion.update((version) => version + 1);
        const pick = pickRandomEpisodeOrSeason(
            sources.seasons(),
            sources.unloadedSeasonKeys()
        );
        if (!pick) {
            return;
        }
        if (pick.kind === 'episode') {
            pending.set(null);
            sources.selectEpisode(pick.episode);
            return;
        }
        pending.set({ seasonKey: pick.seasonKey });
        const alreadySelected =
            untracked(sources.selectedSeason) === pick.seasonKey;
        sources.selectSeason(pick.seasonKey);
        if (alreadySelected) {
            // Already selected but unloaded (a load that failed): selecting
            // it again changes nothing, so ask the host to load it again.
            sources.seasonSelected.emit(pick.seasonKey);
        }
    }

    return {
        canPlay: computed(
            () =>
                sources.unloadedSeasonKeys().length > 0 ||
                Object.values(sources.seasons() ?? {}).some(
                    (episodes) => (episodes?.length ?? 0) > 0
                )
        ),
        requestVersion: requestVersion.asReadonly(),
        play,
        cancel() {
            pending.set(null);
        },
    };
}
