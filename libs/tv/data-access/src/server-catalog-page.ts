import {
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import { text, type Kind } from '@iptvnator/tv/util';

export function validPage(
    value: unknown,
    kind: Exclude<Kind, 'episode'>,
    page: number
): value is XtreamCataloguePage {
    const result = value as XtreamCataloguePage;
    const fields = new Set([
        'stream_id',
        'id',
        'series_id',
        'container_extension',
        'name',
        'title',
        'o_name',
        'original_name',
        'added',
        'last_modified',
        'category_id',
        'year',
        'releaseDate',
        'releasedate',
        'tmdb_id',
        'genre',
        'genres_str',
        'country',
        'stream_icon',
        'cover',
        'backdrop_path',
    ]);
    return (
        !!result &&
        Array.isArray(result.items) &&
        result.items.length <= XTREAM_CATALOGUE_PAGE_SIZE &&
        Number.isSafeInteger(result.total) &&
        result.total >= 0 &&
        result.page === page &&
        result.limit === XTREAM_CATALOGUE_PAGE_SIZE &&
        Number.isSafeInteger(result.revision) &&
        result.revision > 0 &&
        Array.isArray(result.categories) &&
        result.categories.length <= 10000 &&
        result.categories.every(
            (row) =>
                row &&
                typeof row.id === 'string' &&
                typeof row.name === 'string'
        ) &&
        result.items.every(
            (row) =>
                row &&
                typeof row === 'object' &&
                !Array.isArray(row) &&
                !!text(
                    kind === 'series'
                        ? row.series_id
                        : (row.stream_id ?? row.id)
                ) &&
                !!text(row.name ?? row.title) &&
                Object.entries(row).every(
                    ([key, value]) =>
                        fields.has(key) &&
                        ((typeof value === 'number' &&
                            Number.isFinite(value)) ||
                            (typeof value === 'string' && value.length <= 2048))
                )
        )
    );
}
