import { extractYear } from '@iptvnator/shared/interfaces';
import {
    ContentMetadataPatch,
    PortalActivityItem,
    TmdbMediaType,
    extractStalkerItemTmdbHints,
    normalizeContentMetadataPatch,
} from '@iptvnator/shared/interfaces';

/** Everything a dashboard TMDB lookup reads off an activity row */
export type DashboardTmdbLookupItem = Pick<
    PortalActivityItem,
    | 'title'
    | 'type'
    | 'stalker_item'
    | 'source'
    | 'tmdb_id'
    | 'release_year'
    | 'original_title'
>;

/**
 * One lookup attempt: a media type plus the query to run under it. The
 * TMDB id belongs to exactly one media type, so a second attempt under the
 * other one must drop it — `/movie/<tv id>` resolves to an unrelated film
 * whose details would then be rendered as this item's.
 */
export interface DashboardTmdbAttempt {
    readonly mediaType: TmdbMediaType;
    readonly title: string;
    readonly originalTitle?: string;
    readonly tmdbId?: number;
    readonly confirmedTmdbId?: number;
    readonly year: number | null;
}

/**
 * The identity an Xtream detail view recorded on this item's `content` row.
 *
 * Validated on read with the same normalizer the write path uses: rows
 * imported before these columns existed, and rows whose detail page has never
 * been opened, hold nulls and must come back as "no identity" rather than as
 * zeroes.
 */
function storedIdentity(
    item: DashboardTmdbLookupItem
): ContentMetadataPatch | null {
    return normalizeContentMetadataPatch({
        tmdbId: item.tmdb_id,
        releaseYear: item.release_year,
        originalTitle: item.original_title,
    });
}

/**
 * Ordered lookup attempts for one activity row. Both portal types carry the
 * facts of the detail view's own enrichment and lead with those — Stalker
 * inside its stored entry, Xtream on the `content` row the detail view
 * backfilled. A row whose detail page has never been opened has neither, and
 * falls back to the display title.
 *
 * The query is built to match what the detail view searched with, not just
 * what the card displays. A title alone is weaker identity than the detail
 * page had: without a year `pickConfidentMatch` falls back to requiring a
 * single exact title match, and a common title may match several films.
 * The resolver keys the row on the first search variant, which is the
 * original title whenever one is known.
 *
 * A `'movie'` verdict gets a second attempt under `'tv'`, because for a
 * Stalker row `'movie'` is what everything falls back to when nothing
 * says otherwise — an embedded-VOD ("vclub") series is a `'movie'`
 * activity row, and a lazily-loaded Ministra item can be stored before
 * its series marker is known. The retry drops the id (`/movie/<tv id>`
 * resolves to an unrelated film), so a wrong default costs one
 * negatively-cached search rather than another title's metadata.
 *
 * An Xtream row gets NO such retry: its type comes from the imported
 * catalog, which files movies and series separately, so `'movie'` there
 * is evidence rather than a default. Retrying would let a same-titled
 * show answer for a film — the mirror of the `'tv'` rule below.
 *
 * `'tv'` gets no such retry. It is only ever reached on positive
 * evidence — a series category, an `is_series` flag, or a non-empty
 * episode array — and retrying it as a movie would trade that evidence
 * for a same-title film: the gate cannot tell an adaptation sharing its
 * show's name and year from the show itself.
 */
