import type { TmdbMediaType } from '@iptvnator/shared/interfaces';
import type { TmdbIdResolver } from './tmdb-id-resolver';
import type { TmdbDetails, TmdbEnrichmentQuery } from './tmdb.types';

export async function resolveTmdbSearchDetails(
    resolver: TmdbIdResolver,
    mediaType: TmdbMediaType,
    query: TmdbEnrichmentQuery,
    getDetails: (id: number) => Promise<TmdbDetails | null>,
    isNotFound: (error: unknown) => boolean,
    missingId?: number
): Promise<TmdbDetails | null> {
    const missingIds = missingId === undefined ? [] : [missingId];
    for (let attempt = 0; attempt < 2; attempt++) {
        const id = await resolver.resolveBySearch(
            mediaType,
            query,
            missingIds.length ? missingIds : undefined
        );
        if (id === null) return null;
        try {
            return await getDetails(id);
        } catch (error) {
            if (!isNotFound(error)) throw error;
            await resolver.rememberBadProviderId(mediaType, id);
            missingIds.push(id);
        }
    }
    return null;
}
