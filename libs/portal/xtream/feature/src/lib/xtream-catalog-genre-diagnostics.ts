import { effect, isDevMode, untracked } from '@angular/core';
import { summarizeCatalogGenres } from '@iptvnator/portal/shared/util';
import type { Logger } from '@iptvnator/portal/shared/util/logger';
import type { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';

type XtreamStoreInstance = InstanceType<typeof XtreamStore>;

/**
 * Logs, once per source and content type, how much of a movie or series
 * catalog carries provider genres and which genre names the bar could not
 * place, so new spellings can be added to the genre table (#2560).
 * Genre names only: no titles, addresses or credentials. Development builds
 * only: production silences `info` and should not pay for the scan.
 */
export function createCatalogGenreDiagnostics(
    store: XtreamStoreInstance,
    logger: Logger
): void {
    if (!isDevMode()) return;
    const reported = new Set<string>();
    effect(() => {
        const type = store.selectedContentType();
        const playlistId = store.currentPlaylist()?.id;
        if (type === 'live' || !playlistId || !store.selectedTypeContentReady())
            return;
        const key = `${playlistId}|${type}`;
        if (reported.has(key)) return;
        reported.add(key);
        untracked(() => {
            const summary = summarizeCatalogGenres(
                store.getVisibleContentByType()(type)
            );
            logger.info(`Catalog genres (${type})`, {
                items: summary.total,
                withGenreText: summary.withGenreText,
                mapped: summary.withGenre,
                genres: summary.facets.map((f) => `${f.key} ${f.count}`),
                unmapped: summary.unmapped.map((u) => `${u.name} ${u.count}`),
            });
        });
    });
}
