/** Provider offsets and legacy formats move a stored string by under 48 h. */
const SLACK_MS = 48 * 60 * 60 * 1000;

/**
 * Programmes that start inside a window, for a `start` column of strings.
 * Imports store UTC (`2031-04-04T18:00:00.000Z`), where text order is time
 * order, so those are cut exactly on the index and never leave SQLite. Any
 * other spelling is taken from a wider range for the caller to check.
 * Takes the four values of `startWindowValues`.
 */
export const startWindowSql = (column: string) =>
    `${column}>=? AND ${column}<? AND
        (${column} NOT GLOB '????-??-??T??:??:??.???Z' OR (${column}>=? AND ${column}<?))`;

export function startWindowValues(
    from: number,
    to: number
): [string, string, string, string] {
    const iso = (ms: number) => new Date(ms).toISOString();
    return [iso(from - SLACK_MS), iso(to + SLACK_MS), iso(from), iso(to)];
}
