import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';

export type StalkerWireRow = Record<string, unknown>;
type FavoriteReferenceFor = (
    row: StalkerWireRow
) => ReturnType<typeof stalkerFavoriteReference>;
export interface StalkerWirePage {
    data: StalkerWireRow[];
    total: number;
    totalKnown: boolean;
    pageSize: number;
    malformed?: boolean;
}

/** Undefined means the response cannot prove coverage of the requested range. */
export function stalkerFavoritePageComplete(
    result: StalkerWirePage,
    received: number,
    knownTotal: number | undefined,
    seenRows?: Set<string>,
    requestedOffset = received,
    referenceFor?: FavoriteReferenceFor
): boolean | undefined {
    if (result.malformed) return undefined;
    const keys = result.data.map((row) => coverageKey(row, referenceFor));
    if (
        new Set(keys).size !== keys.length ||
        keys.some((key) => seenRows?.has(key))
    )
        return undefined;
    for (const key of keys) seenRows?.add(key);
    const total = result.totalKnown ? result.total : knownTotal;
    if (total === undefined) return result.data.length === 0;
    if (knownTotal !== undefined && knownTotal !== total) return undefined;
    if (received === 0 && result.data.length === total) return true;
    const offset =
        result.data.length === Math.min(result.pageSize, total - received)
            ? received
            : requestedOffset;
    if (result.data.length !== Math.min(result.pageSize, total - offset))
        return undefined;
    return offset + result.data.length === total;
}

function wireIdentity(row: StalkerWireRow): string {
    const value = [
        row['id'],
        row['series_id'],
        row['movie_id'],
        row['stream_id'],
    ].find(
        (id) =>
            (typeof id === 'string' && !!id.trim()) ||
            (typeof id === 'number' && Number.isFinite(id))
    );
    return value === undefined ? '' : String(value).trim();
}

function isWireRow(row: unknown): row is StalkerWireRow {
    return !!(
        row &&
        typeof row === 'object' &&
        !Array.isArray(row) &&
        wireIdentity(row as StalkerWireRow)
    );
}

function coverageKey(
    row: StalkerWireRow,
    referenceFor?: FavoriteReferenceFor
): string {
    const reference = referenceFor
        ? referenceFor(row)
        : stalkerFavoriteReference(row as StalkerPortalItem);
    return JSON.stringify([
        reference?.id ?? wireIdentity(row),
        reference?.kind,
        reference?.mode,
    ]);
}

function hasTotal(value: unknown) {
    return value != null && (typeof value !== 'string' || value.trim() !== '');
}

function wireTotal(value: unknown): number | undefined {
    const total =
        typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value.trim())
            ? Number(value)
            : value;
    return typeof total === 'number' &&
        Number.isSafeInteger(total) &&
        total >= 0
        ? total
        : undefined;
}

function bulkData(response: unknown) {
    const js = (response as { js?: unknown } | undefined)?.js;
    return Array.isArray(js) ? js : (js as { data?: unknown })?.data;
}

/** Valid observed rows still establish collisions when the reply is incomplete. */
export function stalkerBulkRows(response: unknown): StalkerWireRow[] {
    const data = bulkData(response);
    return Array.isArray(data) ? data.filter(isWireRow) : [];
}

export function completeStalkerBulkRows(
    response: unknown,
    referenceFor?: FavoriteReferenceFor
): StalkerWireRow[] {
    const data = bulkData(response);
    const envelope = (response as { js?: { total_items?: unknown } })?.js ?? {};
    if (
        !Array.isArray(data) ||
        !data.every(isWireRow) ||
        (hasTotal(envelope.total_items) &&
            (wireTotal(envelope.total_items) !== data.length ||
                new Set(data.map((row) => coverageKey(row, referenceFor)))
                    .size !== data.length))
    )
        return [];
    return data;
}
type Sender = (
    params: Record<string, string | number>,
    signal: AbortSignal
) => Promise<unknown>;
type StalkerServerPage = { page: StalkerWirePage; reportedTotal: unknown };

