import { epgLogger } from '../util/epg-logger';
import type { Database } from 'better-sqlite3';
import {
    and,
    asc,
    desc,
    eq,
    getTableColumns,
    inArray,
    isNotNull,
    isNull,
    or,
    sql,
    type SQL,
} from 'drizzle-orm';
import {
    ElectronBridgeEpgLookupOptions,
    EpgChannelMetadata,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import type { ElectronBridgeEpgChannelListResult } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database/database.types';
import { isEpgBatchFastPathEnabled } from '../database/operations/epg-mapping.operations';
import { chunkValues } from '../database/operations/operation-control';
import * as schema from '../database/schema';
import {
    indexEpgChannelCandidates,
    resolveEpgChannelCandidate,
    resolveEpgChannelName,
    type EpgChannelCandidate,
} from './epg-channel-candidate-index.util';
import { epgTimePrefilterBounds } from './epg-guide-window.util';
import {
    currentProgramColumns,
    currentProgramTable,
    epgProgrammeSlotKey,
    epgSlotInstant,
    epgSlotUtc,
    epgStartBelowBound,
    epgStopAboveBound,
    isValidEpgProgram,
    toEpgProgramFromRow,
} from './epg-program-row.util';

interface EpgProgramSelectRow {
    id: number;
    channelId: string;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    iconUrl: string | null;
    rating: string | null;
    episodeNum: string | null;
}

type EpgDatabase = AppDatabase & { $client?: Database };
type EpgChannelRow = typeof schema.epgChannels.$inferSelect;

/**
 * Max channel keys per candidate-lookup query. The query binds each key up to
 * four times (raw id / raw displayName / LOWER(id) / LOWER(displayName)), so we
 * chunk to stay well under SQLite's `SQLITE_LIMIT_VARIABLE_NUMBER` (32766) even
 * for very large playlists — at 500 that's ~2k bound parameters per statement.
 */
const CHANNEL_LOOKUP_CHUNK_SIZE = 500;

/** SQLite's default `SQLITE_LIMIT_VARIABLE_NUMBER`. */
const SQLITE_MAX_BOUND_PARAMETERS = 32_766;

/**
 * Bound parameters every current-programme query adds besides the channel ids:
 * the exact and widened airing bounds plus the LIMIT. The source scope adds one per
 * source URL, or the single `''` of the legacy-source condition.
 */
const CURRENT_PROGRAM_FIXED_PARAMETERS = 7;

/** Maximum distinct programmes in the ordinary single-channel window. */
export const CHANNEL_SCHEDULE_LIMIT = 500;
/** Of those, the slots always left for the past (catch-up), nearest first. */
export const CHANNEL_SCHEDULE_PAST_SLOTS = 250;
export class EpgQueryService {
    constructor(
        private readonly loggerLabel = '[EPG Events]',
        /** The schedule window's clock; injectable for tests. */
        private readonly nowMs: () => number = () => Date.now(),
        /**
         * The connection to read from. Injected, never imported: this class
         * also runs in the read-only SQLite worker, whose bundle must not
         * load the main-process connection module (it imports native SQLite
         * eagerly; see sqlite-db-worker.md, Worker runtime).
         */
        private readonly getDb: () => Promise<EpgDatabase> = () =>
            Promise.reject(new Error('EPG query service has no database'))
    ) {}

    async getChannelPrograms(
        channelId: string,
        options: ElectronBridgeEpgLookupOptions = {}
    ): Promise<EpgProgram[]> {
        try {
            const db = await this.getDb();
            let trimmedChannelId = channelId.trim();
            const sourceUrls = this.normalizeSourceUrls(options.sourceUrls);

            if (!trimmedChannelId) {
                return [];
            }

            // Check for manual EPG mapping — if a user has mapped this
            // channel key to a different EPG channel ID, use the mapped
            // ID for all subsequent lookups.
            const mapped = await this.getMapping(db, trimmedChannelId);
            if (mapped) {
                trimmedChannelId = mapped;
            }

            const now = this.toAiringInstantIso(options.nowMs);
            const archiveDays = options.archiveDays ?? 0;
            const selectSchedule = async (id: string) => {
                const programs = await this.selectChannelScheduleWindow(
                    db,
                    id,
                    sourceUrls,
                    now,
                    { archiveDays }
                );
                if (programs.length > 0 || sourceUrls.length === 0)
                    return programs;
                return this.selectChannelScheduleWindow(
                    db,
                    id,
                    sourceUrls,
                    now,
                    { archiveDays, legacyOnly: true }
                );
            };

            let results = await selectSchedule(trimmedChannelId);

            if (results.length > 0) {
                return this.toEpgPrograms(results);
            }

            let channel = await this.selectChannelById(
                db,
                trimmedChannelId,
                sourceUrls
            );
            if (channel.length === 0) {
                channel = await this.selectLegacyChannelById(
                    db,
                    trimmedChannelId,
                    sourceUrls
                );
            }

            if (channel.length > 0) {
                results = await selectSchedule(channel[0].id);

                if (results.length > 0) {
                    return this.toEpgPrograms(results);
                }
            }

            const namedChannel =
                (await this.selectChannelByDisplayName(
                    db,
                    trimmedChannelId,
                    sourceUrls
                )) ??
                (await this.selectChannelByDisplayName(
                    db,
                    trimmedChannelId,
                    sourceUrls,
                    { legacyOnly: true }
                ));

            if (namedChannel) {
                results = await selectSchedule(namedChannel.id);

                return this.toEpgPrograms(results);
            }

            return [];
        } catch (error) {
            epgLogger.error(
                this.loggerLabel,
                'Error getting channel programs:',
                error
            );
            if (options?.rejectOnError === true)
                throw new Error('XMLTV schedule unavailable');
            return [];
        }
    }

    async getCurrentProgramsBatch(
        channelIds: string[],
        options: { sourceUrls?: string[]; nowMs?: number } = {},
        /**
         * `throw` hands a failed read to the caller instead of answering
         * with what was found so far: the read-only worker uses it so main
         * can repeat the read on its own connection.
         */
        onFailure: 'partial' | 'throw' = 'partial'
    ): Promise<Record<string, EpgProgram | null>> {
        const result: Record<string, EpgProgram | null> = {};
        if (!Array.isArray(channelIds) || channelIds.length === 0) {
            return result;
        }

        const validIds = Array.from(
            new Set(
                channelIds
                    .map((id) => id?.trim())
                    .filter((id): id is string => Boolean(id))
            )
        );
        if (validIds.length === 0) {
            return result;
        }

        try {
            const db = await this.getDb();
            if (
                isEpgBatchFastPathEnabled() &&
                validIds.length > CHANNEL_LOOKUP_CHUNK_SIZE &&
                !(await this.hasAnyEpgPrograms(db))
            ) {
                for (const channelId of validIds) {
                    result[channelId] = null;
                }
                return result;
            }
            const now = this.toAiringInstantIso(options.nowMs);
            const sourceUrls = this.normalizeSourceUrls(options.sourceUrls);

            this.assignCurrentProgramRows(
                result,
                await this.selectCurrentProgramsForChannelIds(
                    db,
                    validIds,
                    now,
                    sourceUrls
                )
            );

            let unmatchedIds = validIds.filter((id) => !(id in result));
            if (unmatchedIds.length > 0) {
                this.assignCurrentProgramRows(
                    result,
                    await this.selectCurrentProgramsForChannelIds(
                        db,
                        unmatchedIds,
                        now,
                        sourceUrls,
                        { legacyOnly: true }
                    )
                );
            }

            unmatchedIds = validIds.filter((id) => !(id in result));
            if (unmatchedIds.length > 0) {
                const scopedCandidates =
                    await this.selectChannelLookupCandidates(
                        db,
                        unmatchedIds,
                        sourceUrls
                    );
                const scopedIndex = indexEpgChannelCandidates(scopedCandidates);
                const unresolvedIds = unmatchedIds.filter(
                    (channelId) =>
                        !resolveEpgChannelCandidate(scopedIndex, channelId)
                );
                const candidateIndex =
                    unresolvedIds.length > 0
                        ? indexEpgChannelCandidates([
                              ...scopedCandidates,
                              ...(await this.selectChannelLookupCandidates(
                                  db,
                                  unresolvedIds,
                                  sourceUrls,
                                  { legacyOnly: true }
                              )),
                          ])
                        : scopedIndex;
                const candidateIdsByRequestedId = new Map<string, string>();
                for (const channelId of unmatchedIds) {
                    const candidate = resolveEpgChannelCandidate(
                        candidateIndex,
                        channelId
                    );
                    if (candidate) {
                        candidateIdsByRequestedId.set(channelId, candidate.id);
                    }
                }

                const candidateIds = Array.from(
                    new Set(candidateIdsByRequestedId.values())
                );
                const matchedCandidateIds =
                    this.assignCandidateCurrentProgramRows(
                        result,
                        candidateIdsByRequestedId,
                        await this.selectCurrentProgramsForChannelIds(
                            db,
                            candidateIds,
                            now,
                            sourceUrls
                        )
                    );
                const unresolvedCandidateIds = candidateIds.filter(
                    (candidateId) => !matchedCandidateIds.has(candidateId)
                );
                this.assignCandidateCurrentProgramRows(
                    result,
                    candidateIdsByRequestedId,
                    await this.selectCurrentProgramsForChannelIds(
                        db,
                        unresolvedCandidateIds,
                        now,
                        sourceUrls,
                        { legacyOnly: true }
                    )
                );

                // Unscoped fallback (mirror the timeline): a candidate resolved
                // by id/display-name but whose programmes are tagged with a
                // source_url outside the active scope — e.g. multi-source EPG
                // imports where epg_channels.source_url and epg_programs.source_url
                // disagree — would otherwise stay empty in the list while the
                // timeline (which never scopes by source) shows it. Retry only
                // the still-unresolved resolved-candidate ids against all sources.
                if (sourceUrls.length > 0) {
                    const pendingCandidateIds = this.pendingCandidateIds(
                        candidateIdsByRequestedId,
                        result
                    );
                    if (pendingCandidateIds.length > 0) {
                        this.assignCandidateCurrentProgramRows(
                            result,
                            candidateIdsByRequestedId,
                            await this.selectCurrentProgramsForChannelIds(
                                db,
                                pendingCandidateIds,
                                now,
                                []
                            )
                        );
                    }
                }
            }

            for (const channelId of validIds) {
                result[channelId] ??= null;
            }
            return result;
        } catch (error) {
            if (onFailure === 'throw') throw error;
            epgLogger.error(
                this.loggerLabel,
                'Error getting batch current programs:',
                error
            );
            return result;
        }
    }

    async getAllChannels(): Promise<ElectronBridgeEpgChannelListResult> {
        try {
            const db = await this.getDb();
            const channels = await db
                .select({
                    id: schema.epgChannels.id,
                    displayName: schema.epgChannels.displayName,
                })
                .from(schema.epgChannels)
                .orderBy(schema.epgChannels.displayName);
            const aliases = await db
                .select({
                    id: schema.epgChannelNames.channelId,
                    displayName: schema.epgChannelNames.displayName,
                })
                .from(schema.epgChannelNames)
                .orderBy(schema.epgChannelNames.displayName);
            const namesById = new Map<string, Set<string>>();
            for (const channel of [...channels, ...aliases]) {
                const names = namesById.get(channel.id) ?? new Set<string>();
                names.add(channel.displayName);
                namesById.set(channel.id, names);
            }
            const indexedChannels = [...namesById].flatMap(([id, names]) =>
                [...names].map((displayName) => ({ id, displayName }))
            );
            indexedChannels.sort(
                (left, right) =>
                    left.displayName.localeCompare(right.displayName) ||
                    left.id.localeCompare(right.id)
            );

            return { channels: indexedChannels, programs: [] };
        } catch (error) {
            epgLogger.error(
                this.loggerLabel,
                'Error getting all channels:',
                error
            );
            return { channels: [], programs: [] };
        }
    }

    /**
     * Resolve channel lookup keys to XMLTV channel metadata. Throws on a
     * database failure so callers that must tell "no match" apart from "could
     * not look up" (the guide's coverage read) can fail open.
     */
    async resolveChannelMetadata(
        channelIds: string[],
        options: { sourceUrls?: string[] } = {}
    ): Promise<Record<string, EpgChannelMetadata | null>> {
        const normalizedChannelIds =
            this.normalizeChannelLookupKeys(channelIds);

        if (normalizedChannelIds.length === 0) {
            return {};
        }

        const db = await this.getDb();
        const sourceUrls = this.normalizeSourceUrls(options.sourceUrls);
        const candidates = await this.selectChannelMetadataCandidates(
            db,
            normalizedChannelIds,
            sourceUrls
        );
        let index = indexEpgChannelCandidates(candidates);
        if (sourceUrls.length > 0) {
            const missingChannelIds = normalizedChannelIds.filter(
                (channelId) => !resolveEpgChannelCandidate(index, channelId)
            );
            if (missingChannelIds.length > 0) {
                index = indexEpgChannelCandidates([
                    ...candidates,
                    ...(await this.selectChannelMetadataCandidates(
                        db,
                        missingChannelIds,
                        sourceUrls,
                        { legacyOnly: true }
                    )),
                ]);
            }
        }

        return Object.fromEntries(
            normalizedChannelIds.map((channelId) => {
                const match = resolveEpgChannelCandidate(index, channelId);
                if (!match) return [channelId, null];
                const { id, displayName, iconUrl } = match;
                return [channelId, { id, displayName, iconUrl }];
            })
        );
    }

    /** Fail-soft variant of `resolveChannelMetadata`: a failure logs and answers `{}`. */
    async getChannelMetadata(
        channelIds: string[],
        options: { sourceUrls?: string[] } = {}
    ): Promise<Record<string, EpgChannelMetadata | null>> {
        try {
            return await this.resolveChannelMetadata(channelIds, options);
        } catch (error) {
            epgLogger.error(
                this.loggerLabel,
                'Error getting channel metadata:',
                error
            );
            return {};
        }
    }

    private normalizeChannelLookupKeys(channelIds: string[]): string[] {
        return Array.from(
            new Set(
                channelIds
                    .map((channelId) => channelId.trim())
                    .filter((channelId) => channelId.length > 0)
            )
        );
    }

    private normalizeSourceUrls(sourceUrls?: string[]): string[] {
        return Array.from(
            new Set(
                (sourceUrls ?? [])
                    .map((sourceUrl) => sourceUrl.trim())
                    .filter((sourceUrl) => sourceUrl.length > 0)
            )
        );
    }

    private assignCurrentProgramRows(
        result: Record<string, EpgProgram | null>,
        rows: EpgProgramSelectRow[]
    ): Set<string> {
        const matchedChannelIds = new Set<string>();
        for (const row of rows) {
            if (result[row.channelId]) {
                continue;
            }

            const program = toEpgProgramFromRow(row);
            if (isValidEpgProgram(program)) {
                result[row.channelId] = program;
                matchedChannelIds.add(row.channelId);
            }
        }
        return matchedChannelIds;
    }

    /**
     * Resolved candidate ids whose requested channel still has no programme in
     * `result` — i.e. the channel was matched to an epg_channels row but no
     * in-scope current programme was found for it yet.
     */
    private pendingCandidateIds(
        candidateIdsByRequestedId: Map<string, string>,
        result: Record<string, EpgProgram | null>
    ): string[] {
        const pending = new Set<string>();
        for (const [requestedId, candidateId] of candidateIdsByRequestedId) {
            if (!result[requestedId]) {
                pending.add(candidateId);
            }
        }
        return Array.from(pending);
    }

    private assignCandidateCurrentProgramRows(
        result: Record<string, EpgProgram | null>,
        candidateIdsByRequestedId: Map<string, string>,
        rows: EpgProgramSelectRow[]
    ): Set<string> {
        // Several requested keys can resolve to one candidate (e.g. duplicate
        // stream names); group them once instead of scanning every pair per row.
        const requestedIdsByCandidateId = new Map<string, string[]>();
        for (const [requestedId, candidateId] of candidateIdsByRequestedId) {
            const requestedIds = requestedIdsByCandidateId.get(candidateId);
            if (requestedIds) {
                requestedIds.push(requestedId);
            } else {
                requestedIdsByCandidateId.set(candidateId, [requestedId]);
            }
        }

        const matchedCandidateIds = new Set<string>();
        for (const row of rows) {
            const program = toEpgProgramFromRow(row);
            if (!isValidEpgProgram(program)) {
                continue;
            }

            for (const requestedId of requestedIdsByCandidateId.get(
                row.channelId
            ) ?? []) {
                if (result[requestedId]) {
                    continue;
                }

                result[requestedId] = program;
                matchedCandidateIds.add(row.channelId);
            }
        }
        return matchedCandidateIds;
    }

    /**
     * A channel's schedule around now, oldest first: the upcoming programmes
     * (the one airing included) and the nearest past ones, together capped
     * at `CHANNEL_SCHEDULE_LIMIT`, with additional past slots for any
     * larger advertised catch-up window. Identical slots collapse before
     * applying either the time window or the row limits.
     */
    private async selectChannelScheduleWindow(
        db: EpgDatabase,
        channelId: string,
        sourceUrls: string[],
        now: string,
        options: { archiveDays: number; legacyOnly?: boolean }
    ): Promise<EpgProgramSelectRow[]> {
        const { channelId: channel, start, stop, title } = schema.epgPrograms;
        // SQLite's single MAX picks the source row with the latest valid
        // stop. A slot on both sides of now therefore belongs to one half.
        const startTime = epgSlotInstant(start);
        const stopTime = epgSlotInstant(stop);
        const ended = sql`max(${stopTime}) < julianday(${now})`;
        const select = (when: SQL, order: SQL) =>
            db
                .select({
                    ...getTableColumns(schema.epgPrograms),
                    start: epgSlotUtc(startTime),
                    stop: epgSlotUtc(stopTime),
                })
                .from(schema.epgPrograms)
                .where(
                    this.withProgramSourceScope(
                        sql`${eq(channel, channelId)}
                            AND ${stopTime} > ${startTime}`,
                        sourceUrls,
                        options
                    )
                )
                .groupBy(channel, startTime, title)
                .having(when)
                .orderBy(order);
        const upcoming = await select(
            sql`NOT (${ended})`,
            asc(startTime)
        ).limit(CHANNEL_SCHEDULE_LIMIT);
        const pastLimit =
            CHANNEL_SCHEDULE_LIMIT -
            Math.min(
                upcoming.length,
                CHANNEL_SCHEDULE_LIMIT - CHANNEL_SCHEDULE_PAST_SLOTS
            );
        const { archiveDays } = options;
        const archive =
            Number.isFinite(archiveDays) && archiveDays > 0
                ? await select(
                      sql`${ended} AND ${startTime} >= julianday(${now}) - ${archiveDays}`,
                      desc(startTime)
                  )
                : [];
        const past =
            archive.length >= pastLimit
                ? archive
                : await select(ended, desc(startTime)).limit(pastLimit);
        // An advertised archive can add past rows, keeping the ordinary
        // window available for the airing and upcoming programmes.
        const upcomingSlots =
            CHANNEL_SCHEDULE_LIMIT - Math.min(past.length, pastLimit);
        return [...past, ...upcoming.slice(0, upcomingSlots)].sort(
            (a, b) => Date.parse(a.start) - Date.parse(b.start)
        );
    }

    private async selectCurrentProgramsForChannelIds(
        db: EpgDatabase,
        channelIds: string[],
        now: string,
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgProgramSelectRow[]> {
        if (channelIds.length === 0) {
            return [];
        }
        if (options.legacyOnly && sourceUrls.length === 0) {
            return [];
        }

        // Scoped reads bind the ids once to seek by (source_url, channel_id).
        // Unscoped reads bind the ids inside each start range.
        const scoped = sourceUrls.length > 0;
        const scopeParameters = options.legacyOnly ? 1 : sourceUrls.length;
        const chunkSize = Math.max(
            1,
            Math.floor(
                (SQLITE_MAX_BOUND_PARAMETERS -
                    CURRENT_PROGRAM_FIXED_PARAMETERS -
                    scopeParameters) /
                    (scoped ? 1 : 3)
            )
        );
        const startTime = epgSlotInstant(schema.epgPrograms.start);
        const stopTime = epgSlotInstant(schema.epgPrograms.stop);
        const nowMs = Date.parse(now);
        const { fromSlackIso, toSlackIso } = epgTimePrefilterBounds(
            nowMs,
            nowMs
        );
        const chunkRows: EpgProgramSelectRow[][] = [];
        for (const chunk of chunkValues(channelIds, chunkSize)) {
            const channels = inArray(schema.epgPrograms.channelId, chunk);
            chunkRows.push(
                await db
                    .select({
                        ...currentProgramColumns,
                        start: epgSlotUtc(startTime),
                        stop: epgSlotUtc(stopTime),
                    })
                    .from(currentProgramTable(db.$client, scoped))
                    .where(
                        this.withProgramSourceScope(
                            and(
                                scoped ? channels : undefined,
                                epgStartBelowBound(
                                    schema.epgPrograms.start,
                                    toSlackIso,
                                    scoped ? undefined : channels
                                ),
                                epgStopAboveBound(
                                    schema.epgPrograms.stop,
                                    fromSlackIso
                                ),
                                this.isAiringAt(startTime, stopTime, now)
                            ) as SQL,
                            sourceUrls,
                            options
                        )
                    )
                    // One current row per channel so duplicate cross-source
                    // slots don't consume the per-channel cap and starve
                    // other channels.
                    .groupBy(schema.epgPrograms.channelId)
                    .limit(chunk.length)
            );
        }
        return chunkRows.flat();
    }

    /**
     * The instant "currently airing" is evaluated at, as the UTC ISO string
     * `isAiringAt` expects. The renderer passes its wall clock shifted into
     * the provider's EPG clock (the display offset setting) so the row it
     * receives is the one it will also render as "now"; without a usable
     * value the main process clock applies. Bounded to the range `Date` can
     * serialize so a corrupt payload cannot throw inside the query.
     */
    private toAiringInstantIso(nowMs?: number): string {
        const usable =
            typeof nowMs === 'number' &&
            Number.isFinite(nowMs) &&
            Math.abs(nowMs) <= 8.64e15;
        return new Date(usable ? nowMs : this.nowMs()).toISOString();
    }

    /**
     * Timezone-aware "currently airing at `now`" predicate. EPG start/stop are
     * stored as ISO strings that often carry a UTC offset (e.g. `+03:00`) while
     * `now` is built as UTC (`new Date().toISOString()`, `…Z`). A raw string
     * comparison is lexical and therefore wrong by the offset. Use the same
     * normalized instants as the schedule and preserve inclusive endpoints.
     */
    private isAiringAt(start: SQL, stop: SQL, now: string): SQL {
        const instant = sql`julianday(${now})`;
        return and(
            sql`${start} <= ${instant}`,
            sql`${stop} >= ${instant}`,
            sql`${stop} > ${start}`
        ) as SQL;
    }

    private async selectChannelById(
        db: EpgDatabase,
        channelId: string,
        sourceUrls: string[]
    ): Promise<EpgChannelRow[]> {
        return db
            .select()
            .from(schema.epgChannels)
            .where(
                this.withChannelSourceScope(
                    sql`${schema.epgChannels.id} = ${channelId} COLLATE NOCASE`,
                    sourceUrls
                )
            )
            .limit(1);
    }

    private async selectLegacyChannelById(
        db: EpgDatabase,
        channelId: string,
        sourceUrls: string[]
    ): Promise<EpgChannelRow[]> {
        if (sourceUrls.length === 0) {
            return [];
        }

        return db
            .select()
            .from(schema.epgChannels)
            .where(
                this.withChannelSourceScope(
                    sql`${schema.epgChannels.id} = ${channelId} COLLATE NOCASE`,
                    sourceUrls,
                    { legacyOnly: true }
                )
            )
            .limit(1);
    }

    private async selectChannelByDisplayName(
        db: EpgDatabase,
        displayName: string,
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgChannelCandidate | null> {
        if (options.legacyOnly && sourceUrls.length === 0) return null;

        const exactCandidates = await this.readChannelCandidates(
            db,
            sourceUrls,
            options,
            displayName
        );
        const exactMatch = resolveEpgChannelName(
            indexEpgChannelCandidates(exactCandidates),
            displayName
        );
        // A folded match can displace an exact one only if the latter is
        // archived. Keep active exact lookups on the SQL name filter.
        if (exactMatch?.active || (exactMatch && options.legacyOnly))
            return exactMatch;

        const candidates = await this.selectChannelMetadataCandidates(
            db,
            [displayName],
            sourceUrls,
            options
        );
        return resolveEpgChannelName(
            indexEpgChannelCandidates(candidates),
            displayName
        );
    }

    private async selectChannelLookupCandidates(
        db: EpgDatabase,
        channelIds: string[],
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgChannelCandidate[]> {
        return this.selectChannelMetadataCandidates(
            db,
            channelIds,
            sourceUrls,
            options
        );
    }

    private async selectChannelMetadataCandidates(
        db: EpgDatabase,
        keys: string[],
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgChannelCandidate[]> {
        if (options.legacyOnly && sourceUrls.length === 0) {
            return [];
        }

        const uniqueKeys = Array.from(new Set(keys));
        if (uniqueKeys.length === 0) {
            return [];
        }

        // Avoid repeated scans for large playlists. Small requests filter
        // in SQLite so they do not have to load the full channel scope.
        if (
            isEpgBatchFastPathEnabled() &&
            uniqueKeys.length > CHANNEL_LOOKUP_CHUNK_SIZE
        ) {
            return this.selectChannelMetadataCandidatesByFullScan(
                db,
                uniqueKeys,
                sourceUrls,
                options
            );
        }

        const candidates: EpgChannelCandidate[] = [];
        for (let i = 0; i < uniqueKeys.length; i += CHANNEL_LOOKUP_CHUNK_SIZE) {
            candidates.push(
                ...(await this.selectChannelMetadataCandidatesChunk(
                    db,
                    uniqueKeys.slice(i, i + CHANNEL_LOOKUP_CHUNK_SIZE),
                    sourceUrls,
                    options
                ))
            );
        }
        return candidates;
    }

    private async selectChannelMetadataCandidatesByFullScan(
        db: EpgDatabase,
        uniqueKeys: string[],
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgChannelCandidate[]> {
        const rows = await this.readChannelCandidates(
            db,
            sourceUrls,
            options,
            () => sql`1 = 1`
        );

        if (rows.length === 0) {
            return [];
        }

        const rawKeySet = new Set(uniqueKeys);
        const lowerKeySet = new Set(uniqueKeys.map((key) => key.toLowerCase()));
        return rows.filter(
            (row) =>
                rawKeySet.has(row.id) ||
                rawKeySet.has(row.displayName) ||
                lowerKeySet.has(row.id.toLowerCase()) ||
                lowerKeySet.has(row.displayName.toLowerCase())
        );
    }

    private async hasAnyEpgPrograms(db: EpgDatabase): Promise<boolean> {
        const rows = await db
            .select({ id: schema.epgPrograms.id })
            .from(schema.epgPrograms)
            .limit(1);
        return rows.length > 0;
    }

    private async selectChannelMetadataCandidatesChunk(
        db: EpgDatabase,
        uniqueKeys: string[],
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): Promise<EpgChannelCandidate[]> {
        const rawValues = uniqueKeys.map((key) => sql`${key}`);
        const fold = uniqueKeys.some((key) => /\P{ASCII}/u.test(key))
            ? sql`epg_fold_channel_key`
            : sql`LOWER`;
        const lowerValues = Array.from(
            new Set(uniqueKeys.map((key) => key.toLowerCase()))
        ).map((key) => sql`${key}`);

        return this.readChannelCandidates(
            db,
            sourceUrls,
            options,
            (displayName) => sql`
            (
                ${schema.epgChannels.id} IN (${sql.join(rawValues, sql`, `)})
                OR ${displayName} IN (${sql.join(rawValues, sql`, `)})
                OR ${fold}(${schema.epgChannels.id}) IN (${sql.join(lowerValues, sql`, `)})
                OR ${fold}(${displayName}) IN (${sql.join(lowerValues, sql`, `)})
            )
            `
        );
    }

    private async readChannelCandidates(
        db: EpgDatabase,
        sourceUrls: string[],
        options: { legacyOnly?: boolean },
        match: string | ((displayName: SQL<string>) => SQL)
    ): Promise<EpgChannelCandidate[]> {
        const channel = schema.epgChannels;
        const snapshot = schema.epgChannelSources;
        const scoped = sourceUrls.length > 0 && !options.legacyOnly;
        // A shared ID may have different names and freshness in each source.
        // Use global metadata when the requested source has no snapshot.
        const sourceValue = <T>(local: SQL, fallback: SQL) =>
            scoped
                ? sql<T>`CASE WHEN ${snapshot.channelId} IS NOT NULL
                    THEN ${local} ELSE ${fallback} END`
                : sql<T>`${fallback}`;
        const displayName = sourceValue<string>(
            sql`${snapshot.displayName}`,
            sql`${channel.displayName}`
        );
        const iconUrl = sourceValue<string | null>(
            sql`${snapshot.iconUrl}`,
            sql`${channel.iconUrl}`
        );
        // A source can replace the global metadata without changing its
        // source_url. Prefer the snapshot ledger when it has any writer.
        const fallbackActive = scoped
            ? sql`CASE WHEN ${inArray(channel.sourceUrl, sourceUrls)}
                  AND ${channel.updatedAt} IS NOT NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM ${snapshot}
                      WHERE ${snapshot.channelId} = ${channel.id}
                  ) THEN 1 ELSE 0 END`
            : sql`${channel.updatedAt} IS NOT NULL`;
        const active = sourceValue<number>(
            sql`${snapshot.updatedAt} IS NOT NULL`,
            fallbackActive
        );
        const query = db
            .select({
                id: channel.id,
                displayName,
                iconUrl,
                active: options.legacyOnly ? sql<number>`0` : active,
            })
            .from(channel);
        const scope = this.withChannelSourceScope(
            sql`1 = 1`,
            sourceUrls,
            options
        );
        let condition =
            typeof match === 'string'
                ? eq(displayName, match)
                : match(displayName);
        if (scoped && typeof match === 'string') {
            // Narrow the join by indexed names before resolving the effective
            // name. The effective-name predicate still excludes a global name
            // when the requested source supplied a different one.
            const namedIds = db
                .select({ id: snapshot.channelId })
                .from(snapshot)
                .where(
                    and(
                        eq(snapshot.displayName, match),
                        inArray(snapshot.sourceUrl, sourceUrls)
                    )
                )
                .unionAll(
                    db
                        .select({ id: channel.id })
                        .from(channel)
                        .where(eq(channel.displayName, match))
                );
            condition = and(condition, inArray(channel.id, namedIds)) as SQL;
        }
        return scoped
            ? query
                  .leftJoin(
                      snapshot,
                      and(
                          eq(snapshot.channelId, channel.id),
                          inArray(snapshot.sourceUrl, sourceUrls)
                      )
                  )
                  .where(
                      and(condition, or(isNotNull(snapshot.channelId), scope))
                  )
            : query.where(and(condition, scope));
    }

    private withProgramSourceScope(
        condition: SQL,
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): SQL {
        if (options.legacyOnly) {
            return and(condition, this.legacyProgramSourceCondition()) as SQL;
        }

        return sourceUrls.length > 0
            ? (and(
                  condition,
                  inArray(schema.epgPrograms.sourceUrl, sourceUrls)
              ) as SQL)
            : condition;
    }

    private withChannelSourceScope(
        condition: SQL,
        sourceUrls: string[],
        options: { legacyOnly?: boolean } = {}
    ): SQL {
        if (options.legacyOnly) {
            return and(condition, this.legacyChannelSourceCondition()) as SQL;
        }

        return sourceUrls.length > 0
            ? (and(
                  condition,
                  or(
                      inArray(schema.epgChannels.sourceUrl, sourceUrls),
                      this.channelHasProgramsForSourceScope(sourceUrls)
                  ) as SQL
              ) as SQL)
            : condition;
    }

    private legacyProgramSourceCondition(): SQL {
        return or(
            isNull(schema.epgPrograms.sourceUrl),
            eq(schema.epgPrograms.sourceUrl, '')
        ) as SQL;
    }

    private legacyChannelSourceCondition(): SQL {
        return or(
            isNull(schema.epgChannels.sourceUrl),
            eq(schema.epgChannels.sourceUrl, '')
        ) as SQL;
    }

    private channelHasProgramsForSourceScope(sourceUrls: string[]): SQL {
        const sourceUrlValues = sourceUrls.map(
            (sourceUrl) => sql`${sourceUrl}`
        );

        return sql`EXISTS (
            SELECT 1
            FROM ${schema.epgPrograms}
            WHERE ${schema.epgPrograms.channelId} = ${schema.epgChannels.id}
              AND ${schema.epgPrograms.sourceUrl} IN (${sql.join(sourceUrlValues, sql`, `)})
        )`;
    }

    /**
     * Map program rows to EpgProgram and drop invalid ones, then collapse
     * duplicate programme slots. The dedup index is source-aware, so an
     * unscoped lookup (e.g. the M3U timeline, which queries without
     * `sourceUrls`) can return the same channel/start/title from two EPG
     * sources; keep the first so a programme is never shown twice.
     */
    private toEpgPrograms(rows: EpgProgramSelectRow[]): EpgProgram[] {
        const seen = new Set<string>();
        const programs: EpgProgram[] = [];
        for (const row of rows) {
            const program = toEpgProgramFromRow(row);
            if (!isValidEpgProgram(program)) {
                continue;
            }
            const key = epgProgrammeSlotKey(program);
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            programs.push(program);
        }
        return programs;
    }

    private async getMapping(
        db: EpgDatabase,
        channelKey: string
    ): Promise<string | null> {
        try {
            // Direct lookup by channel key.
            const rows = await db
                .select({
                    epgChannelId: schema.epgChannelMappings.epgChannelId,
                })
                .from(schema.epgChannelMappings)
                .where(eq(schema.epgChannelMappings.channelKey, channelKey))
                .limit(1);
            if (rows.length > 0) {
                return rows[0].epgChannelId;
            }

            // Fallback: the key may be an Xtream provider epg_channel_id
            // while the mapping was saved under the playlist-scoped Xtream
            // key. Resolve the owning streams (joined through categories for
            // the playlist ID) and look up their mapping keys in a single
            // join, so a mapping saved under any matching stream is found —
            // an earlier "check the first few" cap could silently miss a
            // mapping saved under a later stream sharing this epg_channel_id.
            //
            // The join key is built in SQL to mirror
            // buildXtreamEpgMappingKey(playlistId, xtreamId) →
            // `xtream:{playlistId}:{xtreamId}`; keep the two in sync.
            //
            // This layer only receives the provider epg_channel_id, not the
            // caller's playlist, so when the same id exists in several
            // playlists it cannot scope to the caller's own mapping — the
            // renderer resolves the playlist-scoped key directly and this is
            // a best-effort fallback. Order deterministically so the chosen
            // mapping is at least stable rather than storage-order dependent.
            const mapped = await db
                .select({
                    epgChannelId: schema.epgChannelMappings.epgChannelId,
                })
                .from(schema.content)
                .innerJoin(
                    schema.categories,
                    eq(schema.content.categoryId, schema.categories.id)
                )
                .innerJoin(
                    schema.epgChannelMappings,
                    eq(
                        schema.epgChannelMappings.channelKey,
                        sql`'xtream:' || ${schema.categories.playlistId} || ':' || ${schema.content.xtreamId}`
                    )
                )
                .where(eq(schema.content.epgChannelId, channelKey))
                .orderBy(schema.categories.playlistId, schema.content.xtreamId)
                .limit(1);
            if (mapped.length > 0) {
                return mapped[0].epgChannelId;
            }

            return null;
        } catch {
            return null;
        }
    }
}
