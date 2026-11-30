import {
    normalizeXtreamFavoriteIdentity,
    type ContentMetadataPatch,
    type XtreamVodMovieData,
} from '@iptvnator/shared/interfaces';
import { normalizeXtreamFavoriteReleaseYear } from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    IXtreamDataSource,
    XtreamContentItem,
} from './xtream-data-source.interface';

export interface NativeXtreamMovieIdentity {
    identity: ContentMetadataPatch;
    row?: Pick<XtreamContentItem, 'id' | 'release_year'>;
    corroboratingCatalogYear?: number;
}

type XtreamMovieIdentityFields = Pick<XtreamVodMovieData, 'stream_id'> & {
    tmdb_id?: unknown;
    tmdb?: unknown;
    release_year?: unknown;
    year?: unknown;
    releasedate?: unknown;
    releaseDate?: unknown;
};

/** Resolve the provider identity used for native collection writes and favorite status. */
export async function resolveNativeXtreamMovieIdentity(
    dataSource: IXtreamDataSource,
    playlistId: string,
    vodId: number,
    patch: ContentMetadataPatch,
    stream: XtreamMovieIdentityFields
): Promise<NativeXtreamMovieIdentity | null> {
    if (Number(stream.stream_id) !== vodId) return { identity: patch };
    const ids = [patch.tmdbId, stream.tmdb_id, stream.tmdb]
        .map((tmdbId) => normalizeXtreamFavoriteIdentity({ tmdbId }).tmdbId)
        .filter((tmdbId) => tmdbId !== undefined);
    const tmdbId = ids[0];
    if (!tmdbId) return { identity: patch };
    if (ids.some((id) => id !== tmdbId)) return null;

    const identity = { ...patch, tmdbId };
    const { releaseYear: detailYear } = identity;
    const altYears = new Set(
        [
            stream.release_year,
            stream.year,
            stream.releasedate,
            stream.releaseDate,
        ]
            .map(normalizeXtreamFavoriteReleaseYear)
            .filter((year): year is number => !!year && year !== detailYear)
    );
    if (!detailYear || !altYears.size) return { identity };

    const confirmedRow = async (releaseYear: number) => {
        const row = await dataSource.getContentByXtreamId(
            vodId,
            playlistId,
            'movie',
            { tmdbId, releaseYear }
        );
        if (
            row?.tmdb_id === tmdbId &&
            (row.release_year ?? row.catalog_release_year) === releaseYear
        )
            return { id: row.id, release_year: row.release_year };
        return undefined;
    };
    const primary = await confirmedRow(detailYear);
    if (primary) return { identity, row: primary };

    let row: NativeXtreamMovieIdentity['row'];
    for (const year of altYears) {
        const match = await confirmedRow(year);
        if (!match) continue;
        if (row) return null;
        row = match;
    }
    return row
        ? {
              identity: {
                  ...identity,
                  releaseYear: row.release_year ?? detailYear,
              },
              row,
              ...(row.release_year != null
                  ? { corroboratingCatalogYear: row.release_year }
                  : {}),
          }
        : { identity };
}
