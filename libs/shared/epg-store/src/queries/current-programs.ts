import { type EpgProgram } from '@iptvnator/shared/interfaces';
import {
    type EpgProgramSelectRow,
    type EpgDatabase,
    type EpgReadOptions,
    CHANNEL_LOOKUP_CHUNK_SIZE,
} from './read-context';
import { isValidEpgProgram, toEpgProgramFromRow } from './epg-program-row.util';
import {
    indexEpgChannelCandidates,
    resolveEpgChannelCandidate,
} from './epg-channel-candidate-index.util';
import { isEpgBatchFastPathEnabled } from './batch-fast-path';
import { selectChannelMetadataCandidates } from './channel-candidates';
import { normalizeSourceUrls, toAiringInstantIso } from './read-scope';
import * as schema from '@iptvnator/shared/database/schema';
import { selectCurrentProgramsForChannelIds } from './current-program-rows';

export async function getCurrentProgramsBatch(
    context: EpgReadOptions,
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
        const db = await context.getDb();
        if (
            isEpgBatchFastPathEnabled() &&
            validIds.length > CHANNEL_LOOKUP_CHUNK_SIZE &&
            !(await hasAnyEpgPrograms(db))
        ) {
            for (const channelId of validIds) {
                result[channelId] = null;
            }
            return result;
        }
        const now = toAiringInstantIso(options.nowMs, context.nowMs);
        const sourceUrls = normalizeSourceUrls(options.sourceUrls);

        assignCurrentProgramRows(
            result,
            await selectCurrentProgramsForChannelIds(
                db,
                validIds,
                now,
                sourceUrls
            )
        );

        let unmatchedIds = validIds.filter((id) => !(id in result));
        if (unmatchedIds.length > 0) {
            assignCurrentProgramRows(
                result,
                await selectCurrentProgramsForChannelIds(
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
            const candidateIdsByRequestedId = await resolveCandidateIds(
                db,
                unmatchedIds,
                sourceUrls
            );
            const candidateIds = Array.from(
                new Set(candidateIdsByRequestedId.values())
            );
            const matchedCandidateIds = assignCandidateCurrentProgramRows(
                result,
                candidateIdsByRequestedId,
                await selectCurrentProgramsForChannelIds(
                    db,
                    candidateIds,
                    now,
                    sourceUrls
                )
            );
            const unresolvedCandidateIds = candidateIds.filter(
                (candidateId) => !matchedCandidateIds.has(candidateId)
            );
            assignCandidateCurrentProgramRows(
                result,
                candidateIdsByRequestedId,
                await selectCurrentProgramsForChannelIds(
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
                const pendingCandidateIds = collectPendingCandidateIds(
                    candidateIdsByRequestedId,
                    result
                );
                if (pendingCandidateIds.length > 0) {
                    assignCandidateCurrentProgramRows(
                        result,
                        candidateIdsByRequestedId,
                        await selectCurrentProgramsForChannelIds(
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
        context.logger?.error(
            context.loggerLabel ?? '[EPG]',
            'Error getting batch current programs:',
            error
        );
        return result;
    }
}

function assignCurrentProgramRows(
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
function collectPendingCandidateIds(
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

function assignCandidateCurrentProgramRows(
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

async function hasAnyEpgPrograms(db: EpgDatabase): Promise<boolean> {
    const rows = await db
        .select({ id: schema.epgPrograms.id })
        .from(schema.epgPrograms)
        .limit(1);
    return rows.length > 0;
}

async function resolveCandidateIds(
    db: EpgDatabase,
    unmatchedIds: string[],
    sourceUrls: string[]
): Promise<Map<string, string>> {
    const scopedCandidates = await selectChannelMetadataCandidates(
        db,
        unmatchedIds,
        sourceUrls
    );
    const scopedIndex = indexEpgChannelCandidates(scopedCandidates);
    const unresolvedIds = unmatchedIds.filter(
        (channelId) => !resolveEpgChannelCandidate(scopedIndex, channelId)
    );
    const candidateIndex =
        unresolvedIds.length > 0
            ? indexEpgChannelCandidates([
                  ...scopedCandidates,
                  ...(await selectChannelMetadataCandidates(
                      db,
                      unresolvedIds,
                      sourceUrls,
                      { legacyOnly: true }
                  )),
              ])
            : scopedIndex;
    const candidateIdsByRequestedId = new Map<string, string>();
    for (const channelId of unmatchedIds) {
        const candidate = resolveEpgChannelCandidate(candidateIndex, channelId);
        if (candidate) {
            candidateIdsByRequestedId.set(channelId, candidate.id);
        }
    }
    return candidateIdsByRequestedId;
}
