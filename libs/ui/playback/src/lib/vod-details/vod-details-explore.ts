import { computed, inject, type Signal } from '@angular/core';
import { Router } from '@angular/router';
import { SettingsStore, type TmdbMatchContext } from '@iptvnator/services';
import type { NormalizedVodMeta } from '@iptvnator/shared/interfaces';
import type { VodMoreMenuSection } from '@iptvnator/ui/components';
import {
    appendExploreMenuSection,
    buildExploreQueryParams,
} from './vod-details-presentation';

/**
 * Settings → Labs → Explore on a details page: the extra menu entry while the
 * lab is on, and the jump to `/workspace/explore` for this title.
 * Call in an injection context.
 */
export function injectVodExplore(host: {
    readonly tmdbMatch: Signal<TmdbMatchContext | null>;
    readonly normalizedMeta: Signal<NormalizedVodMeta>;
}) {
    const router = inject(Router);
    const settingsStore = inject(SettingsStore);
    // Optional call: hosts and tests may provide a partial store.
    const enabled = computed(() => settingsStore.labs?.()?.explore === true);
    return {
        enabled,
        withMenu: (sections: VodMoreMenuSection[]): VodMoreMenuSection[] =>
            appendExploreMenuSection(sections, enabled()),
        open: (): void => {
            const match = host.tmdbMatch();
            const meta = host.normalizedMeta();
            void router.navigate(['/workspace/explore'], {
                queryParams: buildExploreQueryParams({
                    tmdbId: match?.tmdbId ?? null,
                    mediaType:
                        match?.identity.mediaType === 'tv' ||
                        meta.tmdbMediaType === 'tv'
                            ? 'tv'
                            : 'movie',
                    title: meta.title,
                    year: meta.year,
                }),
            });
        },
    };
}
