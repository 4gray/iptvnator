import type { compileSearchCategoryPolicy } from './search-category-selection';
import type BetterSqlite3 from 'better-sqlite3';
import { M3U_SEARCH_INDEX_STATE } from '@iptvnator/shared/database';
import { M3U_EXACT_GROUP_IDENTITY_READY } from './m3u-search-index-build.operations';
import type { AppDatabase } from '../database.types';
import {
    normalizeSearchMatchText,
    scoreSearchTextMatch,
} from './content-search.util';
import {
    buildM3uPayloadSearchSql,
    M3U_PLAYLIST_TYPES,
    type M3uPlaylistSearchRow,
} from './m3u-global-search';
import {
    type IndexedM3uChannel,
    buildScoredM3uGlobalSearchResults,
    m3uVisibilityTests,
    toM3uGlobalSearchResult,
    type M3uHiddenFields,
    type ScoredM3uGlobalSearchResult,
} from './m3u-search-channels';
import {
    isM3uSearchIndexEnabled,
    signalM3uSearchIndexWork,
} from './m3u-search-index-signal';

/**
 * Global search over M3U channels through the channel index, in one SQL
 * statement. Playlists with a ready index are searched there; the same
 * statement returns every other M3U playlist, with its document when the
 * document prefilter matches, and those are scored from the document as
 * before the index existed. With the index switched off every playlist is
 * read from its document. Results are the first `limit` matches in
 * playlist order (name, id) and channel order, as the document scan
 * returns them.
 *
 * The index holds each searched field folded by `normalizeSearchMatchText`,
 * and a match needs every folded search token as a substring of one field,
 * so a trigram query for the tokens of three characters or more can only
 * return too much, never too little; the scorer decides. A term without
 * such a token is matched with LIKE over the same fields.
 */
const TYPES = M3U_PLAYLIST_TYPES.map((type) => `'${type}'`).join(', ');
const FIELDS = ['name', 'tvg_name', 'group_title'] as const;
const MIN_TRIGRAM_TOKEN_LENGTH = 3;
/**
 * The hidden groups and channels saved in `playlist_document_meta`, as the JSON object
 * the document scan reads them from; NULL without a saved row. Only these
 * fields: the row also holds favorites and history, which can be large.
 */
const SAVED_HIDDEN = `CASE WHEN m.meta IS NOT NULL THEN json_object(
    'hiddenGroupTitles',
    json(COALESCE(json_extract(m.meta, '$.hiddenGroupTitles'), '[]')),
    'channelVisibility',
    json(json_extract(m.meta, '$.channelVisibility'))) END`;
const indexedCondition = (
    exactGroup: boolean
) => `pl.payload IS NULL AND EXISTS (
    SELECT 1 FROM m3u_search_index i
    WHERE i.playlist_id = pl.id AND i.state = ${M3U_SEARCH_INDEX_STATE.Ready}
    ${exactGroup ? `AND ${M3U_EXACT_GROUP_IDENTITY_READY}` : ''})`;

interface IndexCondition {
    text: string;
    params: string[];
}

interface SearchRow {
    kind: 0 | 1;
    id: string;
    name: string;
    position: number | null;
    data: string | null;
    meta: string | null;
    /** Rank of an indexed playlist in (name, id) order. */
    ord: number;
    field_name: string | null;
    field_tvg_name: string | null;
    field_group_title: string | null;
}

interface PlaylistMatches {
    id: string;
    name: string;
    /** With the channel's position in its playlist. */
    matches: Array<[position: number, match: ScoredM3uGlobalSearchResult]>;
    /** A playlist without an index: scored when its turn comes. */
    document?: M3uPlaylistSearchRow;
}

function escapeLike(value: string): string {
    return value.replace(/[%_\\]/g, '\\$&');
}

/** A superset of the rows the scorer accepts for `searchText`. */
function buildIndexCondition(searchText: string): IndexCondition {
    const tokens = searchText.split(' ');
    const long = tokens.filter(
        (token) => [...token].length >= MIN_TRIGRAM_TOKEN_LENGTH
    );
    if (long.length > 0) {
        return {
            text: 'f.m3u_search_fts MATCH ?',
            params: [
                long
                    .map((token) => `"${token.replace(/"/g, '""')}"`)
                    .join(' AND '),
            ],
        };
    }
    // No token a trigram can match. The scorer wants a field to start
    // with a first token of up to two UTF-16 units, or to contain the whole
    // term as a run of words; a longer first token (two characters outside
    // the BMP) only has to be contained.
    const prefix =
        tokens[0].length <= 2
            ? `${escapeLike(tokens[0])}%`
            : `%${escapeLike(tokens[0])}%`;
    const phrase = `% ${escapeLike(searchText)} %`;
    return {
        text: `(${FIELDS.map(
            (field) =>
                `f.${field} LIKE ? ESCAPE '\\' OR (' ' || f.${field} || ' ') LIKE ? ESCAPE '\\'`
        ).join(' OR ')})`,
        params: FIELDS.flatMap(() => [prefix, phrase]),
    };
}

