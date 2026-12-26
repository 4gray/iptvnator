import {
    XTREAM_CATALOGUE_MAX_PAGE_SIZE,
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
import { StorageRequestError } from './storage-route-errors';
import { parsePersonalScope, type PersonalScope } from '@iptvnator/shared/interfaces/profiles';
const invalid = () =>
    new StorageRequestError(
        400,
        'invalid_catalogue_query',
        'Invalid catalogue query.'
    );
function containsControl(value: string) {
    return [...value].some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127
    );
}
function scalar(
    input: Record<string, unknown>,
    key: string,
    fallback: string,
    max: number
) {
    const value = input[key] ?? fallback;
    if (
        typeof value !== 'string' ||
        value.length > max ||
        containsControl(value)
    )
        throw invalid();
    return value;
}
function number(
    input: Record<string, unknown>,
    key: string,
    fallback: number,
    min: number,
    max: number
) {
    const value = scalar(input, key, String(fallback), 12);
    if (!/^\d+$/.test(value)) throw invalid();
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw invalid();
    return n;
}
export function catalogueQuery(
    input: Record<string, unknown>
): XtreamCatalogueQuery {
    if (
        Object.keys(input).some(
            (key) =>
                ![
                    'kind',
                    'sort',
                    'page',
                    'limit',
                    'q',
                    'category',
                    'refresh',
                    'ids',
                    'cacheOnly',
                    'scope',
                    'categorySelectionEtag',
                ].includes(key)
        )
    )
        throw invalid();
    const kind = scalar(input, 'kind', 'movie', 8),
        sort = scalar(input, 'sort', 'recent', 8),
        refresh = scalar(input, 'refresh', '0', 1);
    if (
        !['movie', 'series', 'live'].includes(kind) ||
        !['recent', 'title', 'provider'].includes(sort) ||
        !['0', '1'].includes(refresh)
    )
        throw invalid();
    const ids = exactIds(input);
    const cacheOnly = warmMode(input, ids, refresh);
    return {
        ...categorySelectionQuery(input),
        ...(cacheOnly === '1' ? { cacheOnly: true as const } : {}),
        ...(ids ? { ids } : {}),
        kind: kind as XtreamCatalogueQuery['kind'],
        sort: sort as XtreamCatalogueQuery['sort'],
        page: number(input, 'page', 0, 0, 1000000),
        limit: number(
            input,
            'limit',
            XTREAM_CATALOGUE_PAGE_SIZE,
            1,
            XTREAM_CATALOGUE_MAX_PAGE_SIZE
        ),
        q: scalar(input, 'q', '', 200).trim(),
        category: scalar(input, 'category', '', 128),
        refresh: refresh === '1',
    };
}

function exactIds(input: Record<string, unknown>): string[] | undefined {
    if (input.ids === undefined) return undefined;
    {
        try {
            const parsed: unknown = JSON.parse(scalar(input, 'ids', '', 6000));
            if (
                !Array.isArray(parsed) ||
                !parsed.length ||
                parsed.length > XTREAM_CATALOGUE_PAGE_SIZE ||
                parsed.some(
                    (id) =>
                        typeof id !== 'string' ||
                        !id.length ||
                        id.length > 128 ||
                        containsControl(id)
                ) ||
                new Set(parsed).size !== parsed.length
            )
                throw invalid();
            return parsed as string[];
        } catch {
            throw invalid();
        }
    }
}

function warmMode(
    input: Record<string, unknown>,
    ids: string[] | undefined,
    refresh: string
) {
    const cacheOnly = scalar(input, 'cacheOnly', '0', 1);
    if (
        !['0', '1'].includes(cacheOnly) ||
        (cacheOnly === '1' &&
            (!ids ||
                refresh === '1' ||
                input.q ||
                input.category ||
                number(input, 'page', 0, 0, 1000000) !== 0 ||
                number(
                    input,
                    'limit',
                    XTREAM_CATALOGUE_PAGE_SIZE,
                    1,
                    XTREAM_CATALOGUE_MAX_PAGE_SIZE
                ) < ids.length))
    )
        throw invalid();
    return cacheOnly;
}

function categorySelectionQuery(input: Record<string, unknown>) {
    let scope: PersonalScope | undefined;
    try {
        if (input['scope'] !== undefined)
            scope = parsePersonalScope(scalar(input, 'scope', '', 64));
    } catch {
        throw invalid();
    }
    const categorySelectionEtag =
        input['categorySelectionEtag'] === undefined
            ? undefined
            : scalar(input, 'categorySelectionEtag', '', 512);
    if (
        categorySelectionEtag !== undefined &&
        (!categorySelectionEtag || !scope)
    )
        throw invalid();
    return {
        ...(scope ? { scope } : {}),
        ...(categorySelectionEtag ? { categorySelectionEtag } : {}),
    };
}
