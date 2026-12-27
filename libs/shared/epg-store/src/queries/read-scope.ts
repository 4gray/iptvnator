import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';

export function normalizeSourceUrls(sourceUrls?: string[]): string[] {
    return Array.from(
        new Set(
            (sourceUrls ?? [])
                .map((sourceUrl) => sourceUrl.trim())
                .filter((sourceUrl) => sourceUrl.length > 0)
        )
    );
}

/**
 * The instant "currently airing" is evaluated at, as the UTC ISO string
 * `isAiringAt` expects. The renderer passes its wall clock shifted into
 * the provider's EPG clock (the display offset setting) so the row it
 * receives is the one it will also render as "now"; without a usable
 * value the main process clock applies. Bounded to the range `Date` can
 * serialize so a corrupt payload cannot throw inside the query.
 */
export function toAiringInstantIso(
    nowMs?: number,
    clock: () => number = Date.now
): string {
    const usable =
        typeof nowMs === 'number' &&
        Number.isFinite(nowMs) &&
        Math.abs(nowMs) <= 8.64e15;
    return new Date(usable ? nowMs : clock()).toISOString();
}

export function withProgramSourceScope(
    condition: SQL,
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): SQL {
    if (options.legacyOnly) {
        return and(condition, legacyProgramSourceCondition()) as SQL;
    }

    return sourceUrls.length > 0
        ? (and(
              condition,
              inArray(schema.epgPrograms.sourceUrl, sourceUrls)
          ) as SQL)
        : condition;
}

export function withChannelSourceScope(
    condition: SQL,
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): SQL {
    if (options.legacyOnly) {
        return and(condition, legacyChannelSourceCondition()) as SQL;
    }

    return sourceUrls.length > 0
        ? (and(
              condition,
              or(
                  inArray(schema.epgChannels.sourceUrl, sourceUrls),
                  channelHasProgramsForSourceScope(sourceUrls)
              ) as SQL
          ) as SQL)
        : condition;
}

function legacyProgramSourceCondition(): SQL {
    return or(
        isNull(schema.epgPrograms.sourceUrl),
        eq(schema.epgPrograms.sourceUrl, '')
    ) as SQL;
}

function legacyChannelSourceCondition(): SQL {
    return or(
        isNull(schema.epgChannels.sourceUrl),
        eq(schema.epgChannels.sourceUrl, '')
    ) as SQL;
}

function channelHasProgramsForSourceScope(sourceUrls: string[]): SQL {
    const sourceUrlValues = sourceUrls.map((sourceUrl) => sql`${sourceUrl}`);

    return sql`EXISTS (
        SELECT 1
        FROM ${schema.epgPrograms}
        WHERE ${schema.epgPrograms.channelId} = ${schema.epgChannels.id}
          AND ${schema.epgPrograms.sourceUrl} IN (${sql.join(sourceUrlValues, sql`, `)})
    )`;
}
