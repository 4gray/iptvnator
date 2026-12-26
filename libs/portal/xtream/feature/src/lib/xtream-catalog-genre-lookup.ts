import { computed, effect, inject, untracked } from '@angular/core';
import type { CatalogGenreLookup } from '@iptvnator/portal/shared/util';
import {
    XtreamMovieGenresService,
    type XtreamStore,
} from '@iptvnator/portal/xtream/data-access/store';

type XtreamStoreInstance = InstanceType<typeof XtreamStore>;

/** Opening a category looks up this many movies on its own, about 3 min. */
const MAX_AUTOMATIC_MOVIES = 1000;
/** The pace of `XtreamMovieGenresService`, for the estimate on the button. */
const MOVIES_PER_MINUTE = 300;

/**
 * Drives the movie genre lookup of the lab `movieGenres` from the open
 * catalog: an ordinary category is looked up when it opens, a large one and
 * "All" wait for the button in the genre bar.
 */
export function createXtreamCatalogGenreLookup(store: XtreamStoreInstance) {
    const genres = inject(XtreamMovieGenresService);
    const playlistId = computed(() => store.currentPlaylist()?.id ?? null);
    const isMovieList = computed(
        () =>
            genres.isEnabled() &&
            store.selectedContentType() === 'vod' &&
            store.selectedTypeContentReady()
    );

    // A refresh replaces the list, and with it the ids that are saved.
    effect(() => {
        const id = playlistId();
        if (!isMovieList() || !id) return;
        store.vodStreams();
        untracked(() => void genres.load(id));
    });

    const isLoaded = computed(
        () => isMovieList() && genres.loaded()?.playlistId === playlistId()
    );
    const missing = computed(() => {
        if (!isLoaded()) return [];
        const categoryId = store.selectedCategoryId();
        const movies = store.getVisibleContentByType()('vod');
        return genres.missingIds(
            (categoryId === null
                ? movies
                : movies.filter(
                      (movie) => Number(movie.category_id) === categoryId
                  )
            ).map((movie) => Number(movie.xtream_id))
        );
    });

    effect(() => {
        if (!isLoaded()) return;
        // Every category that opens, and the open one after a refresh.
        genres.loaded();
        store.selectedCategoryId();
        untracked(() => {
            const ids = missing();
            if (ids.length > 0 && ids.length <= MAX_AUTOMATIC_MOVIES)
                genres.start(ids);
        });
    });

    return {
        state: computed<CatalogGenreLookup | null>(() => {
            if (!isLoaded()) return null;
            const { state, done, total } = genres.progress();
            if (state !== 'idle') return { state, done, total, minutes: 0 };
            const count = missing().length;
            if (count > 0) {
                return {
                    state: 'offer',
                    done: 0,
                    total: count,
                    minutes: Math.ceil(count / MOVIES_PER_MINUTE),
                };
            }
            return genres.needsRefresh()
                ? { state: 'refresh', done: 0, total: 0, minutes: 0 }
                : null;
        }),
        start: () => genres.start(missing()),
        stop: () => genres.stop(),
    };
}