export function buildDashboardTmdbAttempts(
    item: DashboardTmdbLookupItem,
    failedFavoritePosterUrl?: string
): DashboardTmdbAttempt[] {
    if (item.type !== 'movie' && item.type !== 'series') {
        return [];
    }

    const hints = item.stalker_item
        ? extractStalkerItemTmdbHints(
              item.stalker_item,
              item.type === 'series' ? 'series' : 'vod'
          )
        : null;
    const originalTitle =
        hints?.originalTitle === 'Unknown' ? undefined : hints?.originalTitle;
    const savedTitle = hints?.title ?? item.title;
    const title =
        hints && savedTitle === 'Unknown' ? (originalTitle ?? '') : savedTitle;
    const favorite = item.stalker_item?.favoriteArtwork;
    const borrowed =
        favorite?.url === failedFavoritePosterUrl &&
        favorite?.tmdbMatch?.mode === 'automatic'
            ? favorite.tmdbMatch
            : undefined;
    const confirmed =
        borrowed ??
        (hints?.confirmedTmdbId !== undefined
            ? { tmdbId: hints.confirmedTmdbId, mediaType: hints.mediaType }
            : undefined);
    if (confirmed) {
        const borrowedTitle =
            borrowed?.title === 'Unknown' ? undefined : borrowed?.title;
        const borrowedOriginal =
            borrowed?.originalTitle === 'Unknown'
                ? undefined
                : borrowed?.originalTitle;
        return [
            {
                mediaType: confirmed.mediaType,
                title: title || borrowedTitle || borrowedOriginal || '',
                originalTitle: originalTitle ?? borrowedOriginal,
                year: hints?.year ?? borrowed?.year ?? null,
                confirmedTmdbId: confirmed.tmdbId,
            },
        ];
    }
    // Sparse Stalker entries can carry the placeholder title "Unknown".
    if (!title && hints?.tmdbId === undefined) {
        return [];
    }

    const mediaType: TmdbMediaType =
        hints?.mediaType ?? (item.type === 'series' ? 'tv' : 'movie');
    // Only a `content` row can carry these, and only Xtream reaches that
    // table — so a row holding them is an Xtream row whose detail page has
    // been opened. Stalker states the same facts through `hints`, which wins
    // because it is the entry this very item was built from.
    const stored = hints ? null : storedIdentity(item);
    // Never `stored.releaseYear ?? extractYear(...)` alone: an absent column
    // means the PROVIDER stated no date, not that nobody looked, so the
    // title-derived fallback still has to run behind it.
    const year = hints?.year ?? stored?.releaseYear ?? extractYear(null, title);
    const primary: DashboardTmdbAttempt = {
        mediaType,
        title,
        originalTitle: originalTitle ?? stored?.originalTitle,
        tmdbId: hints?.tmdbId ?? stored?.tmdbId,
        year,
    };

    // The retry is for a `'movie'` that nothing confirmed. Two things
    // confirm one: the Xtream catalog, which files movies and series
    // apart, and a stored Stalker `tmdb_id`, which is never a provider
    // claim — its only source is a match this app already gated, under
    // this very media type. Retrying either would let a same-titled show
    // answer for a film.
    const confirmedMovie = item.source === 'xtream' || primary.tmdbId != null;
    return mediaType === 'movie' && !confirmedMovie
        ? [primary, { ...primary, mediaType: 'tv', tmdbId: undefined }]
        : [primary];
}

/**
 * Identity of the lookup for an item — memo keys, and the staleness guard
 * callers compare against while a request is in flight.
 *
 * The WHOLE attempt sequence is the identity, not just the primary one:
 * two rows can share a title, year and id yet differ in whether a `tv`
 * fallback follows, and callers cache results under this key. The hero's
 * root-level memo would otherwise hand a Stalker row's `tv` answer to an
 * Xtream movie, and `selectSeeds()` would collapse two seeds that do not
 * perform the same lookup.
 */
export function dashboardTmdbLookupKey(
    item: DashboardTmdbLookupItem,
    failedFavoritePosterUrl?: string
): string {
    const attempts = buildDashboardTmdbAttempts(item, failedFavoritePosterUrl);
    const [primary] = attempts;
    return primary
        ? [
              attempts.map((attempt) => attempt.mediaType).join('>'),
              primary.title,
              primary.originalTitle ?? '',
              primary.year ?? '',
              primary.tmdbId ?? '',
              primary.confirmedTmdbId ?? '',
          ].join('|')
        : `${item.type}:${item.title}`;
}
