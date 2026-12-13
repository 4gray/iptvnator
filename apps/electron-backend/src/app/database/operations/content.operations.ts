import { selectContentFields } from './content-fields';
import { setAppState } from './playlist.operations';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';
export { getContentByXtreamId } from './content-identity-lookup';
import { reconcileFavoriteIdentity } from './favorite-catalog';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { CONTENT_TITLE_FTS_MIGRATION_KEY } from '@iptvnator/shared/database/content-title-fts';
import * as schema from '@iptvnator/shared/database/schema';
import {
    Channel,
    GLOBAL_SEARCH_CONTENT_TYPES,
    GLOBAL_SEARCH_RESULT_SOURCES,
    GlobalSearchContentType,
    GlobalSearchPaginationOptions,
    GlobalSearchResult,
    GlobalSearchResultSource,
    M3uGlobalSearchResult,
    XTREAM_DATABASE_PERFORMANCE_PHASE,
    getXtreamRecentlyAddedMaxEpochSeconds,
    toXtreamRecentlyAddedEpochSeconds,
    XtreamGlobalSearchResult,
} from '@iptvnator/shared/interfaces';
import { xtreamCatalogTimestamp } from '@iptvnator/shared/interfaces/xtream-catalog-timestamp';
import type { AppDatabase } from '../database.types';
import {
    unlockedCategoryCondition,
    unlockedCategorySql,
} from '../parental-lock-state';
import {
    countContentRowsByCategory,
    sumCategoryRowCounts,
} from './catalog-deletion';
import {
    buildCompoundFtsMatchQuery,
    buildCompoundLikePatterns,
    buildContentTitleFtsMatchQuery,
    buildGlobPrefixPatterns,
    buildLikePatterns,
    getCompoundResidualTokenGroups,
    getSearchWordPlans,
    getSqlSearchTokenGroups,
    isShortSearchTokenGroup,
    normalizeSearchMatchText,
    scoreSearchTextMatch,
    shouldUseContentTitleFts,
    shouldUseContentTitlePrefixIndex,
} from './content-search.util';
import {
    scanM3uSearchCandidates,
    type M3uPlaylistSearchRow,
} from './m3u-global-search';
import type { OperationControl } from './operation-control';
import type { DatabaseOperationPerformancePhaseCapture } from './performance-phase-capture';
import {
    deleteXtreamCacheRows,
    normalizeXtreamContentValues,
    rankSearchCandidates,
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';

export { scoreSearchTextMatch } from './content-search.util';

const DEFAULT_GLOBAL_SEARCH_LIMIT = 50;
const MAX_GLOBAL_SEARCH_LIMIT = 500;
const MAX_GLOBAL_SEARCH_CANDIDATE_LIMIT = 5000;

interface NormalizedGlobalSearchPagination {
    limit: number;
    offset: number;
}

interface ScoredGlobalSearchResult<
    T extends GlobalSearchResult = GlobalSearchResult,
> {
    result: T;
    score: number;
}

interface XtreamGlobalSearchCandidate {
    id: number;
    category_id: number;
    title: string;
    rating: string | null;
    added: string | null;
    poster_url: string | null;
    epg_channel_id: string | null;
    tv_archive: number | null;
    tv_archive_duration: number | null;
    direct_source: string | null;
    xtream_id: number;
    type: string;
    playlist_id: string;
    playlist_name: string;
}

interface ParsedM3uPlaylistItems {
    items?: unknown;
}

interface ParsedM3uPlaylistPayload {
    hiddenGroupTitles?: unknown;
    playlist?: ParsedM3uPlaylistItems;
    items?: unknown;
}

function normalizeSearchText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeGlobalSearchPagination(
    options?: GlobalSearchPaginationOptions | number
): NormalizedGlobalSearchPagination {
    const limitValue = typeof options === 'number' ? options : options?.limit;
    const offsetValue = typeof options === 'number' ? 0 : options?.offset;
    const limit = Number.isFinite(limitValue)
        ? Math.min(
              Math.max(Math.trunc(Number(limitValue)), 1),
              MAX_GLOBAL_SEARCH_LIMIT
          )
        : DEFAULT_GLOBAL_SEARCH_LIMIT;
    const offset = Number.isFinite(offsetValue)
        ? Math.max(Math.trunc(Number(offsetValue)), 0)
        : 0;

    return { limit, offset };
}

function compareScoredGlobalSearchResults(
    first: ScoredGlobalSearchResult,
    second: ScoredGlobalSearchResult
): number {
    const scoreCompare = first.score - second.score;
    if (scoreCompare !== 0) {
        return scoreCompare;
    }

    const playlistCompare = first.result.playlist_name.localeCompare(
        second.result.playlist_name
    );
    if (playlistCompare !== 0) {
        return playlistCompare;
    }

    const playlistIdCompare = first.result.playlist_id.localeCompare(
        second.result.playlist_id
    );
    if (playlistIdCompare !== 0) {
        return playlistIdCompare;
    }

    const titleCompare = first.result.title.localeCompare(second.result.title);
    if (titleCompare !== 0) {
        return titleCompare;
    }

    return String(first.result.id).localeCompare(String(second.result.id));
}

function paginateScoredResults<T extends GlobalSearchResult>(
    results: ScoredGlobalSearchResult<T>[],
    pagination: NormalizedGlobalSearchPagination
): T[] {
    return results
        .sort(compareScoredGlobalSearchResults)
        .slice(pagination.offset, pagination.offset + pagination.limit)
        .map((item) => item.result);
}

function getGlobalSearchCandidateLimit(): number {
    return MAX_GLOBAL_SEARCH_CANDIDATE_LIMIT;
}

/**
 * Per-word title conditions, AND-ed by the caller. A word's condition is the
 * AND of its token-group LIKE conditions; a punctuation-joined word ("A&E")
 * additionally matches as an intact contains pattern anywhere in the title
 * (issue #1161). Composing per word keeps the other words' constraints on
 * the compound arm, so "A&E HD" cannot fill the SQL candidate limit with
 * titles that only contain "A&E".
 */
function buildContentTitleSearchConditions(searchTerm: string) {
    let groupIndex = 0;

    return getSearchWordPlans(searchTerm)
        .map((plan) => {
            const tokenConditions = plan.tokenGroups
                .map((tokens) => {
                    const mode =
                        groupIndex === 0 && isShortSearchTokenGroup(tokens)
                            ? 'prefix'
                            : 'contains';
                    groupIndex += 1;
                    const likeConditions = tokens.flatMap((token) =>
                        buildLikePatterns(token, mode).map(
                            (pattern) =>
                                sql`${schema.content.title} LIKE ${pattern} ESCAPE '\\'`
                        )
                    );
                    return or(...likeConditions);
                })
                .filter((condition) => condition !== undefined);

            const tokenArm =
                tokenConditions.length > 0
                    ? and(...tokenConditions)
                    : undefined;
            if (plan.compound === null) {
                return tokenArm;
            }

            const compoundConditions = buildCompoundLikePatterns(
                plan.compound
            ).map(
                (pattern) =>
                    sql`${schema.content.title} LIKE ${pattern} ESCAPE '\\'`
            );
            return tokenArm === undefined
                ? or(...compoundConditions)
                : or(tokenArm, ...compoundConditions);
        })
        .filter((condition) => condition !== undefined);
}

function buildRawContentTitleSearchSql(searchTerm: string): SQL[] {
    return getSqlSearchTokenGroups(searchTerm).map((tokens, index) => {
        if (index === 0 && isShortSearchTokenGroup(tokens)) {
            return sql`(${sql.join(
                tokens.flatMap((token) =>
                    buildGlobPrefixPatterns(token).map(
                        (pattern) => sql`c.title GLOB ${pattern}`
                    )
                ),
                sql` OR `
            )})`;
        }

        return sql`(${sql.join(
            tokens.flatMap((token) =>
                buildLikePatterns(token).map(
                    (pattern) => sql`c.title LIKE ${pattern} ESCAPE '\\'`
                )
            ),
            sql` OR `
        )})`;
    });
}

/**
 * Contains-mode LIKE conditions for the non-compound words of the term,
 * applied on top of the compound FTS lookup so `A&E HD` only surfaces
 * candidates that also contain `hd` (the FTS phrase can only express the
 * compound word — trigram tokens need >= 3 chars).
 */
function buildCompoundResidualTitleSql(searchTerm: string): SQL[] {
    return getCompoundResidualTokenGroups(searchTerm).map(
        (tokens) =>
            sql`(${sql.join(
                tokens.flatMap((token) =>
                    buildLikePatterns(token).map(
                        (pattern) => sql`c.title LIKE ${pattern} ESCAPE '\\'`
                    )
                ),
                sql` OR `
            )})`
    );
}

function dedupeXtreamCandidatesById(
    candidates: XtreamGlobalSearchCandidate[]
): XtreamGlobalSearchCandidate[] {
    const seenIds = new Set<number>();

    return candidates.filter((candidate) => {
        if (seenIds.has(candidate.id)) {
            return false;
        }
        seenIds.add(candidate.id);
        return true;
    });
}

async function selectXtreamGlobalSearchCandidatesWithTitleIndex(
    db: AppDatabase,
    searchTerm: string,
    types: string[],
    excludeHidden: boolean,
    candidateLimit: number
): Promise<XtreamGlobalSearchCandidate[]> {
    const titleConditions = buildRawContentTitleSearchSql(searchTerm);
    if (titleConditions.length === 0 || types.length === 0) {
        return [];
    }

    return (await db.all(sql`
        SELECT
            c.id AS id,
            c.category_id AS category_id,
            c.title AS title,
            c.rating AS rating,
            c.added AS added,
            c.poster_url AS poster_url,
            c.epg_channel_id AS epg_channel_id,
            c.tv_archive AS tv_archive,
            c.tv_archive_duration AS tv_archive_duration,
            c.direct_source AS direct_source,
            c.xtream_id AS xtream_id,
            c.type AS type,
            cat.playlist_id AS playlist_id,
            p.name AS playlist_name
        FROM content AS c INDEXED BY idx_content_title
        INNER JOIN categories AS cat ON c.category_id = cat.id
        INNER JOIN playlists AS p ON cat.playlist_id = p.id
        WHERE c.type IN (${sql.join(
            types.map((type) => sql`${type}`),
            sql`, `
        )})
        AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
        AND ${sql.join(titleConditions, sql` AND `)}
        ${excludeHidden ? sql`AND cat.hidden = 0` : sql``}
        ${unlockedCategorySql()}
        ORDER BY c.title
        LIMIT ${candidateLimit}
    `)) as XtreamGlobalSearchCandidate[];
}

async function selectXtreamGlobalSearchCandidatesWithFts(
    db: AppDatabase,
    matchQuery: string,
    types: string[],
    excludeHidden: boolean,
    candidateLimit: number,
    residualTitleConditions: SQL[] = []
): Promise<XtreamGlobalSearchCandidate[]> {
    if (!matchQuery || types.length === 0) {
        return [];
    }

    return (await db.all(sql`
        SELECT
            c.id AS id,
            c.category_id AS category_id,
            c.title AS title,
            c.rating AS rating,
            c.added AS added,
            c.poster_url AS poster_url,
            c.epg_channel_id AS epg_channel_id,
            c.tv_archive AS tv_archive,
            c.tv_archive_duration AS tv_archive_duration,
            c.direct_source AS direct_source,
            c.xtream_id AS xtream_id,
            c.type AS type,
            cat.playlist_id AS playlist_id,
            p.name AS playlist_name
        FROM content_title_fts
        INNER JOIN content AS c ON c.id = content_title_fts.rowid
        INNER JOIN categories AS cat ON c.category_id = cat.id
        INNER JOIN playlists AS p ON cat.playlist_id = p.id
        WHERE content_title_fts MATCH ${matchQuery}
        AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
        AND c.type IN (${sql.join(
            types.map((type) => sql`${type}`),
            sql`, `
        )})
        ${
            residualTitleConditions.length > 0
                ? sql`AND ${sql.join(residualTitleConditions, sql` AND `)}`
                : sql``
        }
        ${excludeHidden ? sql`AND cat.hidden = 0` : sql``}
        ${unlockedCategorySql()}
        ORDER BY rank, c.title
        LIMIT ${candidateLimit}
    `)) as XtreamGlobalSearchCandidate[];
}

async function selectXtreamGlobalSearchCandidatesWithContentScan(
    db: AppDatabase,
    searchTerm: string,
    types: string[],
    excludeHidden: boolean,
    candidateLimit: number
): Promise<XtreamGlobalSearchCandidate[]> {
    const conditions = [
        enabledXtreamCatalogCondition(),
        inArray(
            schema.content.type,
            types as Array<'live' | 'movie' | 'series'>
        ),
        ...buildContentTitleSearchConditions(searchTerm),
    ];

    if (excludeHidden) {
        conditions.push(eq(schema.categories.hidden, false));
    }
    const unlockedCondition = unlockedCategoryCondition();
    if (unlockedCondition) {
        conditions.push(unlockedCondition);
    }

    return db
        .select({
            ...selectContentFields(),
            playlist_id: schema.categories.playlistId,
            playlist_name: schema.playlists.name,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .innerJoin(
            schema.playlists,
            eq(schema.categories.playlistId, schema.playlists.id)
        )
        .where(and(...conditions))
        .orderBy(schema.content.title)
        .limit(candidateLimit);
}

function asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }

    return value
        .map((item) => normalizeSearchText(item))
        .filter((item) => item.length > 0);
}

function hasGlobalSearchSource(
    sources: readonly GlobalSearchResultSource[] | undefined,
    source: GlobalSearchResultSource
): boolean {
    return !sources || sources.length === 0 || sources.includes(source);
}

function parseM3uPlaylistPayload(
    payload: string | null
): ParsedM3uPlaylistPayload | null {
    if (!payload) {
        return null;
    }

    try {
        const parsed = JSON.parse(payload) as unknown;
        return parsed && typeof parsed === 'object'
            ? (parsed as ParsedM3uPlaylistPayload)
            : null;
    } catch {
        return null;
    }
}

function normalizeM3uChannel(value: unknown): Channel | null {
    if (!value || typeof value !== 'object') {
        return null;
    }

    const source = value as Partial<Channel>;
    const url = normalizeSearchText(source.url);
    const name = normalizeSearchText(source.name);
    if (!url || !name) {
        return null;
    }

    return {
        id: normalizeSearchText(source.id) || url,
        url,
        name,
        group: {
            title: normalizeSearchText(source.group?.title),
        },
        tvg: {
            id: normalizeSearchText(source.tvg?.id),
            name: normalizeSearchText(source.tvg?.name),
            url: normalizeSearchText(source.tvg?.url),
            logo: normalizeSearchText(source.tvg?.logo),
            rec: normalizeSearchText(source.tvg?.rec),
        },
        epgParams: source.epgParams,
        timeshift: source.timeshift,
        catchup: source.catchup,
        http: {
            referrer: normalizeSearchText(source.http?.referrer),
            'user-agent': normalizeSearchText(source.http?.['user-agent']),
            origin: normalizeSearchText(source.http?.origin),
        },
        radio: normalizeSearchText(source.radio),
    };
}

function getM3uPayloadChannels(payload: ParsedM3uPlaylistPayload): Channel[] {
    const items = Array.isArray(payload.playlist?.items)
        ? payload.playlist?.items
        : Array.isArray(payload.items)
          ? payload.items
          : [];

    return items
        .map((item) => normalizeM3uChannel(item))
        .filter((item): item is Channel => item !== null);
}

function scoreM3uChannel(channel: Channel, searchTerm: string): number | null {
    const scores = [
        scoreSearchTextMatch(channel.name, searchTerm),
        scoreSearchTextMatch(channel.tvg.name, searchTerm),
        scoreSearchTextMatch(channel.group.title, searchTerm),
    ].filter((score): score is number => score !== null);

    return scores.length > 0 ? Math.min(...scores) : null;
}

function toM3uGlobalSearchResult(
    row: M3uPlaylistSearchRow,
    channel: Channel
): M3uGlobalSearchResult {
    return {
        source_type: GLOBAL_SEARCH_RESULT_SOURCES.M3u,
        content_type: GLOBAL_SEARCH_CONTENT_TYPES.Live,
        playlist_id: row.id,
        playlist_name: row.name,
        channel_id: channel.id,
        stream_url: channel.url,
        group_title: channel.group.title,
        radio: channel.radio,
        poster_url: channel.tvg.logo || null,
        channel,
        id: `${row.id}::${channel.id || channel.url}`,
        category_id: 'm3u',
        title: channel.name || channel.tvg.name || channel.url,
        rating: null,
        added: null,
        xtream_id: -1,
        type: GLOBAL_SEARCH_CONTENT_TYPES.Live,
    };
}

function buildScoredM3uGlobalSearchResults(
    rows: readonly M3uPlaylistSearchRow[],
    searchTerm: string,
    excludeHidden = false,
    maxResults = MAX_GLOBAL_SEARCH_CANDIDATE_LIMIT
): ScoredGlobalSearchResult<M3uGlobalSearchResult>[] {
    const results: ScoredGlobalSearchResult<M3uGlobalSearchResult>[] = [];

    for (const row of rows) {
        const payload = parseM3uPlaylistPayload(row.payload);
        if (!payload) {
            continue;
        }

        const fields = parseM3uPlaylistPayload(row.documentMeta ?? null);
        const hiddenGroups = new Set(
            asStringArray((fields ?? payload).hiddenGroupTitles)
        );
        for (const channel of getM3uPayloadChannels(payload)) {
            if (excludeHidden && hiddenGroups.has(channel.group.title)) {
                continue;
            }

            const score = scoreM3uChannel(channel, searchTerm);
            if (score === null) {
                continue;
            }

            results.push({
                result: toM3uGlobalSearchResult(row, channel),
                score,
            });

            if (results.length >= maxResults) {
                return results;
            }
        }
    }

    return results;
}

export function buildM3uGlobalSearchResults(
    rows: readonly M3uPlaylistSearchRow[],
    searchTerm: string,
    excludeHidden = false,
    options?: GlobalSearchPaginationOptions | number
): M3uGlobalSearchResult[] {
    return paginateScoredResults(
        buildScoredM3uGlobalSearchResults(rows, searchTerm, excludeHidden),
        normalizeGlobalSearchPagination(options)
    );
}

export type GlobalRecentlyAddedKind = 'all' | 'vod' | 'series';

function getRecentlyAddedContentTypes(
    kind: GlobalRecentlyAddedKind
): Array<'movie' | 'series'> {
    if (kind === 'vod') {
        return ['movie'];
    }

    if (kind === 'series') {
        return ['series'];
    }

    return ['movie', 'series'];
}

export async function hasContent(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): Promise<boolean> {
    const result = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type)
            )
        );

    return result[0].count > 0;
}

