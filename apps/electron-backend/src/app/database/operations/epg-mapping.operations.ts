import { and, eq, inArray, or, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { chunkValues } from './operation-control';

/**
 * Max keys per batch-lookup query (one bound parameter each). Playlists can
 * carry more than SQLite's 32766-variable limit.
 */
const MAPPING_LOOKUP_CHUNK_SIZE = 10_000;

/**
 * Kill switch for the large-batch EPG fast paths (mapping probe, empty-table
 * short-circuit, and single-scan candidate lookup). Set to `1` to restore the
 * previous chunked IN queries. Remove within two releases once proven in prod.
 */
export const EPG_BATCH_FAST_PATH_DISABLE_ENV =
    'IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH';

export function isEpgBatchFastPathEnabled(): boolean {
    return process.env[EPG_BATCH_FAST_PATH_DISABLE_ENV] !== '1';
}

/**
 * When a batch lookup asks for more keys than this, probe the mappings table
 * first: manual EPG mappings are almost always empty or tiny (dozens of rows),
 * so reading up to this many rows once avoids binding 50k–100k SQL parameters.
 */
const MAPPING_FULL_SCAN_THRESHOLD = 1_000;

/**
 * Get a single EPG channel mapping by lookup key.
 */
export async function getEpgMapping(
    db: AppDatabase,
    channelKey: string
): Promise<{ id: number; channelKey: string; epgChannelId: string; playlistId: string | null } | null> {
    const rows = await db
        .select({
            id: schema.epgChannelMappings.id,
            channelKey: schema.epgChannelMappings.channelKey,
            epgChannelId: schema.epgChannelMappings.epgChannelId,
            playlistId: schema.epgChannelMappings.playlistId,
        })
        .from(schema.epgChannelMappings)
        .where(eq(schema.epgChannelMappings.channelKey, channelKey))
        .limit(1);

    return rows[0] ?? null;
}

/**
 * Batch lookup of EPG channel mappings for multiple keys.
 * Returns a Map of channelKey → epgChannelId (only for keys that have mappings).
 */
export async function getEpgMappingsBatch(
    db: AppDatabase,
    channelKeys: string[]
): Promise<Map<string, string>> {
    if (channelKeys.length === 0) {
        return new Map();
    }

    const mapping = new Map<string, string>();
    if (
        isEpgBatchFastPathEnabled() &&
        channelKeys.length > MAPPING_FULL_SCAN_THRESHOLD
    ) {
        const probeRows = await db
            .select({
                channelKey: schema.epgChannelMappings.channelKey,
                epgChannelId: schema.epgChannelMappings.epgChannelId,
            })
            .from(schema.epgChannelMappings)
            .limit(MAPPING_FULL_SCAN_THRESHOLD + 1);

        if (probeRows.length === 0) {
            return mapping;
        }

        if (probeRows.length <= MAPPING_FULL_SCAN_THRESHOLD) {
            const probeByKey = new Map<string, string>();
            for (const row of probeRows) {
                probeByKey.set(row.channelKey, row.epgChannelId);
            }
            for (const key of channelKeys) {
                const mappedId = probeByKey.get(key);
                if (mappedId !== undefined) {
                    mapping.set(key, mappedId);
                }
            }
            return mapping;
        }
    }

    for (const chunk of chunkValues(channelKeys, MAPPING_LOOKUP_CHUNK_SIZE)) {
        const rows = await db
            .select({
                channelKey: schema.epgChannelMappings.channelKey,
                epgChannelId: schema.epgChannelMappings.epgChannelId,
            })
            .from(schema.epgChannelMappings)
            .where(inArray(schema.epgChannelMappings.channelKey, chunk));

        for (const row of rows) {
            mapping.set(row.channelKey, row.epgChannelId);
        }
    }
    return mapping;
}

/**
 * Create or update an EPG channel mapping (upsert).
 */
export async function setEpgMapping(
    db: AppDatabase,
    channelKey: string,
    epgChannelId: string,
    playlistId?: string
): Promise<{ success: boolean }> {
    await db
        .insert(schema.epgChannelMappings)
        .values({
            channelKey,
            epgChannelId,
            playlistId: playlistId ?? null,
        })
        .onConflictDoUpdate({
            target: schema.epgChannelMappings.channelKey,
            set: {
                epgChannelId,
                playlistId: playlistId ?? null,
                updatedAt: sql`(datetime('now'))`,
            },
        });

    return { success: true };
}

/**
 * Remove an EPG channel mapping.
 */
export async function deleteEpgMapping(
    db: AppDatabase,
    channelKey: string
): Promise<{ success: boolean }> {
    await db
        .delete(schema.epgChannelMappings)
        .where(eq(schema.epgChannelMappings.channelKey, channelKey));

    return { success: true };
}

/**
 * Search EPG channels by display name for the mapping dialog.
 */
export async function searchEpgChannels(
    db: AppDatabase,
    searchTerm: string,
    limit = 50
): Promise<Array<{ id: string; displayName: string; iconUrl: string | null }>> {
    // Escape the escape character itself and the LIKE wildcards so user
    // input like "HBO%", "_BC" or a trailing "\" is matched literally —
    // an unescaped backslash would pair with the following character (or
    // the closing "%") under the ESCAPE clause and corrupt the pattern.
    const escaped = searchTerm.trim().replace(/[\\%_]/g, '\\$&');
    const pattern = `%${escaped}%`;

    return db
        .select({
            id: schema.epgChannels.id,
            displayName: schema.epgChannels.displayName,
            iconUrl: schema.epgChannels.iconUrl,
        })
        .from(schema.epgChannels)
        .where(
            or(
                sql`${schema.epgChannels.displayName} LIKE ${pattern} ESCAPE '\\'`,
                sql`${schema.epgChannels.id} LIKE ${pattern} ESCAPE '\\'`
            )
        )
        .orderBy(schema.epgChannels.displayName)
        .limit(limit);
}
