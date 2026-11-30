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

export type NativeXtreamFavoriteLookup = (
    dataSource: IXtreamDataSource,
    playlistId: string
) => Promise<XtreamContentItem | null>;

/** Look up a native movie using alternate dates supplied for its exact stream. */
export async function findNativeXtreamFavorite(
    dataSource: IXtreamDataSource,
    playlistId: string,
    vodId: string | number,
    identity: ContentMetadataPatch | undefined,
    stream:
        | (Pick<XtreamVodMovieData, 'stream_id'> & {
              tmdb_id?: unknown;
              tmdb?: unknown;
              release_year?: unknown;
              year?: unknown;
              releasedate?: unknown;
              releaseDate?: unknown;
          })
        | undefined
): Promise<XtreamContentItem | null> {
    const id = Number(vodId);
    const { tmdbId, releaseYear: detailYear } = identity ?? {};
    if (
        !tmdbId ||
        !detailYear ||
        !stream ||
        Number(stream.stream_id) !== id ||
        [stream.tmdb_id, stream.tmdb].some((value) => {
            const candidate = normalizeXtreamFavoriteIdentity({
                tmdbId: value,
            }).tmdbId;
            return candidate !== undefined && candidate !== tmdbId;
        })
    )
        return null;

    const years = new Set(
        [
            stream.release_year,
            stream.year,
            stream.releasedate,
            stream.releaseDate,
        ].map(normalizeXtreamFavoriteReleaseYear)
    );
    let result: XtreamContentItem | null = null;
    for (const releaseYear of years) {
        if (!releaseYear || releaseYear === detailYear) continue;
        const match = await dataSource.getContentByXtreamId(
            id,
            playlistId,
            'movie',
            { tmdbId, releaseYear }
        );
        if (
            match?.tmdb_id !== tmdbId ||
            (match.release_year ?? match.catalog_release_year) !== releaseYear
        )
            continue;
        if (result) return null;
        result = match;
    }
    return result;
}