export async function getContent(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    capturePhase?: DatabaseOperationPerformancePhaseCapture
) {
    const fields = selectContentFields();
    const baseQuery = db
        .select(
            type === 'live'
                ? fields
                : { ...fields, catalog_added: schema.content.catalogAdded }
        )
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type),
                enabledXtreamCatalogCondition(),
                unlockedCategoryCondition()
            )
        );

    const query =
        type === 'live'
            ? baseQuery.orderBy(asc(schema.content.id))
            : baseQuery.orderBy(desc(schema.content.added));

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
              async () => query,
              (rows) => ({ itemCount: rows.length })
          )
        : query;
}

export type RecentlyAddedPlaylistType =
    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';

export async function getGlobalRecentlyAdded(
    db: AppDatabase,
    kind: GlobalRecentlyAddedKind = 'all',
    limit = 200,
    playlistType?: RecentlyAddedPlaylistType
) {
    const normalizedLimit = Number.isFinite(limit)
        ? Math.min(Math.max(Math.trunc(limit), 1), 200)
        : 200;

    const contentTypes = getRecentlyAddedContentTypes(kind);

    if (contentTypes.length > 1) {
        const rows = await Promise.all(
            contentTypes.map((type) =>
                getGlobalRecentlyAddedByType(
                    db,
                    type,
                    normalizedLimit,
                    playlistType
                )
            )
        );

        return rows
            .flat()
            .sort(
                (left, right) =>
                    getRecentlyAddedSortValue(right) -
                    getRecentlyAddedSortValue(left)
            )
            .slice(0, normalizedLimit);
    }

    return getGlobalRecentlyAddedByType(
        db,
        contentTypes[0],
        normalizedLimit,
        playlistType
    );
}

