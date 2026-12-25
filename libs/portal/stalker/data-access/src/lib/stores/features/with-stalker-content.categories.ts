import { patchState } from '@ngrx/signals';
import {
    isStalkerAuthFailureResponse,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { StalkerCategoryItem } from '../../models';
import { StalkerContentTypes } from '../../stalker-content-types';
import { StalkerContentType } from '../stalker-store.contracts';
import { executeStalkerRequest } from '../utils';
import {
    rememberedStalkerCategories,
    rememberStalkerCategories,
} from './with-stalker-content.category-memory';
import { StalkerContentRuntime } from './with-stalker-content.runtime';
import {
    buildCategoryPatch,
    fallbackRadioCategories,
    getCategoriesByType,
    prependAllCategory,
    StalkerCategoryResponse,
    stalkerPlaylistKey,
} from './with-stalker-content.state';

export interface StalkerCategoryParams {
    contentType: StalkerContentType;
    currentPlaylist: PlaylistMeta | undefined;
}

export function stalkerCategoryParams(
    runtime: StalkerContentRuntime
): StalkerCategoryParams {
    return {
        contentType: runtime.store.selectedContentType(),
        currentPlaylist: runtime.store.currentPlaylist(),
    };
}

/** The category resource loader: cached genres, else the portal's list. */
export async function loadStalkerCategories(
    runtime: StalkerContentRuntime,
    params: StalkerCategoryParams,
    abortSignal: AbortSignal
): Promise<StalkerCategoryItem[]> {
    const { store } = runtime;
    const playlistKey = stalkerPlaylistKey(params.currentPlaylist);
    if (store.categoryPlaylistKey() !== playlistKey) {
        patchState(store, {
            categoryPlaylistKey: playlistKey,
            vodCategories: [],
            seriesCategories: [],
            itvCategories: [],
            radioCategories: [],
            categoryError: null,
        });
    }
    const isCurrent = () =>
        !abortSignal.aborted &&
        stalkerPlaylistKey(store.currentPlaylist()) === playlistKey;
    if (!params.currentPlaylist) {
        patchState(store, { categoryError: null });
        return [];
    }

    const cachedCategories = getCategoriesByType(
        store,
        params.contentType,
        playlistKey
    );
    const section = JSON.stringify([playlistKey, params.contentType]);
    if (
        cachedCategories.length > 0 &&
        !runtime.rememberedCategorySections.has(section)
    ) {
        patchState(store, { categoryError: null });
        return cachedCategories;
    }

    try {
        const response = await executeStalkerRequest<StalkerCategoryResponse>(
            runtime.requestDeps,
            params.currentPlaylist,
            {
                action: StalkerContentTypes[params.contentType]
                    .getCategoryAction,
                type: params.contentType,
            }
        );

        if (!isCurrent()) return [];
        const categoryItems = categoryItemsOf(response);
        if (!Array.isArray(categoryItems)) {
            runtime.logger.warn('Invalid categories response', response);
            return failCategories(
                runtime,
                params,
                new Error('Invalid categories response'),
                isCurrent
            );
        }

        const normalizedCategories = categoryItems.map(
            (item): StalkerCategoryItem => ({
                category_name: item.title ?? '',
                category_id: String(item.id),
                censored: item.censored === 1 || item.censored === '1',
            })
        );
        const categories = prependAllCategory(
            params.contentType,
            params.contentType === 'radio' && normalizedCategories.length === 0
                ? fallbackRadioCategories()
                : normalizedCategories
        );

        patchState(store, {
            ...buildCategoryPatch(params.contentType, categories),
            categoryError: null,
        });
        runtime.rememberedCategorySections.delete(section);
        rememberStalkerCategories(
            runtime,
            params.contentType,
            params.currentPlaylist,
            categories
        );

        return categories;
    } catch (error) {
        if (!isCurrent()) return [];
        runtime.logger.warn('Error loading categories', {
            contentType: params.contentType,
            error,
        });
        return failCategories(runtime, params, error, isCurrent);
    }
}

/** The genre rows of a response, wrapped in `js.data` or bare in `js`. */
function categoryItemsOf(response: StalkerCategoryResponse | undefined) {
    const { js, error: responseError } = response ?? {};
    if (
        js &&
        !Array.isArray(js) &&
        !responseError &&
        !js.error &&
        !isStalkerAuthFailureResponse(response)
    ) {
        return js.data;
    }
    return js;
}

/**
 * Radio falls back to its every-item genre. Movies and series fall back to
 * the list the portal gave last time, so a local copy stays browsable while
 * the portal is away. Other sections show the error.
 */
async function failCategories(
    runtime: StalkerContentRuntime,
    params: StalkerCategoryParams,
    error: unknown,
    isCurrent: () => boolean
): Promise<StalkerCategoryItem[]> {
    const { contentType } = params;
    const remembered = await rememberedStalkerCategories(
        runtime,
        contentType,
        params.currentPlaylist
    );
    if (!isCurrent()) return [];
    if (remembered.length > 0) {
        // The rail and the pages read the category slice. The section is
        // marked so the next load asks the portal again instead of taking
        // this list for the portal's.
        runtime.rememberedCategorySections.add(
            JSON.stringify([
                stalkerPlaylistKey(params.currentPlaylist),
                contentType,
            ])
        );
        patchState(runtime.store, {
            ...buildCategoryPatch(contentType, remembered),
            categoryError: null,
        });
        return remembered;
    }
    if (contentType === 'radio') {
        const fallback = fallbackRadioCategories();
        patchState(runtime.store, {
            radioCategories: fallback,
            categoryError: null,
        });
        return fallback;
    }
    patchState(runtime.store, {
        ...buildCategoryPatch(contentType, []),
        categoryError: error,
    });
    return [];
}
