import {
    type Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    type CrossPortalSimilarItem,
    CrossPortalSimilarService,
} from '@iptvnator/services/cross-portal-similar';
import type {
    CatalogTitleMatch,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import { keepChosenSourcesChecked } from './source-choice-checks';
import { SourceChoiceService } from './source-choice.service';

export interface SimilarInSourcesOptions {
    readonly type: 'movie' | 'series';
    readonly recommendations: () => readonly TmdbRecommendation[] | undefined;
    /**
     * The source of the open title when the page lists its own titles
     * itself: only the others are matched here.
     */
    readonly excludePlaylistId?: () => string | null | undefined;
}

/**
 * The part of a "Similar" rail that opens in the user's other sources: TMDB
 * recommendations matched against every imported catalog (one batched
 * database request, Electron only), each pointing at the copy whose source
 * is most likely to play it (see `SourceChoiceService`).
 *
 * Filled late, and never with the answer for a title the user has left.
 * Registers effects, so call it in an injection context.
 */
export function createSimilarInSources(
    options: SimilarInSourcesOptions
): Signal<CrossPortalSimilarItem[]> {
    const similar = inject(CrossPortalSimilarService);
    const rankOf = inject(SourceChoiceService).rankOf();
    const matched = signal<CrossPortalSimilarItem[]>([]);
    let request = 0;

    effect(() => {
        const recommendations = options.recommendations();
        const excludePlaylistId = options.excludePlaylistId?.() ?? null;
        untracked(() => {
            const current = ++request;
            matched.set([]);
            if (!recommendations?.length || !similar.isAvailable) {
                return;
            }
            void similar
                .matchRecommendations(recommendations, options.type, {
                    excludePlaylistId,
                })
                .then((items) => {
                    if (current === request) {
                        matched.set(items);
                    }
                });
        });
    });

    // Chosen on read: a relock hides matches cached while unlocked, and a
    // source that stops answering gives its titles to another copy.
    const visible = computed(() => similar.visible(matched(), rankOf));
    keepChosenSourcesChecked({
        chosen: () => visible().map((item) => item.match),
        candidates: () =>
            matched().reduce<CatalogTitleMatch[]>(
                (all, item) => all.concat(item.candidates),
                []
            ),
    });
    return visible;
}
