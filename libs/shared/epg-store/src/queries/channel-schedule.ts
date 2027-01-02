import { asc, desc, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import {
    type ElectronBridgeEpgLookupOptions,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';
import {
    type EpgProgramSelectRow,
    type EpgDatabase,
    type EpgReadOptions,
} from './read-context';
import {
    epgProgrammeSlotKey,
    epgSlotInstant,
    epgSlotUtc,
    isValidEpgProgram,
    toEpgProgramFromRow,
} from './epg-program-row.util';
import {
    indexEpgChannelCandidates,
    resolveEpgChannelName,
    type EpgChannelCandidate,
} from './epg-channel-candidate-index.util';
import {
    selectChannelMetadataCandidates,
    readChannelCandidates,
} from './channel-candidates';
import {
    withChannelSourceScope,
    withProgramSourceScope,
    normalizeSourceUrls,
    toAiringInstantIso,
} from './read-scope';
import * as schema from '@iptvnator/shared/database/schema';
type EpgChannelRow = typeof schema.epgChannels.$inferSelect;

/** Maximum distinct programmes in the ordinary single-channel window. */
export const CHANNEL_SCHEDULE_LIMIT = 500;
/** Of those, the slots always left for the past (catch-up), nearest first. */
export const CHANNEL_SCHEDULE_PAST_SLOTS = 250;

export async function getChannelPrograms(
    context: EpgReadOptions,
    channelId: string,
    options: ElectronBridgeEpgLookupOptions = {}
): Promise<EpgProgram[]> {
    try {
        const db = await context.getDb();
        let trimmedChannelId = channelId.trim();
        const sourceUrls = normalizeSourceUrls(options.sourceUrls);

        if (!trimmedChannelId) {
            return [];
        }

        // Check for manual EPG mapping — if a user has mapped this
        // channel key to a different EPG channel ID, use the mapped
        // ID for all subsequent lookups.
        const mapped = await context.resolveMapping?.(db, trimmedChannelId);
        if (mapped) {
            trimmedChannelId = mapped;
        }

        const now = toAiringInstantIso(options.nowMs, context.nowMs);
        const archiveDays = options.archiveDays ?? 0;
        const selectSchedule = async (id: string) => {
            const programs = await selectChannelScheduleWindow(
                db,
                id,
                sourceUrls,
                now,
                { archiveDays }
            );
            if (programs.length > 0 || sourceUrls.length === 0) return programs;
            return selectChannelScheduleWindow(db, id, sourceUrls, now, {
                archiveDays,
                legacyOnly: true,
            });
        };

        let results = await selectSchedule(trimmedChannelId);

        if (results.length > 0) {
            return toEpgPrograms(results);
        }

        let channel = await selectChannelById(db, trimmedChannelId, sourceUrls);
        if (channel.length === 0) {
            channel = await selectLegacyChannelById(
                db,
                trimmedChannelId,
                sourceUrls
            );
        }

        if (channel.length > 0) {
            results = await selectSchedule(channel[0].id);

            if (results.length > 0) {
                return toEpgPrograms(results);
            }
        }

        const namedChannel =
            (await selectChannelByDisplayName(
                db,
                trimmedChannelId,
                sourceUrls
            )) ??
            (await selectChannelByDisplayName(
                db,
                trimmedChannelId,
                sourceUrls,
                { legacyOnly: true }
            ));

        if (namedChannel) {
            results = await selectSchedule(namedChannel.id);

            return toEpgPrograms(results);
        }

        return [];
    } catch (error) {
        context.logger?.error(
            context.loggerLabel ?? '[EPG]',
            'Error getting channel programs:',
            error
        );
        if (options?.rejectOnError === true)
            throw new Error('XMLTV schedule unavailable', { cause: error });
        return [];
    }
}

/**
 * A channel's schedule around now, oldest first: the upcoming programmes
 * (the one airing included) and the nearest past ones, together capped
 * at `CHANNEL_SCHEDULE_LIMIT`, with additional past slots for any
 * larger advertised catch-up window. Identical slots collapse before
 * applying either the time window or the row limits.
 */
async function selectChannelScheduleWindow(
    db: EpgDatabase,
    channelId: string,
    sourceUrls: string[],
    now: string,
    options: { archiveDays: number; legacyOnly?: boolean }
): Promise<EpgProgramSelectRow[]> {
    const { channelId: channel, start, stop, sourceUrl } = schema.epgPrograms;
    const startTime = epgSlotInstant(start);
    const stopTime = epgSlotInstant(stop);
    // Compare distinct starts within each guide before merging identical slots.
    const nextStart = (partition: SQL) => sql`min(${startTime}) OVER (
        PARTITION BY ${partition} ORDER BY ${startTime}
        GROUPS BETWEEN 1 FOLLOWING AND 1 FOLLOWING)`;
    const next = nextStart(sql`${sourceUrl}`);
    const sameEnd = nextStart(sql`${sourceUrl}, ${stopTime}`);
    const slots = db
        .select({
            ...getTableColumns(schema.epgPrograms),
            start: epgSlotUtc(startTime).as('starts_at'),
            stop: epgSlotUtc(
                sql`CASE WHEN ${next} = ${sameEnd} THEN ${next} ELSE ${stopTime} END`
            ).as('ends_at'),
        })
        .from(schema.epgPrograms)
        .where(
            withProgramSourceScope(
                sql`${eq(channel, channelId)} AND ${stopTime} > ${startTime}`,
                sourceUrls,
                options
            )
        )
        .as('slots');
    // SQLite's single MAX picks the source row with the latest valid
    // stop. A slot on both sides of now therefore belongs to one half.
    const ended = sql`max(${slots.stop}) < ${now}`;
    const select = (when: SQL, order: SQL) =>
        db
            .select()
            .from(slots)
            .groupBy(slots.channelId, sql`${slots.start}`, slots.title)
            .having(when)
            .orderBy(order);
    const upcoming = await select(sql`NOT (${ended})`, asc(slots.start)).limit(
        CHANNEL_SCHEDULE_LIMIT
    );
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
                  sql`${ended} AND julianday(${slots.start}) >= julianday(${now}) - ${archiveDays}`,
                  desc(slots.start)
              )
            : [];
    const past =
        archive.length >= pastLimit
            ? archive
            : await select(ended, desc(slots.start)).limit(pastLimit);
    // An advertised archive can add past rows, keeping the ordinary
    // window available for the airing and upcoming programmes.
    const upcomingSlots =
        CHANNEL_SCHEDULE_LIMIT - Math.min(past.length, pastLimit);
    return [...past, ...upcoming.slice(0, upcomingSlots)].sort(
        (a, b) => Date.parse(a.start) - Date.parse(b.start)
    );
}

async function selectChannelById(
    db: EpgDatabase,
    channelId: string,
    sourceUrls: string[]
): Promise<EpgChannelRow[]> {
    return db
        .select()
        .from(schema.epgChannels)
        .where(
            withChannelSourceScope(
                sql`${schema.epgChannels.id} = ${channelId} COLLATE NOCASE`,
                sourceUrls
            )
        )
        .limit(1);
}

async function selectLegacyChannelById(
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
            withChannelSourceScope(
                sql`${schema.epgChannels.id} = ${channelId} COLLATE NOCASE`,
                sourceUrls,
                { legacyOnly: true }
            )
        )
        .limit(1);
}

async function selectChannelByDisplayName(
    db: EpgDatabase,
    displayName: string,
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): Promise<EpgChannelCandidate | null> {
    if (options.legacyOnly && sourceUrls.length === 0) return null;

    const exactCandidates = await readChannelCandidates(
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

    const candidates = await selectChannelMetadataCandidates(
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

/**
 * Map program rows to EpgProgram and drop invalid ones, then collapse
 * duplicate programme slots. The dedup index is source-aware, so an
 * unscoped lookup (e.g. the M3U timeline, which queries without
 * `sourceUrls`) can return the same channel/start/title from two EPG
 * sources; keep the first so a programme is never shown twice.
 */
function toEpgPrograms(rows: EpgProgramSelectRow[]): EpgProgram[] {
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