/** Maps arbitrary portal page sizes into bounded client pages without skipping rows. */
export class StalkerPagedCatalog {
    private shapes = new Map<string, number>();
    private pages = new Map<string, StalkerServerPage>();
    constructor(private send: Sender) {}
    private async serverPage(
        params: Record<string, string | number>,
        page: number,
        signal: AbortSignal,
        allowMalformed = false
    ) {
        const key = JSON.stringify([params, page]);
        const cached = this.pages.get(key);
        if (cached) return cached;
        const response = (await this.send(
            { ...params, action: 'get_ordered_list', p: page },
            signal
        )) as {
            js?:
                | {
                      data?: unknown;
                      total_items?: unknown;
                      max_page_items?: unknown;
                  }
                | unknown[];
        };
        const js = response?.js;
        const data = Array.isArray(js) ? js : js?.data;
        if (!Array.isArray(data) && !allowMalformed)
            throw new Error('Invalid Stalker catalog response.');
        const entries = Array.isArray(data) ? data : [];
        const rows = entries.filter(
            (row) => row && typeof row === 'object' && !Array.isArray(row)
        ) as StalkerWireRow[];
        const envelope = js as {
            total_items?: unknown;
            max_page_items?: unknown;
        };
        const rawTotal = envelope?.total_items;
        const parsedTotal = wireTotal(rawTotal);
        const result: StalkerServerPage = {
            reportedTotal: rawTotal,
            page: {
                data: rows,
                total: parsedTotal ?? rows.length,
                totalKnown: parsedTotal !== undefined,
                pageSize: Number(envelope?.max_page_items) || rows.length || 1,
                malformed:
                    !Array.isArray(data) ||
                    (hasTotal(rawTotal) && parsedTotal === undefined) ||
                    entries.some((row) => !isWireRow(row)),
            },
        };
        if (!signal.aborted && Array.isArray(data)) {
            this.pages.set(key, result);
            if (this.pages.size > 4)
                this.pages.delete(this.pages.keys().next().value!);
        }
        return result;
    }
    async load(
        params: Record<string, string | number>,
        page: number,
        signal: AbortSignal
    ): Promise<StalkerWirePage> {
        const key = JSON.stringify(params);
        let serverSize = this.shapes.get(key);
        if (!serverSize) {
            const { page: first } = await this.serverPage(params, 1, signal);
            serverSize = first.pageSize;
            this.shapes.set(key, serverSize);
            if (this.shapes.size > 8)
                this.shapes.delete(this.shapes.keys().next().value!);
        }
        const pageSize = Math.min(60, serverSize);
        let offset = page * pageSize;
        const data: StalkerWireRow[] = [];
        let total = Infinity;
        while (data.length < pageSize && offset < total) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const { page: response, reportedTotal } = await this.serverPage(
                params,
                Math.floor(offset / serverSize) + 1,
                signal
            );
            // Browsing retains the provider's legacy numeric count formats.
            const count = Number(reportedTotal);
            total =
                reportedTotal != null &&
                reportedTotal !== '' &&
                Number.isSafeInteger(count) &&
                count >= 0
                    ? count
                    : Infinity;
            const slice = response.data.slice(
                offset % serverSize,
                (offset % serverSize) + pageSize - data.length
            );
            if (!slice.length) break;
            data.push(...slice);
            offset += slice.length;
        }
        const totalKnown = Number.isFinite(total);
        return {
            data,
            total: totalKnown ? total : offset,
            totalKnown,
            pageSize,
        };
    }

    // Favorites scan wire pages so a short page without a total can be followed by the next page.
    async loadFavoritePage(
        params: Record<string, string | number>,
        page: number,
        signal: AbortSignal
    ): Promise<StalkerWirePage> {
        const result = await this.serverPage(params, page + 1, signal, true);
        return result.page;
    }
    clear() {
        this.pages.clear();
        this.shapes.clear();
    }
}