function getRecentlyAddedSortValue(item: {
    added?: string | null;
    added_at?: string | null;
}): number {
    const value = Number(item.added_at || item.added || 0);

    return Number.isFinite(value) ? value : 0;
}

function getGlobalRecentlyAddedByType(
    db: AppDatabase,
    type: 'movie' | 'series',
    limit: number,
    playlistType?: RecentlyAddedPlaylistType
) {
    const whereConditions = [
        enabledXtreamCatalogCondition(),
        eq(schema.content.type, type),
        eq(schema.categories.hidden, false),
        unlockedCategoryCondition(),
        sql`${schema.content.added} <> ''`,
        sql`${schema.content.added} <= ${getXtreamRecentlyAddedMaxEpochSeconds()}`,
    ];

    if (playlistType) {
        whereConditions.push(eq(schema.playlists.type, playlistType));
    }

    // Sort by `added` directly. Xtream import and DB startup migrations
    // normalize recently-added epochs to 10-digit seconds strings, so
    // lexicographic sort is equivalent to numeric sort. Wrapping the column in
    // CAST(... AS INTEGER) blocks SQLite from using idx_content_type_added and
    // forces a full table scan + sort on the entire content table (often 100k+
    // rows) on every dashboard load.
    return db
        .select({
            ...selectContentFields(),
            added_at: schema.content.added,
            playlist_id: schema.playlists.id,
            playlist_name: schema.playlists.name,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .innerJoin(
            schema.playlists,
            eq(schema.categories.playlistId, schema.playlists.id)
        )
        .where(and(...whereConditions))
        .orderBy(desc(schema.content.added))
        .limit(limit);
}

type XtreamContentSource = Record<string, unknown> & {
    category_id?: string | number;
    rating?: string | number;
    rating_imdb?: string;
    last_modified?: string;
    added?: string;
    stream_icon?: string;
    poster?: string;
    cover?: string;
    name?: string;
    title?: string;
    epg_channel_id?: string;
    tv_archive?: string | number;
    tv_archive_duration?: string | number;
    direct_source?: string;
    series_id?: string | number;
    stream_id?: string | number;
};

function toXtreamContentValue(
    stream: Record<string, unknown>,
    type: 'live' | 'movie' | 'series',
    categoryMap: Map<number, number>
): XtreamContentValue | null {
    const source = stream as XtreamContentSource;
    const streamCategoryId =
        type === 'series'
            ? parseInt(String(source.category_id || '0'))
            : parseInt(String(source.category_id));

    const categoryId = categoryMap.get(streamCategoryId);
    if (!categoryId) {
        return null;
    }

    const title =
        type === 'series'
            ? source.title ||
              source.name ||
              `Unknown Series ${source.series_id ?? ''}`.trim()
            : source.name ||
              source.title ||
              `Unknown Stream ${source.stream_id ?? ''}`.trim();

    return {
        categoryId,
        title,
        rating: String(source.rating || source.rating_imdb || ''),
        added: toXtreamRecentlyAddedEpochSeconds(
            type === 'series'
                ? source.last_modified || source.added
                : source.added || source.last_modified
        ),
        catalogAdded:
            type === 'live'
                ? undefined
                : xtreamCatalogTimestamp(source, type === 'series'),
        posterUrl: String(
            source.stream_icon || source.poster || source.cover || ''
        ),
        epgChannelId:
            type === 'live'
                ? String(source.epg_channel_id ?? '').trim() || null
                : null,
        tvArchive:
            type === 'live'
                ? Number.parseInt(String(source.tv_archive ?? '0'), 10) || 0
                : null,
        tvArchiveDuration:
            type === 'live'
                ? Number.parseInt(
                      String(source.tv_archive_duration ?? '0'),
                      10
                  ) || 0
                : null,
        directSource:
            type === 'live'
                ? String(source.direct_source ?? '').trim() || null
                : null,
        xtreamId:
            type === 'series'
                ? parseInt(String(source.series_id || '0'))
                : parseInt(String(source.stream_id || '0')),
        type,
    };
}

export async function saveContent(
    db: AppDatabase,
    playlistId: string,
    streams: Array<Record<string, unknown>>,
    type: 'live' | 'movie' | 'series',
    control?: OperationControl,
    capturePhase?: DatabaseOperationPerformancePhaseCapture
): Promise<{ success: boolean; count: number }> {
    const dbType =
        type === 'series' ? 'series' : type === 'movie' ? 'movies' : 'live';

    const existingContent = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType),
                eq(schema.content.type, type)
            )
        );

    if ((existingContent[0]?.count ?? 0) > 0) {
        return { success: true, count: existingContent[0].count };
    }

    const categoriesQuery = db
        .select({
            id: schema.categories.id,
            xtreamId: schema.categories.xtreamId,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType)
            )
        );

    const categories = capturePhase
        ? await capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
              async () => categoriesQuery,
              (rows) => ({ itemCount: rows.length })
          )
        : await categoriesQuery;
    const values = capturePhase
        ? capturePhase.captureSync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.NORMALIZE_CONTENT,
              () =>
                  normalizeXtreamContentValues(
                      streams,
                      type,
                      categories,
                      toXtreamContentValue
                  ),
              (result) => ({ itemCount: result.length })
          )
        : normalizeXtreamContentValues(
              streams,
              type,
              categories,
              toXtreamContentValue
          );

    // A process exit between commits must leave recoverable unfinished state.
    await setAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`,
        'importing'
    );

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
              () => writeXtreamContentValues(db, values, control),
              (result) => ({ itemCount: result.count })
          )
        : writeXtreamContentValues(db, values, control);
}

export async function clearXtreamImportCache(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    capturePhase?: DatabaseOperationPerformancePhaseCapture
): Promise<{ success: boolean }> {
    const dbType =
        type === 'series' ? 'series' : type === 'movie' ? 'movies' : 'live';

    const categoryRows = await db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType)
            )
        );

    const categoryIds = categoryRows.map((category) => category.id);
    if (categoryIds.length === 0) {
        return capturePhase
            ? capturePhase.captureAsync(
                  XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
                  async () => ({ success: true }),
                  () => ({ itemCount: 0 })
              )
            : { success: true };
    }

    reconcileFavoriteIdentity(
        db,
        and(
            eq(schema.favorites.playlistId, playlistId),
            eq(schema.favorites.type, type)
        )
    );

    // Count and delete stay scoped to the captured ids, not to the
    // playlist/type predicate, so a category a concurrent import creates
    // between the read and the delete survives.
    const contentRowCounts = await countContentRowsByCategory(
        db,
        inArray(schema.categories.id, categoryIds)
    );

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
              () => deleteXtreamCacheRows(db, contentRowCounts, categoryIds),
              () => ({
                  itemCount:
                      sumCategoryRowCounts(contentRowCounts) +
                      categoryIds.length,
              })
          )
        : deleteXtreamCacheRows(db, contentRowCounts, categoryIds);
}

/**
 * Contains-mode LIKE conditions for short (<3 char) search token groups that
 * trigram FTS cannot index, applied in SQL before LIMIT so multi-word queries
 * like `Arena HD` do not fill the candidate window with non-HD matches.
 */
function buildShortTokenResidualTitleSql(searchTerm: string): SQL[] {
    return getSqlSearchTokenGroups(searchTerm)
        .filter((tokens) => isShortSearchTokenGroup(tokens))
        .map(
            (tokens) =>
                sql`(${sql.join(
                    tokens.flatMap((token) =>
                        buildLikePatterns(token).map(
                            (pattern) =>
                                sql`c.title LIKE ${pattern} ESCAPE '\\'`
                        )
                    ),
                    sql` OR `
                )})`
        );
}

function isPlaylistFtsSearchEnabled(): boolean {
    return process.env['IPTVNATOR_DISABLE_PLAYLIST_FTS_SEARCH'] !== '1';
}

async function isContentTitleFtsReady(db: AppDatabase): Promise<boolean> {
    const rows = (await db.all(sql`
        SELECT value FROM app_state
        WHERE key = ${CONTENT_TITLE_FTS_MIGRATION_KEY}
        LIMIT 1
    `)) as Array<{ value?: string }>;
    return rows[0]?.value === 'done';
}

async function selectPlaylistSearchCandidatesWithFts(
    db: AppDatabase,
    playlistId: string,
    matchQuery: string,
    types: string[],
    excludeHidden: boolean,
    candidateLimit: number,
    residualTitleConditions: SQL[] = []
) {
    return (await db.all(sql`
        SELECT
            c.id AS id,
            c.category_id AS category_id,
            c.title AS title,
            c.rating AS rating,
            c.added AS added,
            c.poster_url AS poster_url,
            c.epg_channel_id AS epg_channel_id,
            c.tv_archive AS tv_archive,
            c.tv_archive_duration AS tv_archive_duration,
            c.direct_source AS direct_source,
            c.xtream_id AS xtream_id,
            c.type AS type
        FROM content_title_fts
        INNER JOIN content AS c ON c.id = content_title_fts.rowid
        INNER JOIN categories AS cat ON c.category_id = cat.id
        WHERE content_title_fts MATCH ${matchQuery}
        AND cat.playlist_id = ${playlistId}
        AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
        AND c.type IN (${sql.join(
            types.map((type) => sql`${type}`),
            sql`, `
        )})
        ${
            residualTitleConditions.length > 0
                ? sql`AND ${sql.join(residualTitleConditions, sql` AND `)}`
                : sql``
        }
        ${excludeHidden ? sql`AND cat.hidden = 0` : sql``}
        ${unlockedCategorySql()}
        ORDER BY rank, c.title
        LIMIT ${candidateLimit}
    `)) as Array<{
        id: number;
        category_id: number;
        title: string;
        rating: string | null;
        added: string | null;
        poster_url: string | null;
        epg_channel_id: string | null;
        tv_archive: number | null;
        tv_archive_duration: number | null;
        direct_source: string | null;
        xtream_id: number;
        type: 'live' | 'movie' | 'series';
    }>;
}

export async function searchContent(
    db: AppDatabase,
    playlistId: string,
    searchTerm: string,
    types: string[],
    excludeHidden = false,
    capturePhase?: DatabaseOperationPerformancePhaseCapture
) {
    if (!types || types.length === 0 || !normalizeSearchMatchText(searchTerm)) {
        return [];
    }

    const executeContentScan = () => {
        const conditions = [
            enabledXtreamCatalogCondition(),
            eq(schema.categories.playlistId, playlistId),
            inArray(
                schema.content.type,
                types as Array<'live' | 'movie' | 'series'>
            ),
            ...buildContentTitleSearchConditions(searchTerm),
        ];

        if (excludeHidden) {
            conditions.push(eq(schema.categories.hidden, false));
        }
        const unlockedCondition = unlockedCategoryCondition();
        if (unlockedCondition) {
            conditions.push(unlockedCondition);
        }

        return db
            .select(selectContentFields())
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(and(...conditions))
            .limit(200);
    };

    const runQuery = async () => {
        if (
            isPlaylistFtsSearchEnabled() &&
            shouldUseContentTitleFts(searchTerm) &&
            typeof db.all === 'function'
        ) {
            try {
                if (await isContentTitleFtsReady(db)) {
                    return await selectPlaylistSearchCandidatesWithFts(
                        db,
                        playlistId,
                        buildContentTitleFtsMatchQuery(searchTerm),
                        types,
                        excludeHidden,
                        200,
                        buildShortTokenResidualTitleSql(searchTerm)
                    );
                }
            } catch {
                return executeContentScan();
            }
        }
        return executeContentScan();
    };

    const candidates = capturePhase
        ? await capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_SEARCH_QUERY,
              runQuery,
              (rows) => ({ itemCount: rows.length })
          )
        : await runQuery();

    return capturePhase
        ? capturePhase.captureSync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.NORMALIZE_SEARCH_RANK,
              () => rankSearchCandidates(candidates, searchTerm),
              (result) => ({ itemCount: result.length })
          )
        : rankSearchCandidates(candidates, searchTerm);
}

export async function globalSearch(
    db: AppDatabase,
    searchTerm: string,
    types: string[],
    excludeHidden = false,
    sources?: GlobalSearchResultSource[],
    options?: GlobalSearchPaginationOptions
): Promise<GlobalSearchResult[]> {
    if (!types || types.length === 0 || !normalizeSearchMatchText(searchTerm)) {
        return [];
    }

    const pagination = normalizeGlobalSearchPagination(options);
    const candidateLimit = getGlobalSearchCandidateLimit();
    const results: ScoredGlobalSearchResult[] = [];

    if (hasGlobalSearchSource(sources, GLOBAL_SEARCH_RESULT_SOURCES.Xtream)) {
        let candidates: XtreamGlobalSearchCandidate[];

        if (shouldUseContentTitlePrefixIndex(searchTerm)) {
            candidates = await selectXtreamGlobalSearchCandidatesWithTitleIndex(
                db,
                searchTerm,
                types,
                excludeHidden,
                candidateLimit
            );

            // The prefix arm only sees titles that start with the short first
            // token ("A&E" -> GLOB 'a*'), so a compound word like "a&e" is
            // additionally looked up as a trigram FTS substring to reach
            // titles such as "US: A&E" (issue #1161). The non-compound words
            // of the query stay applied as LIKE conditions so this arm cannot
            // fill the candidate limit with compound-only matches.
            const compoundMatchQuery = buildCompoundFtsMatchQuery(searchTerm);
            if (compoundMatchQuery) {
                try {
                    const compoundCandidates =
                        await selectXtreamGlobalSearchCandidatesWithFts(
                            db,
                            compoundMatchQuery,
                            types,
                            excludeHidden,
                            candidateLimit,
                            buildCompoundResidualTitleSql(searchTerm)
                        );
                    candidates = dedupeXtreamCandidatesById([
                        ...candidates,
                        ...compoundCandidates,
                    ]);
                } catch {
                    candidates =
                        await selectXtreamGlobalSearchCandidatesWithContentScan(
                            db,
                            searchTerm,
                            types,
                            excludeHidden,
                            candidateLimit
                        );
                }
            }
        } else if (shouldUseContentTitleFts(searchTerm)) {
            try {
                candidates = await selectXtreamGlobalSearchCandidatesWithFts(
                    db,
                    buildContentTitleFtsMatchQuery(searchTerm),
                    types,
                    excludeHidden,
                    candidateLimit
                );
            } catch {
                candidates =
                    await selectXtreamGlobalSearchCandidatesWithContentScan(
                        db,
                        searchTerm,
                        types,
                        excludeHidden,
                        candidateLimit
                    );
            }
        } else {
            candidates =
                await selectXtreamGlobalSearchCandidatesWithContentScan(
                    db,
                    searchTerm,
                    types,
                    excludeHidden,
                    candidateLimit
                );
        }

        results.push(
            ...candidates
                .map(
                    (
                        item
                    ): ScoredGlobalSearchResult<XtreamGlobalSearchResult> | null => {
                        const score = scoreSearchTextMatch(
                            item.title ?? '',
                            searchTerm
                        );
                        if (score === null) {
                            return null;
                        }

                        return {
                            score,
                            result: {
                                ...item,
                                source_type:
                                    GLOBAL_SEARCH_RESULT_SOURCES.Xtream,
                                content_type:
                                    item.type as GlobalSearchContentType,
                                type: item.type as GlobalSearchContentType,
                            },
                        };
                    }
                )
                .filter(
                    (
                        item
                    ): item is ScoredGlobalSearchResult<XtreamGlobalSearchResult> =>
                        item !== null
                )
        );
    }

    if (
        types.includes(GLOBAL_SEARCH_CONTENT_TYPES.Live) &&
        hasGlobalSearchSource(sources, GLOBAL_SEARCH_RESULT_SOURCES.M3u)
    ) {
        let remaining = candidateLimit;
        for await (const rows of scanM3uSearchCandidates(
            db,
            searchTerm,
            candidateLimit
        )) {
            const matches = buildScoredM3uGlobalSearchResults(
                rows,
                searchTerm,
                excludeHidden,
                remaining
            );
            results.push(...matches);
            remaining -= matches.length;
            if (remaining === 0) {
                break;
            }
        }
    }

    return paginateScoredResults(results, pagination);
}
