import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    createSimilarInSources,
    SourceChoiceService,
} from '@iptvnator/portal/shared/data-access';
import type { CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

/**
 * The "Similar" rail on the series details page — the series counterpart of
 * {@link VodDetailsSimilarService}, with the same two sources: TMDB
 * recommendations matched against this playlist's loaded catalog, and — in
 * Electron — the same recommendations matched across every OTHER imported
 * playlist, filtered against the first list so one show cannot appear twice.
 *
 * Component-provided: the cross-portal lookup is per-series and must die with
 * the page rather than leak into the next show.
 */
@Injectable()
export class SerialDetailsSimilarService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly sourceChoice = inject(SourceChoiceService);

    private selectedItem: Signal<XtreamSerieDetailsView | null> = signal(null);

    bind(bindings: {
        selectedItem: Signal<XtreamSerieDetailsView | null>;
    }): void {
        this.selectedItem = bindings.selectedItem;
    }

    /** False once this source stops answering: another copy takes over. */
    private readonly opensHere = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return !playlistId || this.sourceChoice.opensIn(playlistId);
    });

    readonly similarItems = computed<SimilarCatalogItem[]>(() => {
        const item = this.selectedItem();
        const recommendations = item?.info?.tmdb_recommendations;
        if (!recommendations?.length || !this.opensHere()) {
            return [];
        }
        return matchRecommendationsToCatalog(
            recommendations,
            this.xtreamStore.serialStreams(),
            { excludeId: Number(item?.series_id) }
        );
    });

    /** Recommendations found in the user's OTHER sources (Electron only). */
    private readonly inOtherSources = createSimilarInSources({
        type: 'series',
        recommendations: () => this.selectedItem()?.info?.tmdb_recommendations,
        excludePlaylistId: () => this.xtreamStore.currentPlaylist()?.id,
    });

    readonly similarInPortals = computed<CrossPortalSimilarItem[]>(() => {
        const localTitles = new Set(
            this.similarItems().map(
                (item) => normalizeTitleKeys(item.title).exact
            )
        );
        return this.inOtherSources().filter(
            (item) => !localTitles.has(normalizeTitleKeys(item.title).exact)
        );
    });
}
