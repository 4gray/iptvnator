import { StalkerPagedCatalog } from '@iptvnator/portal/stalker/client';
import {
    favoriteReferenceKey,
    stalkerFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { Media } from '@iptvnator/tv/util';

/** Received favorites contain display metadata, never another device's commands. */
export async function hydrateStalkerFavorite(
    item: Media,
    request: (
        params: Record<string, string | number>,
        signal: AbortSignal
    ) => Promise<unknown>,
    signal: AbortSignal
): Promise<Media> {
    if (!item.raw.sharedFavorite) return item;
    const reference = stalkerFavoriteReference(item.raw as never);
    if (!reference) throw new Error('Invalid shared favorite.');
    const type = String(item.raw.favoriteContentType);
    const key = favoriteReferenceKey(reference);
    const catalog = new StalkerPagedCatalog(request);
    const referenceKey = (raw: Record<string, unknown>) => {
        const candidate = stalkerFavoriteReference({
            ...raw,
            favoriteContentType: type,
        } as never);
        return candidate ? favoriteReferenceKey(candidate) : null;
    };
    // Use the saved title only to narrow requests; matching always uses typed ID.
    for (const search of item.title ? [item.title, ''] : ['']) {
        const seenPages = new Set<string>();
        for (let page = 0; ; page++) {
            const result = await catalog.load(
                { type, category: '*', genre: '*', search },
                page,
                signal
            );
            if (signal.aborted) throw new Error('Cancelled');
            const signature = JSON.stringify(result.data.map(referenceKey));
            if (seenPages.has(signature)) break;
            seenPages.add(signature);
            const matches = result.data.filter(
                (raw) => referenceKey(raw) === key
            );
            if (matches.length > 1)
                throw new Error('Shared favorite is ambiguous.');
            if (matches.length)
                return {
                    ...item,
                    raw: {
                        ...matches[0],
                        origin: type,
                        favoriteContentType: type,
                    },
                };
            if (
                !result.data.length ||
                (result.totalKnown &&
                    (page + 1) * result.pageSize >= result.total)
            )
                break;
        }
    }
    throw new Error('Shared favorite is not available in this source.');
}
