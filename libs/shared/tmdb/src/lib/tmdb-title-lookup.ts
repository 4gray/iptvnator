import type { TmdbMediaType } from '@iptvnator/shared/interfaces';
import type { TmdbApiClient } from './tmdb-api-client';
import type {
    TmdbClientCache,
    TmdbClientRuntime,
} from './tmdb-client-contracts';
import {
    TMDB_MATCH_CACHE_TTL_MS,
    TMDB_NEGATIVE_MATCH_CACHE_TTL_MS,
    tmdbSearchLanguagesForTitle,
} from './tmdb-config';
import {
    buildSearchLookupKey,
    buildSearchTitleVariants,
    extractYear,
    pickAvailableConfidentMatch,
    type SearchTitleVariant,
} from './tmdb-matcher';
import type { TmdbEnrichmentQuery } from './tmdb.types';

interface TitleLookupDependencies {
    runtime: TmdbClientRuntime;
    api: TmdbApiClient;
    cache: TmdbClientCache;
    isRemoved: (id: number) => Promise<boolean>;
}

export async function resolveTmdbTitle(
    deps: TitleLookupDependencies,
    mediaType: TmdbMediaType,
    query: TmdbEnrichmentQuery,
    missingIds: readonly number[] = []
): Promise<number | null> {
    const variants = buildSearchTitleVariants(query.title, query.originalTitle);
    const year = query.year ?? extractYear(null, query.title);
    const appLanguage = deps.runtime.appLanguage();
    for (const variant of variants) {
        const languages = tmdbSearchLanguagesForTitle(
            variant.normalized,
            appLanguage
        );
        for (const language of languages) {
            const id = await resolveVariant(
                deps,
                mediaType,
                variant,
                year,
                language,
                missingIds
            );
            if (id !== null) return id;
        }
    }
    return null;
}

async function resolveVariant(
    { runtime, api, cache, isRemoved }: TitleLookupDependencies,
    mediaType: TmdbMediaType,
    variant: SearchTitleVariant,
    year: number | null,
    language: string,
    missingIds: readonly number[]
): Promise<number | null> {
    const lookupKey = buildSearchLookupKey(variant.query, year);
    const cached = await cache.get(mediaType, lookupKey, language);
    const cachedId = cached?.tmdbId ?? null;
    if (
        cachedId !== null &&
        cache.isFresh(cached, TMDB_MATCH_CACHE_TTL_MS) &&
        !missingIds.includes(cachedId) &&
        !(await isRemoved(cachedId))
    ) {
        return cachedId;
    }

    // A miss calculated before a confirmed deletion cannot answer a lookup
    // that excludes the deleted ID. Keep misses scoped to the exclusion set.
    const missKey = missingIds.length
        ? `${lookupKey}|without:${[...missingIds].sort((a, b) => a - b).join(',')}`
        : lookupKey;
    const miss =
        missKey === lookupKey
            ? cached
            : await cache.get(mediaType, missKey, language);
    if (
        miss?.tmdbId === null &&
        cache.isFresh(miss, TMDB_NEGATIVE_MATCH_CACHE_TTL_MS)
    ) {
        return null;
    }

    // Send the provider's spelling. The confidence gate handles year
    // tolerance and the normalized title after the wire search.
    const results =
        mediaType === 'movie'
            ? await api.searchMovie(
                  variant.query,
                  null,
                  language,
                  runtime.apiKey()
              )
            : await api.searchTv(
                  variant.query,
                  null,
                  language,
                  runtime.apiKey()
              );
    const match = await pickAvailableConfidentMatch(
        results,
        { title: variant.normalized, year },
        mediaType,
        missingIds,
        isRemoved
    );

    await cache.set({
        mediaType,
        lookupKey: match ? lookupKey : missKey,
        language,
        tmdbId: match?.id ?? null,
        payload: null,
    });
    return match?.id ?? null;
}