function scoreIndexedRow(row: SearchRow, searchTerm: string): number | null {
    const scores = [row.field_name, row.field_tvg_name, row.field_group_title]
        .map((value) => scoreSearchTextMatch(value ?? '', searchTerm))
        .filter((score): score is number => score !== null);
    return scores.length > 0 ? Math.min(...scores) : null;
}

/**
 * What each indexed playlist hides, by playlist id: the saved fields' object
 * or the copy made at build time. Read apart from the matches, which would
 * otherwise carry it on every row.
 */
function readHiddenTests(
    db: AppDatabase
): Map<string, ReturnType<typeof m3uVisibilityTests>> {
    const rows = clientOf(db)
        .prepare(
            `SELECT pl.id, COALESCE(${SAVED_HIDDEN}, i.hidden_groups) AS hidden
             FROM playlists pl
             JOIN m3u_search_index i ON i.playlist_id = pl.id
             LEFT JOIN playlist_document_meta m ON m.playlist_id = pl.id`
        )
        .all() as { id: string; hidden: string | null }[];
    return new Map(
        rows.map(({ id, hidden }) => [
            id,
            m3uVisibilityTests(parseHiddenFields(hidden)),
        ])
    );
}

function parseHiddenFields(hidden: string | null): M3uHiddenFields | null {
    try {
        const parsed = JSON.parse(hidden ?? 'null') as unknown;
        return Array.isArray(parsed)
            ? { hiddenGroupTitles: parsed }
            : (parsed as M3uHiddenFields | null);
    } catch {
        return null;
    }
}

function clientOf(db: AppDatabase): BetterSqlite3.Database {
    return (db as unknown as { $client: BetterSqlite3.Database }).$client;
}

/** One statement for both parts: documents of unindexed playlists, then index rows. */
function iterateSearchRows(
    db: AppDatabase,
    searchTerm: string,
    searchText: string,
    useIndex: boolean,
    exactGroup = false
): IterableIterator<SearchRow> {
    const sqlite = clientOf(db);
    const document = 'COALESCE(pl.payload, pp.payload)';
    const prefilter = buildM3uPayloadSearchSql(searchTerm, document);
    const index = buildIndexCondition(searchText);
    // Documents first: the index part can stop early once it has `limit`
    // matches, and must not skip a playlist that has no index yet. The
    // index part walks the indexed playlists in (name, id) order: the
    // aggregate's ORDER BY fixes the array, `json_each` reads it front to
    // back and CROSS JOIN keeps it the outer loop. A subquery with ORDER BY
    // in its place is flattened by SQLite and loses the order.
    const documents = `SELECT 1 AS kind, pl.id, pl.name, NULL AS position,
                CASE WHEN ${prefilter.text} THEN ${document} END AS data,
                CASE WHEN pl.payload IS NULL THEN ${SAVED_HIDDEN} END
                    AS meta,
                0 AS ord, NULL AS field_name, NULL AS field_tvg_name,
                NULL AS field_group_title
         FROM playlists pl
         LEFT JOIN playlist_payloads pp ON pp.playlist_id = pl.id
         LEFT JOIN playlist_document_meta m ON m.playlist_id = pl.id
         WHERE pl.type IN (${TYPES}) AND ${document} IS NOT NULL`;
    const statement = sqlite.prepare(
        useIndex
            ? `${documents} AND NOT (${indexedCondition(exactGroup)})
         UNION ALL
         SELECT 0, j.value ->> 0, j.value ->> 1, f.rowid, f.channel,
                NULL, j.key,
                f.name, f.tvg_name, f.group_title
         FROM json_each((
                SELECT json_group_array(
                           json_array(pl.id, pl.name, i.first_rowid,
                                      i.last_rowid)
                           ORDER BY pl.name, pl.id)
                FROM playlists pl
                JOIN m3u_search_index i ON i.playlist_id = pl.id
                     AND i.state = ${M3U_SEARCH_INDEX_STATE.Ready}
                     ${exactGroup ? `AND ${M3U_EXACT_GROUP_IDENTITY_READY}` : ''}
                WHERE pl.type IN (${TYPES}) AND pl.payload IS NULL)) j
         CROSS JOIN m3u_search_fts f
         WHERE ${index.text}
           AND f.rowid BETWEEN j.value ->> 2 AND j.value ->> 3`
            : documents
    );
    const params = useIndex
        ? [...prefilter.params, ...index.params]
        : prefilter.params;
    return statement.iterate(...params) as IterableIterator<SearchRow>;
}

interface RowPosition {
    ord: number;
    position: number;
}

function isBefore(row: RowPosition, previous: RowPosition | null): boolean {
    return (
        previous !== null &&
        (row.ord < previous.ord ||
            (row.ord === previous.ord && row.position < previous.position))
    );
}

interface CollectedMatches {
    playlists: PlaylistMatches[];
    indexedInOrder: boolean;
    unindexed: boolean;
}

