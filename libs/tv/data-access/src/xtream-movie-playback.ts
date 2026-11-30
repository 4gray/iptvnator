import {
    resolveXtreamVodPlaybackSource,
    type XtreamClient,
} from '@iptvnator/portal/xtream/client';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import type { FavoriteSnapshot } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    confirmedXtreamMovieDates,
    confirmsXtreamFavoriteEvidence,
    confirmsXtreamFavoriteIdentity,
    confirmXtreamFavoriteDetails,
    rows,
    xtreamCatalogMovieHints,
    xtreamDetailHints,
    xtreamFavoriteIdentityConflicts,
    xtreamId,
    xtreamMediaFavoriteHints,
    type Media,
    type XtreamMovieDates,
} from '@iptvnator/tv/util';
import { FavoritesError } from './favorites-error';
import {
    checkXtreamFavoriteRows,
    validateXtreamFavoriteDetails,
    xtreamFavoriteIdentityConflict,
} from './xtream-favorite-media';

export function resolveXtreamMoviePlayback(
    client: XtreamClient,
    details: unknown
) {
    const source = resolveXtreamVodPlaybackSource(details as XtreamVodDetails);
    if (!source) return null;
    try {
        const url =
            source.directSource ??
            client.stream('movie', source.streamId, source.containerExtension);
        const canonical = new URL(url);
        canonical.hash = '';
        return {
            streamId: source.streamId,
            url,
            canonicalUrl: canonical.href,
            direct: source.directSource !== undefined,
        };
    } catch {
        return null;
    }
}

function xtreamFavoriteCatalogSource(
    client: XtreamClient,
    item: Media,
    catalog: Record<string, unknown>[],
    observed?: FavoriteSnapshot,
    dates?: XtreamMovieDates
) {
    const expectedId = Number(item.providerId);
    const matchesId = catalog.filter(
        (row) => Number(row.stream_id ?? row.id) === expectedId
    );
    if (!matchesId.length) return undefined;
    const expected = xtreamMediaFavoriteHints(item);
    const otherUrls = new Set<string>();
    let otherUsesStreamId = false;
    const candidates = matchesId.filter((row) => {
        const actual = xtreamCatalogMovieHints(row);
        if (
            !expected.tmdbId ||
            !actual.tmdbId ||
            actual.tmdbId === expected.tmdbId
        )
            return true;
        const playback = resolveXtreamMoviePlayback(client, {
            movie_data: row,
        });
        if (playback) otherUrls.add(playback.canonicalUrl);
        otherUsesStreamId ||= !playback?.direct;
        return false;
    });
    const collision = candidates.length !== matchesId.length;
    const ambiguousStreamId =
        collision && (otherUsesStreamId || observed !== undefined);
    checkXtreamFavoriteRows(item, candidates, observed, dates);
    let confirmsDetails = false;
    let selected: ReturnType<typeof resolveXtreamMoviePlayback> = null;
    let selectedObserved = false;
    for (const row of candidates) {
        const actual = xtreamCatalogMovieHints(row, dates);
        confirmsDetails ||= confirmsXtreamFavoriteEvidence(
            expected,
            actual,
            observed
        );
        if (!confirmsXtreamFavoriteIdentity(expected, actual)) continue;
        const source = resolveXtreamMoviePlayback(client, { movie_data: row });
        if (
            !source ||
            (!source.direct && ambiguousStreamId) ||
            otherUrls.has(source.canonicalUrl)
        )
            continue;
        const confirmsObserved = confirmsXtreamFavoriteIdentity(
            observed,
            actual
        );
        if (!selected || (confirmsObserved && !selectedObserved)) {
            selected = source;
            selectedObserved = confirmsObserved;
        }
    }
    const source = selectedObserved ? selected : null;
    if (collision && !source) throw xtreamFavoriteIdentityConflict();
    return { source, confirmsDetails: !collision && confirmsDetails };
}

export async function savedXtreamMovieSource(
    item: Media,
    signal: AbortSignal,
    client: XtreamClient,
    catalogs: ReadonlyMap<string, Record<string, unknown>[]>,
    verified: WeakSet<object>,
    revoked: Set<string>,
    loadDetails: () => Promise<Record<string, unknown>>
) {
    const id = xtreamId(item.providerId) ?? item.providerId;
    const check = <T>(verify: () => T) => {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        try {
            return verify();
        } catch (failure) {
            if (
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            )
                revoked.add(id);
            throw failure;
        }
    };
    const details = await loadDetails().catch((failure: unknown) => {
        if (signal.aborted) throw failure;
        return undefined;
    });
    const currentMatches =
        !details || check(() => validateXtreamFavoriteDetails(item, details));
    if (!currentMatches) revoked.add(id);
    const fresh =
        details && currentMatches
            ? resolveXtreamMoviePlayback(client, details)
            : null;
    if (fresh && details && confirmXtreamFavoriteDetails(item, details))
        return fresh;

    const cached = rows([item.raw.details])[0];
    const loaded =
        !revoked.has(id) &&
        cached &&
        verified.has(cached) &&
        validateXtreamFavoriteDetails(item, cached)
            ? resolveXtreamMoviePlayback(client, cached)
            : null;
    const archived =
        !revoked.has(id) && item.raw.localFavoriteHints
            ? archivedXtreamMovieSource(client, item)
            : undefined;
    const catalog = await client
        .request('get_vod_streams', {}, signal)
        .catch((failure: unknown) => {
            if (signal.aborted || (!loaded && !archived)) throw failure;
            return undefined;
        });
    const detailHints =
        details && currentMatches ? xtreamDetailHints(details) : undefined;
    const dates = details
        ? currentMatches
            ? confirmedXtreamMovieDates(item, details)
            : undefined
        : archived?.dates;
    if (detailHints && dates) detailHints.releaseYear = dates.releaseYear;
    const observed =
        fresh || detailHints?.tmdbId || detailHints?.releaseYear
            ? detailHints
            : undefined;
    const selected = check(() =>
        xtreamFavoriteCatalogSource(
            client,
            item,
            rows(catalog),
            observed,
            dates
        )
    );
    if (fresh && selected?.confirmsDetails) return fresh;
    if (selected?.source) return selected.source;
    if (selected || fresh || loaded || archived)
        check(() =>
            xtreamFavoriteCatalogSource(
                client,
                item,
                catalogs.get('vod') ?? [],
                observed,
                dates
            )
        );
    return revoked.has(id) ? null : (loaded ?? archived?.source);
}

function archivedXtreamMovieSource(client: XtreamClient, item: Media) {
    const [stored] = rows([item.raw.localFavoriteDetails]);
    const dates = confirmedXtreamMovieDates(item, stored);
    for (const details of rows([stored, { movie_data: item.raw }])) {
        const source = resolveXtreamMoviePlayback(client, details);
        if (!source || source.streamId !== Number(item.providerId)) continue;
        try {
            const evidence =
                details.movie_data === item.raw &&
                stored &&
                dates &&
                !xtreamFavoriteIdentityConflicts(
                    dates,
                    xtreamCatalogMovieHints(item.raw, dates)
                )
                    ? stored
                    : details;
            if (validateXtreamFavoriteDetails(item, evidence))
                return { source, dates };
        } catch (failure) {
            if (!(
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            ))
                throw failure;
        }
    }
    return null;
}
