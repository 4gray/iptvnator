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
/** Only bounded scalar display fields cross the catalogue; never direct playback URLs or arbitrary provider payloads. */
export function catalogueRow(
    value: unknown,
    kind: XtreamCatalogueKind,
    source: SourceDefinition
): Record<string, string | number> | undefined {
    if (!asRecord(value)) return;
    const id =
        kind === 'series' ? value.series_id : (value.stream_id ?? value.id);
    if (safeScalar(id, 100) === undefined || String(id).length === 0) return;
    const result: Record<string, string | number> = {};
    for (const field of fields) {
        const candidate = safeScalar(value[field]);
        if (candidate !== undefined) result[field] = candidate;
    }
    for (const field of artworkFields) {
        const raw = value[field];
        const candidate = artwork(Array.isArray(raw) ? raw[0] : raw, source);
        if (candidate) result[field] = candidate;
    }
    if (!String(result['name'] ?? result['title'] ?? '').trim()) return;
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
        if (!asRecord(row)) return [];
        const id = safeScalar(row.category_id, 128),
            name = safeScalar(row.category_name, 256);
        return id === undefined || name === undefined || !String(id)
            ? []
            : [{ id: String(id), name: String(name) }];
    });
}
