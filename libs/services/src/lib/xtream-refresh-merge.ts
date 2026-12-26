import type {
    PlaylistMeta,
    XtreamContentType,
    XtreamStartupRefreshCondition,
} from '@iptvnator/shared/interfaces';
import { xtreamStartupRefreshCondition } from './xtream-catalog-commit.service';

/**
 * Kill switch: `off` makes a refresh delete the saved rows of a section and
 * import the provider's answer again, as before. Registered, remove by 0.29.
 */
const MERGE_KILL_SWITCH = 'iptvnator.xtreamRefreshMerge';

function mergesXtreamRefresh(): boolean {
    try {
        return localStorage.getItem(MERGE_KILL_SWITCH) !== 'off';
    } catch {
        return true;
    }
}

/**
 * What a refresh asks of the worker when it invalidates the saved catalog.
 * A manual refresh keeps the rows, so that the saves that follow write only
 * what the provider changed; the startup live refresh has its own contract
 * (retained category IDs, a superseding fence) and replaces them.
 */
export function xtreamCatalogInvalidation(
    playlist: PlaylistMeta,
    contentTypes: XtreamContentType[],
    startup: boolean
): {
    contentTypes: XtreamContentType[];
    startupCondition?: XtreamStartupRefreshCondition;
    retainRows: boolean;
} {
    return {
        contentTypes,
        startupCondition: startup
            ? xtreamStartupRefreshCondition(playlist)
            : undefined,
        retainRows: !startup && mergesXtreamRefresh(),
    };
}
