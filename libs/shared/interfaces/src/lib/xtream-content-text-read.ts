/**
 * A full Xtream list read handed over as text, so that its rows cross the
 * process and context boundaries as one string instead of as objects.
 *
 * A list of 60,000 movies is copied row by row three times on its way from
 * the database worker to the page (worker to main, main to the window,
 * preload to the page), which took about 0.7 of the 1.0 second the read
 * cost. The same rows as text cross in tens of milliseconds and are parsed
 * once, in the page.
 */
export interface XtreamContentTextRead {
    /** The rows `dbGetContent` returns otherwise, as one JSON array. */
    rowsText: string;
    /** How many rows the database read; the page checks its parse against it. */
    count: number;
}

/** Third argument of `dbGetContent` that asks for the rows as text. */
export const XTREAM_CONTENT_TEXT_READ = Object.freeze({ text: true as const });

export type XtreamContentTextReadOptions = typeof XTREAM_CONTENT_TEXT_READ;

/**
 * `dbGetContent` of the Electron bridge: the rows of a list, or the same
 * rows as text when asked with `XTREAM_CONTENT_TEXT_READ`.
 */
export interface XtreamContentRead<TRow> {
    (playlistId: string, type: string): Promise<TRow[]>;
    /**
     * A bridge that does not pass the option on answers with the rows
     * themselves, so the answer is one or the other.
     */
    (
        playlistId: string,
        type: string,
        options: XtreamContentTextReadOptions
    ): Promise<XtreamContentTextRead | TRow[]>;
}

/** The part of the Electron bridge a full list read needs. */
export interface XtreamContentReadBridge<TRow> {
    /** Set by the preload when the rows may be asked for as text. */
    xtreamContentTextReadEnabled?: boolean;
    dbGetContent: XtreamContentRead<TRow>;
}

/**
 * The rows of an answer to a text read, or `null` when the answer cannot
 * be used and the caller has to read the rows as objects. An answer that
 * already is a list of rows is returned as it is.
 */
export function rowsOfXtreamContentTextRead<TRow>(
    answer: unknown
): TRow[] | null {
    if (Array.isArray(answer)) {
        return answer as TRow[];
    }
    const { rowsText, count } = (answer ??
        {}) as Partial<XtreamContentTextRead>;
    if (typeof rowsText !== 'string') {
        return null;
    }
    let rows: unknown;
    try {
        rows = JSON.parse(rowsText);
    } catch {
        return null;
    }
    return Array.isArray(rows) && rows.length === count
        ? (rows as TRow[])
        : null;
}

/**
 * `bridge.dbGetContent`, with the rows handed over as text where the bridge
 * offers it. The result is the same list either way.
 */
export async function readXtreamContent<TRow>(
    bridge: XtreamContentReadBridge<TRow>,
    playlistId: string,
    type: string
): Promise<TRow[]> {
    if (bridge.xtreamContentTextReadEnabled !== true) {
        return bridge.dbGetContent(playlistId, type);
    }
    // One bridge method and one worker operation for both forms, so traces
    // and benchmarks keep seeing a single list read.
    const answer = await bridge.dbGetContent(
        playlistId,
        type,
        XTREAM_CONTENT_TEXT_READ
    );
    return (
        rowsOfXtreamContentTextRead<TRow>(answer) ??
        bridge.dbGetContent(playlistId, type)
    );
}
