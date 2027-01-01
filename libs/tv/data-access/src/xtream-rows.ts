type Row = Record<string, unknown>;

/**
 * Every field the TV reads from an Xtream list row. Providers also send
 * ratings, cast, trailers and plot text the TV never shows from a list (a
 * title's details bring its plot), and keeping them made a large provider's
 * three lists outgrow a TV's storage: 135 MB of rows for 304,000 titles.
 */
const LIST_FIELDS = [
    // Identity and playback without details
    'stream_id',
    'id',
    'series_id',
    'container_extension',
    'direct_source',
    // Titles, search, sorting and metadata lookups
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
    // Artwork and detail chips before details arrive
    'stream_icon',
    'cover',
    'backdrop_path',
    'genre',
    'genres_str',
    'country',
] as const;

const own = Object.prototype.hasOwnProperty;

/**
 * Keeps only {@link LIST_FIELDS} of each row, replacing the rows in place so
 * each original can be freed as the next is copied. A list of backdrops keeps
 * the first, the only one a list shows.
 */
export function slimXtreamRows(rows: Row[]) {
    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const slim: Row = {};
        for (const field of LIST_FIELDS) {
            if (!own.call(row, field)) continue;
            const value = row[field];
            if (field !== 'backdrop_path' || !Array.isArray(value))
                slim[field] = value;
            else if (value[0] !== undefined) slim[field] = value[0];
        }
        rows[index] = slim;
    }
    return rows;
}
