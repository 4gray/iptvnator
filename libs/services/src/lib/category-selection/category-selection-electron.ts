import type { Injector } from '@angular/core';
import {
    isXtreamAccountPlaylist,
    isStalkerAccountPlaylist,
    type GlobalSearchResultSource,
    type GlobalSearchPaginationOptions,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import type {
    GlobalRecentlyAddedKind,
    GlobalRecentlyAddedPlaylistType,
} from '../database-electron.service';
import {
    categorySelectionClientFor,
    categorySelectionSearchPolicy,
    categorySelectionUsesServer,
    linkedCategorySelection,
    prepareCategoryHeadSelection,
    type CategorySelectionSearchTarget,
} from './category-selection.service';

const searchSections = (types: string[]) =>
    types.filter(
        (type): type is 'live' | 'movie' | 'series' =>
            type === 'live' || type === 'movie' || type === 'series'
    );

export function playlistSearchPolicy(
    injector: Injector,
    playlistId: string,
    types: string[]
) {
    return categorySelectionSearchPolicy(
        injector,
        searchSections(types).map((section) => ({
            sourceId: playlistId,
            provider: 'xtream',
            section,
        }))
    );
}

export async function globalCategorySearchPolicy(
    injector: Injector,
    readMetas: () => Promise<PlaylistMeta[]> | undefined,
    types: string[],
    sources?: GlobalSearchResultSource[]
) {
    if (!categorySelectionClientFor(injector)) return undefined;
    const metas = await readMetas();
    if (!metas) throw new Error('Category selection sources unavailable');
    const sections = searchSections(types);
    const targets: CategorySelectionSearchTarget[] = [];
    for (const meta of metas) {
        if (isStalkerAccountPlaylist(meta)) continue;
        const provider = isXtreamAccountPlaylist(meta) ? 'xtream' : 'm3u';
        // Match the worker's empty source list (all providers) and its live-only M3U index.
        if (sources?.length && !sources.includes(provider)) continue;
        if (provider === 'm3u' && !sections.includes('live')) continue;
        for (const section of provider === 'm3u'
            ? (['live'] as const)
            : sections)
            targets.push({ sourceId: meta._id, provider, section });
    }
    return categorySelectionSearchPolicy(injector, targets);
}

export async function getLinkedCategoryHead(
    injector: Injector,
    playlistId: string,
    type: 'movie' | 'series',
    limit: number,
    requireScope: () => void
) {
    const target = {
        sourceId: playlistId,
        provider: 'xtream' as const,
        section: type,
    };
    const policy = await prepareCategoryHeadSelection(injector, target);
    requireScope();
    if (!policy?.isCurrent()) return [];
    const selection = policy.snapshot;
    const rows =
        selection && categorySelectionUsesServer(selection)
            ? await window.electron.dbGetContentHead(
                  playlistId,
                  type,
                  limit,
                  selection
              )
            : await window.electron.dbGetContentHead(playlistId, type, limit);
    requireScope();
    if (!policy.isCurrent()) return [];
    return rows;
}

export async function getSelectedCategories(
    injector: Injector,
    playlistId: string,
    type: 'live' | 'movies' | 'series',
    assertCurrent: () => void
) {
    const selection = await linkedCategorySelection(injector, {
        sourceId: playlistId,
        provider: 'xtream',
        section: type === 'movies' ? 'movie' : type,
    });
    assertCurrent();
    return selection
        ? window.electron.dbGetCategories(playlistId, type, selection)
        : window.electron.dbGetCategories(playlistId, type);
}
export async function getSelectedContent(
    injector: Injector,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    assertCurrent: () => void
) {
    const selection = await linkedCategorySelection(injector, {
        sourceId: playlistId,
        provider: 'xtream',
        section: type,
    });
    assertCurrent();
    return selection
        ? window.electron.dbGetContent(playlistId, type, selection)
        : (await import('../xtream-content-read-join')).readXtreamContent(
              window.electron,
              playlistId,
              type
          );
}
export async function searchSelectedContent(
    injector: Injector,
    playlistId: string,
    searchTerm: string,
    types: string[],
    excludeHidden: boolean | undefined,
    assertCurrent: () => void
) {
    const policy = await playlistSearchPolicy(injector, playlistId, types);
    assertCurrent();
    return policy
        ? window.electron.dbSearchContent(
              playlistId,
              searchTerm,
              types,
              true,
              policy
          )
        : window.electron.dbSearchContent(
              playlistId,
              searchTerm,
              types,
              excludeHidden
          );
}
export async function globalSearchSelectedContent(
    injector: Injector,
    readMetas: () => Promise<PlaylistMeta[]> | undefined,
    searchTerm: string,
    types: string[],
    excludeHidden: boolean | undefined,
    sources: GlobalSearchResultSource[] | undefined,
    options: GlobalSearchPaginationOptions | undefined,
    assertCurrent: () => void
) {
    const policy = await globalCategorySearchPolicy(
        injector,
        readMetas,
        types,
        sources
    );
    assertCurrent();
    return window.electron.dbGlobalSearch(
        searchTerm,
        types,
        policy ? true : excludeHidden,
        sources,
        policy ? { ...options, ...policy } : options
    );
}

export async function getSelectedRecentlyAdded(
    injector: Injector,
    readMetas: () => Promise<PlaylistMeta[]> | undefined,
    kind: GlobalRecentlyAddedKind,
    limit: number,
    playlistType: GlobalRecentlyAddedPlaylistType | undefined,
    assertCurrent: () => void
) {
    const types =
        kind === 'all'
            ? ['movie', 'series']
            : [kind === 'vod' ? 'movie' : 'series'];
    const policy =
        !playlistType || playlistType === 'xtream'
            ? await globalCategorySearchPolicy(injector, readMetas, types, [
                  'xtream',
              ])
            : undefined;
    assertCurrent();
    return window.electron.dbGetGlobalRecentlyAdded(
        kind,
        limit,
        playlistType,
        ...(policy ? [policy] : [])
    );
}