function searchRowAllowed(
    row: SearchRow,
    channel: IndexedM3uChannel,
    visibility: ReturnType<typeof m3uVisibilityTests> | undefined,
    excludeHidden: boolean,
    selection?: ReturnType<typeof compileSearchCategoryPolicy>
): boolean {
    if (excludeHidden && visibility?.channelHidden(channel)) return false;
    return selection
        ? selection(
              row.id,
              'm3u',
              'live',
              channel.categoryGroupId === null ? '' : channel.categoryGroupId,
              visibility?.groupHidden(channel) ?? false
          )
        : !(excludeHidden && (visibility?.groupHidden(channel) ?? false));
}

/** Groups the rows by playlist; stops at `limit` index matches read in order. */
function collectSearchRows(
    rows: IterableIterator<SearchRow>,
    searchTerm: string,
    hiddenTests: ReadonlyMap<string, ReturnType<typeof m3uVisibilityTests>>,
    excludeHidden: boolean,
    limit: number,
    selection?: ReturnType<typeof compileSearchCategoryPolicy>
): CollectedMatches {
    const playlists = new Map<string, PlaylistMatches>();
    let indexedMatches = 0;
    let indexedInOrder = true;
    let previous: RowPosition | null = null;
    let unindexed = false;
    const groupOf = (row: SearchRow): PlaylistMatches => {
        let group = playlists.get(row.id);
        if (!group) {
            group = { id: row.id, name: row.name, matches: [] };
            playlists.set(row.id, group);
        }
        return group;
    };

    for (const row of rows) {
        if (row.kind === 1) {
            unindexed = true;
            if (row.data !== null) {
                groupOf(row).document = {
                    id: row.id,
                    name: row.name,
                    payload: row.data,
                    documentMeta: row.meta,
                };
            }
            continue;
        }
        const position = row.position ?? 0;
        const current = { ord: row.ord, position };
        if (isBefore(current, previous)) {
            indexedInOrder = false;
        }
        previous = current;
        const legacyScore = selection
            ? undefined
            : scoreIndexedRow(row, searchTerm);
        if (legacyScore === null) continue;
        const channel = JSON.parse(
            row.data ?? 'null'
        ) as IndexedM3uChannel | null;
        const visibility = hiddenTests.get(row.id);
        if (
            !channel ||
            !searchRowAllowed(
                row,
                channel,
                visibility,
                excludeHidden,
                selection
            )
        )
            continue;
        const score = legacyScore ?? scoreIndexedRow(row, searchTerm);
        if (score === null) {
            continue;
        }
        groupOf(row).matches.push([
            position,
            {
                result: toM3uGlobalSearchResult(
                    row,
                    channel,
                    Boolean(selection)
                ),
                score,
            },
        ]);
        indexedMatches += 1;
        // Later rows belong to later channels, so none of them can be
        // among the first `limit` matches.
        if (indexedMatches >= limit && indexedInOrder) {
            break;
        }
    }
    return { playlists: [...playlists.values()], indexedInOrder, unindexed };
}

export function searchM3uChannels(
    db: AppDatabase,
    searchTerm: string,
    excludeHidden: boolean,
    limit: number,
    selection?: ReturnType<typeof compileSearchCategoryPolicy>
): ScoredM3uGlobalSearchResult[] {
    const searchText = normalizeSearchMatchText(searchTerm);
    if (!searchText || limit <= 0) {
        return [];
    }
    const useIndex = isM3uSearchIndexEnabled();
    const { playlists, indexedInOrder, unindexed } = collectSearchRows(
        iterateSearchRows(
            db,
            searchTerm,
            searchText,
            useIndex,
            Boolean(selection)
        ),
        searchTerm,
        (excludeHidden || selection) && useIndex
            ? readHiddenTests(db)
            : new Map(),
        excludeHidden,
        limit,
        selection
    );
    if (unindexed && useIndex) {
        signalM3uSearchIndexWork();
    }

    const results: ScoredM3uGlobalSearchResult[] = [];
    const ordered = playlists.sort(
        (first, second) =>
            compareText(first.name, second.name) ||
            compareText(first.id, second.id)
    );
    for (const playlist of ordered) {
        if (playlist.document) {
            // Parsed in playlist order with what is left of the limit, so
            // a full result never costs a later playlist's document.
            results.push(
                ...buildScoredM3uGlobalSearchResults(
                    [playlist.document],
                    searchTerm,
                    excludeHidden,
                    limit - results.length,
                    selection
                )
            );
            if (results.length >= limit) {
                return results;
            }
            continue;
        }
        const matches = indexedInOrder
            ? playlist.matches
            : [...playlist.matches].sort(
                  (first, second) => first[0] - second[0]
              );
        for (const [, match] of matches) {
            results.push(match);
            if (results.length >= limit) {
                return results;
            }
        }
    }
    return results;
}

/** SQLite's BINARY order (UTF-8 bytes), which the statement sorts by. */
function compareText(first: string, second: string): number {
    return Buffer.compare(Buffer.from(first), Buffer.from(second));
}
