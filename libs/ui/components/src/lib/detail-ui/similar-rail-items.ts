import { catalogTitleMatchKey } from '@iptvnator/services/catalog-title-match';
import { type CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import type { SimilarRailItem } from './similar-rail.component';

const railKey = (item: CrossPortalSimilarItem) =>
    `x${catalogTitleMatchKey(item.match)}`;

/** Rail cards for recommendations that open in another source. */
export function otherSourceRailItems(
    items: readonly CrossPortalSimilarItem[]
): SimilarRailItem[] {
    return items.map((item) => ({
        key: railKey(item),
        title: item.title,
        posterUrl: item.posterUrl,
        year: item.year,
        source: item.match.playlistName,
    }));
}

/** The match behind such a card, or undefined for a card of another kind. */
export function findOtherSourceItem(
    items: readonly CrossPortalSimilarItem[],
    key: string
): CrossPortalSimilarItem | undefined {
    return items.find((item) => railKey(item) === key);
}
