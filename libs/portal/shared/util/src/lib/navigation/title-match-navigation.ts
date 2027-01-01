import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    buildStalkerDetailNavigationTarget,
    type WorkspaceNavigationTarget,
} from './workspace-portal-navigation';

/**
 * Where a catalog title match opens: the item's own route in an Xtream
 * source, or the catalog of a Stalker source with the row handed over in
 * history state. Back from there returns to `returnTo`.
 */
export function titleMatchNavigation(
    match: CatalogTitleMatch,
    returnTo: string
): WorkspaceNavigationTarget {
    if (match.stalker) {
        return buildStalkerDetailNavigationTarget({
            playlistId: match.playlistId,
            type: match.stalker.section === 'vod' ? 'movie' : 'series',
            categoryId: match.stalker.categoryId,
            item: match.stalker.item,
            returnTo,
        });
    }
    return {
        link: [
            '/workspace/xtreams',
            match.playlistId,
            match.type === 'movie' ? 'vod' : 'series',
            String(match.categoryId),
            String(match.xtreamId),
        ],
    };
}
