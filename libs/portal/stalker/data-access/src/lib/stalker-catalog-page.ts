import {
    createPortalRequestError,
    readPortalRequestFailure,
    type PlaylistMeta,
    type StalkerCatalogItemWrite,
    type StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import { normalizeStalkerEntityId } from './stalker-favorite-identity';
import { isStalkerAuthorizationFailure } from './stalker-response-classification';
import { executeStalkerRequest, type StalkerRequestDeps } from './stores/utils';

/** Reading one `get_ordered_list` page for the local catalog copy. */
export type StalkerCatalogWireRow = Record<string, unknown>;

export const stalkerCatalogRowId = (row: StalkerCatalogWireRow) =>
    normalizeStalkerEntityId(row['id']) || null;

const text = (value: unknown): string | null =>
    typeof value === 'string' || typeof value === 'number'
        ? String(value)
        : null;

export function toStalkerCatalogItem(
    row: StalkerCatalogWireRow
): StalkerCatalogItemWrite {
    return {
        providerId: normalizeStalkerEntityId(row['id']),
        title: text(row['name']) ?? text(row['o_name']) ?? '',
        categoryId: text(row['category_id']),
        added: text(row['added']),
        payload: row,
    };
}

export interface StalkerCatalogResponse {
    js?:
        | { data?: unknown; total_items?: unknown; error?: unknown }
        | unknown[]
        | false
        | null;
    error?: unknown;
}

/**
 * One portal page. An empty catalog comes in several shapes (`js: null`,
 * `false`, `[]`, or no rows with `total_items: 0`) and ends the crawl; a
 * missing or blank `total_items` is unknown, never zero, or the first page
 * would look like the whole catalog and a refresh would drop the rest.
 */
export function parseStalkerCatalogPage(response: StalkerCatalogResponse) {
    const js = response?.js;
    const payload = js && !Array.isArray(js) ? js : undefined;
    if (response?.error || payload?.error) {
        throw new Error('Stalker catalog request failed.');
    }
    const rawTotal = payload?.total_items;
    const total = Number(rawTotal);
    const totalItems =
        rawTotal != null &&
        rawTotal !== '' &&
        Number.isSafeInteger(total) &&
        total >= 0
            ? total
            : null;
    const data = Array.isArray(js) ? js : payload?.data;
    if (Array.isArray(data)) {
        return {
            rows: data.filter(
                (row): row is StalkerCatalogWireRow =>
                    !!row && typeof row === 'object'
            ),
            totalItems,
        };
    }
    if (js === null || js === false || (data == null && totalItems === 0)) {
        return { rows: [], totalItems };
    }
    throw new Error('Invalid Stalker catalog response.');
}

/** A rate limit is as much a reason to stop as a rejected session. */
export function isStalkerCatalogRefusal(error: unknown): boolean {
    const message = (error as { message?: unknown } | null)?.message;
    return (
        isStalkerAuthorizationFailure(error) ||
        (typeof message === 'string' && /HTTP Error 429\b/.test(message))
    );
}

/**
 * One page of the whole catalog, newest first: the order a refresh relies on
 * to meet new titles before the ones the copy already holds.
 */
function stalkerCatalogPageRequest(
    type: StalkerCatalogType,
    page: number
): Record<string, string | number> {
    return {
        action: 'get_ordered_list',
        type,
        ...(type === 'vod' ? { genre: '0' } : {}),
        category: '*',
        sortby: 'added',
        p: page,
    };
}

/** Asks the portal for one catalog page; a refusal or a dead link throws. */
export async function fetchStalkerCatalogPage(
    deps: StalkerRequestDeps,
    playlist: PlaylistMeta,
    type: StalkerCatalogType,
    page: number
): Promise<ReturnType<typeof parseStalkerCatalogPage>> {
    const response = await executeStalkerRequest<StalkerCatalogResponse>(
        deps,
        playlist,
        stalkerCatalogPageRequest(type, page),
        { silent: true }
    );
    if (isStalkerAuthorizationFailure(response)) {
        throw response;
    }
    const transportFailure = readPortalRequestFailure(response);
    if (transportFailure) {
        throw createPortalRequestError(transportFailure, 'stalker');
    }
    return parseStalkerCatalogPage(response);
}
