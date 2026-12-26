import { and, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { type EpgDatabase, CHANNEL_LOOKUP_CHUNK_SIZE } from './read-context';
import { type EpgChannelCandidate } from './epg-channel-candidate-index.util';
import { isEpgBatchFastPathEnabled } from './batch-fast-path';
import { withChannelSourceScope } from './read-scope';
import * as schema from '@iptvnator/shared/database/schema';

export async function selectChannelMetadataCandidates(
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
        return selectChannelMetadataCandidatesByFullScan(
            db,
            uniqueKeys,
            sourceUrls,
            options
        );
    }

    const candidates: EpgChannelCandidate[] = [];
    for (let i = 0; i < uniqueKeys.length; i += CHANNEL_LOOKUP_CHUNK_SIZE) {
        candidates.push(
            ...(await selectChannelMetadataCandidatesChunk(
                db,
                uniqueKeys.slice(i, i + CHANNEL_LOOKUP_CHUNK_SIZE),
                sourceUrls,
                options
            ))
        );
    }
    return candidates;
}

async function selectChannelMetadataCandidatesByFullScan(
    db: EpgDatabase,
    uniqueKeys: string[],
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): Promise<EpgChannelCandidate[]> {
    const rows = await readChannelCandidates(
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

async function selectChannelMetadataCandidatesChunk(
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

    return readChannelCandidates(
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

export async function readChannelCandidates(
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
    const scope = withChannelSourceScope(sql`1 = 1`, sourceUrls, options);
    let condition =
        typeof match === 'string' ? eq(displayName, match) : match(displayName);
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
              .where(and(condition, or(isNotNull(snapshot.channelId), scope)))
        : query.where(and(condition, scope));
}
