import type { XtreamContentValue } from './xtream-content-operation-steps';

/** A saved catalog row, as far as a refresh compares and orders it. */
export interface StoredContentRow {
    readonly id: number;
    readonly categoryId: number;
    readonly xtreamId: number;
    readonly title: string;
    readonly rating: string | null;
    readonly added: string | null;
    readonly catalogAdded: number | null;
    readonly posterUrl: string | null;
    readonly epgChannelId: string | null;
    readonly tvArchive: number | null;
    readonly tvArchiveDuration: number | null;
    readonly directSource: string | null;
    readonly genre: string | null;
    readonly providerTmdbId: number | null;
    readonly providerOrder: number | null;
}

export interface ContentMergeUpdate {
    readonly id: number;
    readonly value: XtreamContentValue;
    /** A renamed row is a different title as far as saved metadata goes. */
    readonly titleChanged: boolean;
}

type ContentMergeInsert = XtreamContentValue & {
    readonly providerOrder: number;
};

/** Genre text and TMDB id a provider lists for a row. */
type ContentMergeHint = [
    rowId: number,
    genre: string | null,
    providerTmdbId: number | null,
];

export interface ContentMergePlan {
    /** Row IDs of items the provider no longer lists. */
    readonly deletes: number[];
    /** Kept rows whose provider columns differ from the new answer. */
    readonly updates: ContentMergeUpdate[];
    /** Items without a saved row, in provider order, with their position. */
    readonly inserts: ContentMergeInsert[];
    /** `[row id, position]` of kept rows that move; empty unless renumbered. */
    readonly positions: [number, number][];
    /**
     * `[row id, genre, provider's TMDB id]` of kept rows that differ in
     * nothing else.
     */
    readonly hints: ContentMergeHint[];
    /** Rows of the type once the plan is applied. */
    readonly count: number;
}

/**
 * Distance between the positions of a renumbered list and of rows added at
 * either end, so that later answers can place new items between two kept
 * rows without moving any of them.
 */
export const PROVIDER_ORDER_STEP = 1024;

type Entry = {
    readonly value: XtreamContentValue;
    readonly row?: StoredContentRow;
};

function identity(categoryId: number, xtreamId: number): string {
    return `${categoryId}:${xtreamId}`;
}

/** What SQLite hands back for a value bound to a TEXT column. */
function text(value: unknown): string | null {
    return value === null || value === undefined ? null : String(value);
}

/** What SQLite hands back for a value bound to an INTEGER column. */
function integer(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value);
}

function sameProviderColumns(
    row: StoredContentRow,
    value: XtreamContentValue
): boolean {
    return (
        row.title === text(value.title) &&
        row.rating === text(value.rating) &&
        row.added === text(value.added) &&
        row.catalogAdded === integer(value.catalogAdded) &&
        row.posterUrl === text(value.posterUrl) &&
        row.epgChannelId === text(value.epgChannelId) &&
        row.tvArchive === integer(value.tvArchive) &&
        row.tvArchiveDuration === integer(value.tvArchiveDuration) &&
        row.directSource === text(value.directSource)
    );
}

function sameHints(row: StoredContentRow, value: XtreamContentValue): boolean {
    return (
        row.genre === text(value.genre) &&
        row.providerTmdbId === integer(value.providerTmdbId)
    );
}

/** Readers sort by `coalesce(provider_order, id)`. */
function position(row: StoredContentRow): number {
    return row.providerOrder ?? row.id;
}

/**
 * Positions for the new answer that leave every kept row where it is: new
 * items take free positions before, between or after their kept neighbours.
 * Returns null when kept rows changed places or a gap is too small.
 */
function placeAmongKeptRows(entries: readonly Entry[]): number[] | null {
    const positions = new Array<number>(entries.length);
    let previous: number | null = null;
    let index = 0;

    while (index < entries.length) {
        const row = entries[index].row;
        if (row) {
            if (previous !== null && position(row) <= previous) return null;
            previous = positions[index] = position(row);
            index += 1;
            continue;
        }
        let end = index;
        while (end < entries.length && !entries[end].row) end += 1;
        const count = end - index;
        const nextRow = entries[end]?.row;
        const next = nextRow ? position(nextRow) : null;
        if (previous !== null && next !== null && next - previous <= count) {
            return null;
        }
        for (let offset = 0; offset < count; offset += 1) {
            positions[index + offset] =
                previous === null
                    ? (next ?? count * PROVIDER_ORDER_STEP) -
                      (count - offset) * PROVIDER_ORDER_STEP
                    : next === null
                      ? previous + (offset + 1) * PROVIDER_ORDER_STEP
                      : previous +
                        Math.floor(
                            ((next - previous) * (offset + 1)) / (count + 1)
                        );
        }
        index = end;
    }

    return positions;
}

/**
 * Compares the saved rows of one content type with the provider's new
 * answer. Rows are matched by category and provider ID, the key the import
 * deduplicates on; of two answers with the same key the first wins, as it
 * does there. Pure: the caller reads the rows and applies the plan.
 */
export function planContentMerge(
    stored: readonly StoredContentRow[],
    incoming: readonly XtreamContentValue[]
): ContentMergePlan {
    const rows = new Map(
        stored.map((row) => [identity(row.categoryId, row.xtreamId), row])
    );
    const listed = new Set<string>();
    const entries: Entry[] = [];
    for (const value of incoming) {
        const key = identity(value.categoryId, value.xtreamId);
        if (listed.has(key)) continue;
        listed.add(key);
        entries.push({ value, row: rows.get(key) });
    }

    const placed = placeAmongKeptRows(entries);
    const positions: [number, number][] = [];
    const hints: ContentMergeHint[] = [];
    const updates: ContentMergeUpdate[] = [];
    const inserts: ContentMergeInsert[] = [];
    entries.forEach(({ value, row }, index) => {
        const providerOrder = placed?.[index] ?? index * PROVIDER_ORDER_STEP;
        if (!row) {
            inserts.push({ ...value, providerOrder });
            return;
        }
        if (!placed && row.providerOrder !== providerOrder) {
            positions.push([row.id, providerOrder]);
        }
        if (!sameProviderColumns(row, value)) {
            updates.push({
                id: row.id,
                value,
                titleChanged: row.title !== text(value.title),
            });
        } else if (!sameHints(row, value)) {
            // No index and no trigger reads these two, so they travel like a
            // position: a catalog saved before the columns existed gets them
            // on its next refresh without rewriting every row.
            hints.push([
                row.id,
                text(value.genre),
                integer(value.providerTmdbId),
            ]);
        }
    });

    return {
        deletes: stored
            .filter(
                (row) => !listed.has(identity(row.categoryId, row.xtreamId))
            )
            .map((row) => row.id),
        updates,
        inserts,
        positions,
        hints,
        count: entries.length,
    };
}
