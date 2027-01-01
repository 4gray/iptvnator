import type {
    PortalStatusType,
    XtreamCachedContentScope,
} from '@iptvnator/portal/xtream/data-access';

/**
 * Sections whose content comes from the imported catalog, so a cold load
 * of one has to initialize it first.
 *
 * The parameter is a raw URL segment, not a rail section: `actor` and
 * `discover` have no rail entry, yet both read the catalog to decide
 * whether a TMDB title is "In your library". Without initialization a
 * direct load of either answers "no" for everything the user owns —
 * a wrong claim rather than a missing one.
 */
export function isImportDrivenSection(section: string | null): boolean {
    return (
        section === 'vod' ||
        section === 'live' ||
        section === 'series' ||
        section === 'search' ||
        section === 'recently-added' ||
        section === 'actor' ||
        section === 'discover'
    );
}

export function toContentInitBlockReason(
    portalStatus: PortalStatusType
): 'expired' | 'inactive' | 'unavailable' | null {
    switch (portalStatus) {
        case 'expired':
        case 'inactive':
        case 'unavailable':
            return portalStatus;
        default:
            return null;
    }
}

export function toCachedContentScope(
    section: string | null
): XtreamCachedContentScope | null {
    switch (section) {
        case 'live':
        case 'vod':
        case 'series':
        case 'search':
        case 'recently-added':
            return section;
        // Neither reads one content type: both match TMDB titles against
        // the whole catalog, so they take the aggregate scope search uses.
        // Without it an expired or offline portal skips hydration and the
        // page answers "not in your library" from an empty catalog.
        case 'actor':
        case 'discover':
            return 'search';
        default:
            return null;
    }
}

export function toSectionType(
    section: string | null
): 'live' | 'vod' | 'series' | undefined {
    return section === 'live' || section === 'vod' || section === 'series'
        ? section
        : undefined;
}

/**
 * Temporary rollback kill switch: set
 * `localStorage['xtream-open:cached-first'] = 'off'` to read the saved
 * catalog only after the account check has answered, as before. Scheduled
 * for removal within two releases.
 */
export const XTREAM_CACHED_FIRST_KILL_SWITCH_KEY = 'xtream-open:cached-first';

export function isCachedFirstEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                XTREAM_CACHED_FIRST_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}
