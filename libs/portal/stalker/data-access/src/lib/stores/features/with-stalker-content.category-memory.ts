import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { StalkerCategoryItem } from '../../models';
import type { StalkerContentType } from '../stalker-store.contracts';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';

/** The category lists the portal last returned, by source and section. */
export const STALKER_CATEGORY_MEMORY_STORAGE_KEY =
    'iptvnator.stalkerCategoryLists';

/** Sources remembered at once; the one written longest ago goes first. */
const MAX_REMEMBERED_SOURCES = 20;

type RememberedLists = Record<
    string,
    Partial<Record<StalkerContentType, StalkerCategoryItem[]>>
>;

/**
 * The local copy stores titles with a category id but no category names,
 * so the rail of a portal that does not answer is drawn from the list the
 * portal gave last time. Only sections the copy can serve take part.
 */
function takesPart(
    runtime: StalkerContentRuntime,
    contentType: StalkerContentType,
    playlist: PlaylistMeta | undefined
): playlist is PlaylistMeta {
    return (
        runtime.localCatalog() === true &&
        (contentType === 'vod' || contentType === 'series') &&
        !!playlist?._id
    );
}

function read(): RememberedLists {
    try {
        const parsed: unknown = JSON.parse(
            localStorage.getItem(STALKER_CATEGORY_MEMORY_STORAGE_KEY) ?? '{}'
        );
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as RememberedLists)
            : {};
    } catch {
        return {};
    }
}

export function rememberStalkerCategories(
    runtime: StalkerContentRuntime,
    contentType: StalkerContentType,
    playlist: PlaylistMeta | undefined,
    categories: StalkerCategoryItem[]
): void {
    if (!takesPart(runtime, contentType, playlist) || !categories.length) {
        return;
    }
    try {
        const lists = read();
        const { [playlist._id]: known, ...others } = lists;
        const kept = Object.keys(others).slice(1 - MAX_REMEMBERED_SOURCES);
        const next: RememberedLists = {};
        for (const id of kept) next[id] = others[id];
        next[playlist._id] = { ...known, [contentType]: categories };
        localStorage.setItem(
            STALKER_CATEGORY_MEMORY_STORAGE_KEY,
            JSON.stringify(next)
        );
    } catch {
        // A full or unavailable storage only costs the offline rail.
    }
}

/** Whether the section has a finished local copy to serve its pages. */
async function hasFinishedCopy(
    playlistId: string,
    contentType: StalkerContentType
): Promise<boolean> {
    const state =
        typeof window !== 'undefined'
            ? window.electron?.dbGetStalkerCatalogState
            : undefined;
    if (typeof state !== 'function') return false;
    try {
        const types = (await state(playlistId)) ?? [];
        return types.some(
            (entry) => entry.type === contentType && !!entry.completedAt
        );
    } catch {
        return false;
    }
}

/**
 * The remembered list of a section, or nothing unless its copy is finished:
 * without one the category pages would fail too, and the portal's error is
 * the honest state to show.
 */
export async function rememberedStalkerCategories(
    runtime: StalkerContentRuntime,
    contentType: StalkerContentType,
    playlist: PlaylistMeta | undefined
): Promise<StalkerCategoryItem[]> {
    if (!takesPart(runtime, contentType, playlist)) return [];
    const list = read()[playlist._id]?.[contentType];
    if (!Array.isArray(list) || !list.length) return [];
    if (!(await hasFinishedCopy(playlist._id, contentType))) return [];
    return list.filter(
        (item): item is StalkerCategoryItem =>
            !!item &&
            typeof item.category_id === 'string' &&
            typeof item.category_name === 'string'
    );
}
