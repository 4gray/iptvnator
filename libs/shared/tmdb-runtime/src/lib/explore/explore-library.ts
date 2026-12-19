import {
    type CatalogTitleMatch,
    normalizeTitleKeys,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';
import type { ExploreNode } from './explore-graph';

export type ExploreSourceType = 'xtream' | 'stalker' | 'm3u';

/**
 * A movie or series the app already knows the user has, from watch history
 * or favorites of any source type. It is how Stalker and M3U titles (whose
 * catalogs are not stored locally) become "in your library".
 */
export interface ExploreKnownTitle {
    /** The collection item's uid; the route opens the item by it. */
    readonly uid: string;
    readonly sourceType: ExploreSourceType;
    readonly type: 'movie' | 'series';
    readonly title: string;
    readonly playlistId: string;
    readonly playlistName: string;
    readonly imageUrl: string | null;
    readonly year: number | null;
    /** ISO time of the last watch; absent for favorites. */
    readonly viewedAt?: string;
}

/** Where the user has a title: an Xtream catalog row or a known item. */
export interface ExploreLibraryMatch {
    readonly sourceType: ExploreSourceType;
    readonly playlistId: string;
    readonly playlistName: string;
    readonly catalog: CatalogTitleMatch | null;
    readonly knownUid: string | null;
}

/** Node key → where the user has it, for titles the user has. */
export type ExploreAvailability = ReadonlyMap<string, ExploreLibraryMatch>;

/**
 * "Because you watched": a watched title to start exploring from. It
 * carries no TMDB id on purpose: ids stored with history are unvetted, so
 * Explore resolves the title through the usual matcher.
 */
export interface ExploreStartPoint {
    readonly key: string;
    readonly kind: 'movie' | 'tv';
    readonly title: string;
    readonly year: number | null;
    readonly imageUrl: string | null;
    readonly sourceName: string;
}

export function catalogLibraryMatch(
    catalog: CatalogTitleMatch
): ExploreLibraryMatch {
    return {
        sourceType: 'xtream',
        playlistId: catalog.playlistId,
        playlistName: catalog.playlistName,
        catalog,
        knownUid: null,
    };
}

type KnownIndex = ReadonlyMap<
    string,
    readonly { known: ExploreKnownTitle; trailingYear: number | null }[]
>;

/** Known titles by `type:normalizedTitle`, exact and year-stripped. */
export function indexKnownTitles(
    known: readonly ExploreKnownTitle[]
): KnownIndex {
    const index = new Map<
        string,
        { known: ExploreKnownTitle; trailingYear: number | null }[]
    >();
    const add = (
        key: string,
        known: ExploreKnownTitle,
        year: number | null
    ) => {
        const rows = index.get(key);
        if (rows) rows.push({ known, trailingYear: year });
        else index.set(key, [{ known, trailingYear: year }]);
    };
    for (const item of known) {
        const keys = normalizeTitleKeys(item.title);
        if (!keys.exact) continue;
        add(`${item.type}:${keys.exact}`, item, null);
        if (keys.base && keys.base !== keys.exact)
            add(`${item.type}:${keys.base}`, item, keys.trailingYear);
    }
    return index;
}

/**
 * The known title a node is, or null. Same two tiers as the catalog
 * matcher: the whole normalized title, or a provider title whose stripped
 * year agrees with the node's ("Dune 2021" for Dune, 2021).
 */
export function pickKnownTitle(
    node: Pick<ExploreNode, 'kind' | 'title' | 'originalTitle' | 'year'>,
    index: KnownIndex
): ExploreKnownTitle | null {
    if (node.kind === 'person') return null;
    const type = node.kind === 'movie' ? 'movie' : 'series';
    for (const title of [node.title, node.originalTitle]) {
        const key = title ? normalizeTitleKeys(title).exact : '';
        if (!key) continue;
        const row = (index.get(`${type}:${key}`) ?? []).find(
            ({ known, trailingYear }) =>
                titleYearsCompatible(node.year, trailingYear ?? known.year)
        );
        if (row) return row.known;
    }
    return null;
}

/** Provider tags of adult VOD ("[XXX] …", "Erotic", "18+"). */
const ADULT_TITLE =
    /(^|[^\p{L}\p{N}])(xxx|porn\w*|adult|erotic\w*|18\+)(?=$|[^\p{L}\p{N}])|эрот|порн|для взрослых/iu;

export function isExploreAdultTitle(title: string): boolean {
    return ADULT_TITLE.test(title);
}

/** Watched titles, most recent first, one per title; adult VOD skipped. */
export function exploreStartPoints(
    known: readonly ExploreKnownTitle[],
    limit = 12
): ExploreStartPoint[] {
    const seen = new Set<string>();
    const points: ExploreStartPoint[] = [];
    const watched = known
        .filter((item) => !!item.viewedAt)
        .sort((a, b) => (b.viewedAt ?? '').localeCompare(a.viewedAt ?? ''));
    for (const item of watched) {
        const key = `${item.type}:${normalizeTitleKeys(item.title).base}`;
        if (
            seen.has(key) ||
            !item.title.trim() ||
            isExploreAdultTitle(item.title)
        )
            continue;
        seen.add(key);
        points.push({
            key: item.uid,
            kind: item.type === 'movie' ? 'movie' : 'tv',
            title: item.title.trim(),
            year: item.year,
            imageUrl: item.imageUrl,
            sourceName: item.playlistName,
        });
        if (points.length === limit) break;
    }
    return points;
}
