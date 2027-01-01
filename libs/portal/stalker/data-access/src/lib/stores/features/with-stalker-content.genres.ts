import { patchState } from '@ngrx/signals';
import {
    type CatalogGenreKey,
    genreTextsNaming,
} from '@iptvnator/portal/shared/util';
import {
    ALL_CATEGORIES_WITHHELD,
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type PlaylistMeta,
    type StalkerCatalogGenreText,
} from '@iptvnator/shared/interfaces';
import type { StalkerContentParams } from './with-stalker-content.page';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';
import { stalkerCatalogSortBy } from './with-stalker-selection.feature';
import {
    type StalkerContentSignals,
    type StalkerGenreTexts,
    stalkerPlaylistKey,
    withheldStalkerCategoryIds,
} from './with-stalker-content.state';

type ListParams = Pick<
    StalkerContentParams,
    | 'contentType'
    | 'category'
    | 'search'
    | 'sortBy'
    | 'currentPlaylist'
    | 'visibilityKey'
>;

/** What a genre choice belongs to: it ends with the category. */
export function stalkerGenreScope(store: StalkerContentSignals): string {
    return genreScope({
        contentType: store.selectedContentType(),
        category: store.selectedCategoryId(),
        currentPlaylist: store.currentPlaylist(),
    });
}

function genreScope(
    params: Pick<ListParams, 'contentType' | 'category' | 'currentPlaylist'>
): string {
    return JSON.stringify([
        stalkerPlaylistKey(params.currentPlaylist),
        params.contentType,
        params.category,
    ]);
}

function genreListKey(params: ListParams): string {
    return JSON.stringify([
        genreScope(params),
        params.search,
        params.sortBy,
        params.visibilityKey,
    ]);
}

function currentGenreListKey(runtime: StalkerContentRuntime): string {
    const { store } = runtime;
    return genreListKey({
        contentType: store.selectedContentType(),
        category: store.selectedCategoryId(),
        search: store.searchPhrase(),
        sortBy: stalkerCatalogSortBy(store.contentSortMode()),
        currentPlaylist: store.currentPlaylist(),
        visibilityKey: runtime.visibilityKey(),
    });
}

/**
 * The genre texts of the list `params` describe, from the local copy, or
 * `null` when the copy cannot answer that list. Hidden and locked categories
 * are not counted.
 */
async function readGenreTexts(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: ListParams
): Promise<readonly StalkerCatalogGenreText[] | null> {
    const read =
        typeof window !== 'undefined'
            ? window.electron?.dbGetStalkerCatalogGenres
            : undefined;
    if (
        typeof read !== 'function' ||
        runtime.localCatalog() !== true ||
        (params.contentType !== 'vod' && params.contentType !== 'series') ||
        !playlist._id
    ) {
        return null;
    }
    const withheld = withheldStalkerCategoryIds(
        runtime.parentalLock,
        playlist,
        params.contentType
    );
    if (withheld === ALL_CATEGORIES_WITHHELD) return [];
    try {
        const texts = await read(playlist._id, {
            type: params.contentType,
            term: params.search,
            listing: {
                categoryId: params.category || '*',
                sortBy: params.sortBy === 'name' ? 'name' : 'added',
                excludeCategoryIds: [...withheld],
            },
        });
        return Array.isArray(texts) ? texts : null;
    } catch {
        // Without its genres the list itself still works.
        return null;
    }
}

/**
 * Publishes the genres of the list whose first page is on screen. Runs
 * after that page, so counting never holds it up; `fromCopy` is false when
 * the portal answered, whose pages cannot be counted.
 */
export async function publishGenreTexts(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: StalkerContentParams,
    fromCopy: boolean
): Promise<void> {
    const listKey = genreListKey(params);
    // Choosing a genre keeps the list, so its genres are known already.
    if (
        fromCopy &&
        params.genre &&
        runtime.store.genreTexts()?.listKey === listKey
    ) {
        return;
    }
    const texts = fromCopy
        ? await readGenreTexts(runtime, playlist, params)
        : null;
    // Later pages may have loaded meanwhile; another list may not.
    if (listKey !== currentGenreListKey(runtime)) return;
    patchState(runtime.store, {
        genreTexts: texts && { scope: genreScope(params), listKey, texts },
    });
}

/** The genre texts that name the chosen genre; `null`: the copy is gone. */
export async function chosenGenreTexts(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: StalkerContentParams & { genre: CatalogGenreKey },
    isCurrentRequest: () => boolean
): Promise<{ genreTexts: string[]; excludeCategoryIds: string[] } | null> {
    const listKey = genreListKey(params);
    const known: StalkerGenreTexts | null = runtime.store.genreTexts();
    let texts = known?.listKey === listKey ? known.texts : null;
    if (!texts) {
        // A new search inside the genre is another list with other texts.
        texts = await readGenreTexts(runtime, playlist, params);
        if (!texts) return null;
        if (isCurrentRequest()) {
            patchState(runtime.store, {
                genreTexts: { scope: genreScope(params), listKey, texts },
            });
        }
    }
    const withheld = withheldStalkerCategoryIds(
        runtime.parentalLock,
        playlist,
        params.contentType
    );
    return {
        genreTexts:
            withheld === ALL_CATEGORIES_WITHHELD
                ? []
                : genreTextsNaming(texts, params.genre),
        excludeCategoryIds: [...withheld],
    };
}

/**
 * The chosen genre while its category is on screen in an order the copy
 * stores; the provider's own order comes from the portal, unfiltered.
 */
export function activeStalkerGenre(
    store: StalkerContentSignals
): CatalogGenreKey | null {
    const choice = store.genreChoice();
    if (!choice || choice.scope !== stalkerGenreScope(store)) return null;
    return store.contentSortMode() === 'provider' &&
        store.selectedCategoryId() !== STALKER_CATALOG_NEW_CATEGORY_ID
        ? null
        : choice.genre;
}
