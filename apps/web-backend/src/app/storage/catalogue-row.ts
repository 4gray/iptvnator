import type {
    SourceDefinition,
    XtreamCatalogueKind,
} from '@iptvnator/shared/interfaces';
import { StorageRequestError } from './storage-route-errors';
type Row = Record<string, unknown>;
export const MAX_CATALOGUE_ROWS = 500000;
export const MAX_CATEGORIES = 10000;
const fields = [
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
] as const;
const artworkFields = ['stream_icon', 'cover', 'backdrop_path'] as const;
const asRecord = (value: unknown): value is Row =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const safeScalar = (value: unknown, max = 512) =>
    typeof value === 'number' && Number.isFinite(value)
        ? value
        : typeof value === 'string' && value.length <= max
          ? value
          : undefined;
function artwork(value: unknown, source: SourceDefinition) {
    if (typeof value !== 'string' || value.length > 2048) return;
    try {
        const url = new URL(value);
        if (
            !['https:', 'http:'].includes(url.protocol) ||
            url.username ||
            url.password
        )
            return;
        const sensitive = [
            'username',
            'password',
            'token',
            'access_token',
            'auth',
            'authorization',
            'api_key',
            'apikey',
            'key',
            'secret',
        ];
        let unsafe = false;
        url.searchParams.forEach((v, k) => {
            if (
                sensitive.includes(k.toLowerCase()) ||
                [source.username, source.password].some(
                    (credential) => credential && credential === v
                )
            )
                unsafe = true;
        });
        if (
            unsafe ||
            url.pathname
                .split('/')
                .some((part) =>
                    [source.username, source.password].some(
                        (credential) =>
                            credential &&
                            decodeURIComponent(part) === credential
                    )
                )
        )
            return;
        return value;
    } catch {
        return;
    }
}
/** Bounded worker input; rejects large/nested unused provider fields before cloning. */
export function catalogueWorkerRow(value: unknown, kind: XtreamCatalogueKind) {
    if (!asRecord(value)) return;
    const id =
        kind === 'series' ? value.series_id : (value.stream_id ?? value.id);
    if (safeScalar(id, 100) === undefined || String(id).length === 0) return;
    const row: Record<string, string | number> = {};
    for (const field of fields) {
        const candidate = safeScalar(value[field]);
        if (candidate !== undefined) row[field] = candidate;
    }
    for (const field of artworkFields) {
        const raw = value[field];
        const candidate = Array.isArray(raw) ? raw[0] : raw;
        if (typeof candidate === 'string' && candidate.length <= 2048)
            row[field] = candidate;
    }
    if (!String(row['name'] ?? row['title'] ?? '').trim()) return;
    return row;
}

export function catalogueWorkerCategory(value: unknown) {
    if (!asRecord(value)) return;
    const category_id = safeScalar(value.category_id, 128);
    const category_name = safeScalar(value.category_name, 256);
    if (
        category_id === undefined ||
        category_name === undefined ||
        !String(category_id)
    )
        return;
    return { category_id, category_name };
}

/** Only bounded scalar display fields cross the catalogue; never direct playback URLs or arbitrary provider payloads. */
export function catalogueRow(
    value: unknown,
    kind: XtreamCatalogueKind,
    source: SourceDefinition
): Record<string, string | number> | undefined {
    const result = catalogueWorkerRow(value, kind);
    if (!result) return;
    for (const field of artworkFields) {
        const candidate = artwork(result[field], source);
        if (candidate) result[field] = candidate;
        else delete result[field];
    }
    return result;
}
export function catalogueCategories(value: unknown) {
    if (!Array.isArray(value) || value.length > MAX_CATEGORIES)
        throw new StorageRequestError(
            502,
            'invalid_catalogue',
            'Server catalogue unavailable.'
        );
    return value.flatMap((row) => {
        const value = catalogueWorkerCategory(row);
        return value
            ? [
                  {
                      id: String(value.category_id),
                      name: String(value.category_name),
                  },
              ]
            : [];
    });
}
