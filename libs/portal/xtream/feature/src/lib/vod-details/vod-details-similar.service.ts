import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    createSimilarInSources,
    SourceChoiceService,
} from '@iptvnator/portal/shared/data-access';
import type { CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import {
    normalizeTitleKeys,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';

/**
 * The "Similar" rail on the VOD details page.
 *
 * Two sources feed it: TMDB recommendations matched against the catalog this
 * playlist already loaded, and — in Electron — the same recommendations
 * matched across every OTHER imported playlist. The second list is filtered
 * against the first so one film does not appear twice under different portals.
 *
 * Component-provided: the cross-portal lookup is per-movie and its result must
 * die with the page rather than leak into the next film.
 */
@Injectable()
export class VodDetailsSimilarService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly sourceChoice = inject(SourceChoiceService);

    private vodInfo: Signal<XtreamVodInfo | null> = signal(null);
    private routeContentId: Signal<number> = signal(NaN);

    bind(bindings: {
        vodInfo: Signal<XtreamVodInfo | null>;
        routeContentId: Signal<number>;
    }): void {
        this.vodInfo = bindings.vodInfo;
        this.routeContentId = bindings.routeContentId;
    }

    /**
     * The catalog only when it belongs to the playlist on screen — otherwise
     * a rail would match against another portal's streams.
     */
    private readonly scopedVodStreams = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId &&
            this.xtreamStore.vodStreamsPlaylistId() === playlistId
            ? this.xtreamStore.vodStreams()
            : [];
    });

    /** False once this source stops answering: another copy takes over. */
    private readonly opensHere = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return !playlistId || this.sourceChoice.opensIn(playlistId);
    });

    /** TMDB recommendations matched against the loaded VOD catalog. */
    readonly similarItems = computed<SimilarCatalogItem[]>(() => {
        const info = this.vodInfo();
        if (!info?.tmdb_recommendations?.length || !this.opensHere()) {
            return [];
        }

        return matchRecommendationsToCatalog(
            info.tmdb_recommendations,
            this.scopedVodStreams(),
            { excludeId: this.routeContentId() }
        );
    });

    /** Recommendations found in the user's OTHER sources (Electron only). */
    private readonly inOtherSources = createSimilarInSources({
        type: 'movie',
        recommendations: () => this.vodInfo()?.tmdb_recommendations,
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
