import type BetterSqlite3 from 'better-sqlite3';
import {
    normalizeEpgName,
    normalizeEpgNameFlexibly,
} from '@iptvnator/shared/interfaces';
import { getM3uArchiveDays } from '@iptvnator/shared/m3u-utils';
import { programmeChannelIdsSql } from './epg-source-metadata';

/** Keep the fixed fallback small, but allow provider archives up to one month. */
export const DEFAULT_EPG_ARCHIVE_RETENTION_DAYS = 7;
export const MAX_EPG_ARCHIVE_RETENTION_DAYS = 30;

const TEMP_SOURCE_CHANNEL_TABLE = 'temp.epg_retention_channels';

interface ManualMappingRow {
    channelKey: string | null;
    epgChannelId: string | null;
}

interface XtreamArchiveRow {
    epgChannelId: string | null;
    title: string | null;
    mappingKey: string | null;
    archiveDays: number | string | null;
}

interface XtreamProviderMappingRow {
    providerChannelId: string | null;
    epgChannelId: string | null;
}

interface M3uArchiveRow {
    tvgId: unknown;
    tvgName: unknown;
    name: unknown;
    tvgRec: unknown;
    timeshift: unknown;
    catchupDays: unknown;
}

function tableExists(db: BetterSqlite3.Database, name: string): boolean {
    return Boolean(
        db
            .prepare(
                `SELECT 1 FROM pragma_table_list
                 WHERE type = 'table' AND name = ?`
            )
            .get(name)
    );
}

function queryRows<T>(
    db: BetterSqlite3.Database,
    table: string,
    sql: string,
    ...params: unknown[]
): T[] {
    return tableExists(db, table)
        ? (db.prepare(sql).all(...params) as T[])
        : [];
}

function text(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : value === null || value === undefined
          ? ''
          : String(value).trim();
}

function positiveWholeDays(value: unknown): number {
    const days = Math.floor(Number(value));
    return Number.isFinite(days) && days > 0 ? days : 0;
}

function cappedRetentionDays(declaredDays: number): number {
    if (declaredDays <= 0) return DEFAULT_EPG_ARCHIVE_RETENTION_DAYS;
    return Math.min(declaredDays, MAX_EPG_ARCHIVE_RETENTION_DAYS);
}

interface SourceChannelDirectory {
    ids: string[];
    lookupKeys: ReadonlySet<string>;
}

function lookupForms(key: string): string[] {
    return [
        key,
        key.toLowerCase(),
        normalizeEpgName(key),
        normalizeEpgNameFlexibly(key),
    ].filter(Boolean);
}

function addLookupKey(keys: Set<string>, value: unknown): void {
    const key = text(value);
    if (!key) return;
    for (const form of lookupForms(key)) keys.add(form);
}

function sourceChannelDirectory(
    db: BetterSqlite3.Database,
    sourceUrl: string
): SourceChannelDirectory {
    type SourceRow = {
        channelId: string | null;
        displayName?: string | null;
    };
    const rows = [
        ...queryRows<SourceRow>(
            db,
            'epg_channel_sources',
            `SELECT channel_id AS channelId, display_name AS displayName
             FROM epg_channel_sources WHERE source_url = ?`,
            sourceUrl
        ),
        ...queryRows<SourceRow>(
            db,
            'epg_programs',
            programmeChannelIdsSql(db),
            { sourceUrl }
        ),
        ...queryRows<SourceRow>(
            db,
            'epg_channels',
            `SELECT id AS channelId, display_name AS displayName
             FROM epg_channels WHERE source_url = ?`,
            sourceUrl
        ),
        ...queryRows<SourceRow>(
            db,
            'epg_channel_names',
            `SELECT channel_id AS channelId, display_name AS displayName
             FROM epg_channel_names WHERE source_url = ?`,
            sourceUrl
        ),
    ];

    const ids = new Set<string>();
    const lookupKeys = new Set<string>();
    for (const row of rows) {
        const channelId = text(row.channelId);
        if (!channelId) continue;
        ids.add(channelId);
        addLookupKey(lookupKeys, channelId);
        addLookupKey(lookupKeys, row.displayName);
    }
    return { ids: [...ids], lookupKeys };
}

function matchesSourceLookup(
    keys: readonly string[],
    sourceLookupKeys: ReadonlySet<string>
): boolean {
    return keys.some((key) => {
        if (
            sourceLookupKeys.has(key) ||
            sourceLookupKeys.has(key.toLowerCase())
        ) {
            return true;
        }
        const normalized = normalizeEpgName(key);
        const flexible = normalizeEpgNameFlexibly(key);
        return Boolean(
            (normalized && sourceLookupKeys.has(normalized)) ||
            (flexible && sourceLookupKeys.has(flexible))
        );
    });
}

function replaceSourceChannelTable(
    db: BetterSqlite3.Database,
    channelIds: readonly string[]
): void {
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS epg_retention_channels (
            channel_id TEXT PRIMARY KEY
        )
    `);
    db.prepare(`DELETE FROM ${TEMP_SOURCE_CHANNEL_TABLE}`).run();
    const insert = db.prepare(
        `INSERT OR IGNORE INTO ${TEMP_SOURCE_CHANNEL_TABLE} (channel_id) VALUES (?)`
    );
    for (const channelId of channelIds) insert.run(channelId);
}

function manualMappings(db: BetterSqlite3.Database): Map<string, string> {
    const rows = queryRows<ManualMappingRow>(
        db,
        'epg_channel_mappings',
        `SELECT channel_key AS channelKey, epg_channel_id AS epgChannelId
         FROM epg_channel_mappings
         WHERE epg_channel_id IN (
             SELECT channel_id FROM ${TEMP_SOURCE_CHANNEL_TABLE}
         )`
    );
    const mappings = new Map<string, string>();
    for (const row of rows) {
        const key = text(row.channelKey);
        const epgChannelId = text(row.epgChannelId);
        if (key && epgChannelId) mappings.set(key, epgChannelId);
    }
    return mappings;
}

/** Mirrors EpgQueryService's provider-id fallback for playlist-scoped Xtream mappings. */
function xtreamProviderMappings(
    db: BetterSqlite3.Database
): Map<string, string> {
    if (
        !tableExists(db, 'content') ||
        !tableExists(db, 'categories') ||
        !tableExists(db, 'epg_channel_mappings')
    ) {
        return new Map();
    }
    const rows = db
        .prepare(
            `SELECT content.epg_channel_id AS providerChannelId,
                    epg_channel_mappings.epg_channel_id AS epgChannelId
             FROM content
             INNER JOIN categories ON categories.id = content.category_id
             INNER JOIN epg_channel_mappings
                 ON epg_channel_mappings.channel_key =
                    'xtream:' || categories.playlist_id || ':' || content.xtream_id
             WHERE content.type = 'live'
               AND epg_channel_mappings.epg_channel_id IN (
                   SELECT channel_id FROM ${TEMP_SOURCE_CHANNEL_TABLE}
               )
             ORDER BY categories.playlist_id, content.xtream_id`
        )
        .all() as XtreamProviderMappingRow[];
    const mappings = new Map<string, string>();
    for (const row of rows) {
        const providerChannelId = text(row.providerChannelId);
        const epgChannelId = text(row.epgChannelId);
        if (
            providerChannelId &&
            epgChannelId &&
            !mappings.has(providerChannelId)
        ) {
            mappings.set(providerChannelId, epgChannelId);
        }
    }
    return mappings;
}

function mappedSourceChannel(
    keys: readonly string[],
    mappings: ReadonlyMap<string, string>,
    sourceChannels: ReadonlySet<string>
): boolean {
    return keys.some((key) => sourceChannels.has(mappings.get(key) ?? ''));
}

function xtreamArchiveDays(
    db: BetterSqlite3.Database,
    sourceChannels: ReadonlySet<string>,
    sourceLookupKeys: ReadonlySet<string>,
    mappings: ReadonlyMap<string, string>,
    providerMappings: ReadonlyMap<string, string>
): number {
    if (!tableExists(db, 'content') || !tableExists(db, 'categories')) {
        return 0;
    }

    let maxDays = 0;
    const rows = db
        .prepare(
            `SELECT content.epg_channel_id AS epgChannelId,
                    content.title AS title,
                    content.tv_archive_duration AS archiveDays,
                    'xtream:' || categories.playlist_id || ':' || content.xtream_id AS mappingKey
             FROM content
             INNER JOIN categories ON categories.id = content.category_id
             WHERE content.type = 'live'
               AND COALESCE(content.tv_archive, 0) = 1`
        )
        .iterate() as Iterable<XtreamArchiveRow>;

    for (const row of rows) {
        const days = positiveWholeDays(row.archiveDays);
        if (days <= maxDays) continue;
        const epgChannelId = text(row.epgChannelId);
        const keys = [epgChannelId, row.title]
            .map((key) => text(key))
            .filter(Boolean);
        const usesSource =
            matchesSourceLookup(keys, sourceLookupKeys) ||
            mappedSourceChannel(
                [text(row.mappingKey), ...keys].filter(Boolean),
                mappings,
                sourceChannels
            ) ||
            sourceChannels.has(providerMappings.get(epgChannelId) ?? '');
        if (usesSource) maxDays = days;
    }
    return maxDays;
}

function m3uPayloadSelects(hasExternalPayloads: boolean): string {
    const payload = hasExternalPayloads
        ? 'COALESCE(playlists.payload, playlist_payloads.payload)'
        : 'playlists.payload';
    const join = hasExternalPayloads
        ? `LEFT JOIN playlist_payloads
             ON playlist_payloads.playlist_id = playlists.id`
        : '';
    const document = `CASE WHEN json_valid(${payload}) THEN ${payload} ELSE '{}' END`;
    const columns = `
        json_extract(item.value, '$.tvg.id') AS tvgId,
        json_extract(item.value, '$.tvg.name') AS tvgName,
        json_extract(item.value, '$.name') AS name,
        json_extract(item.value, '$.tvg.rec') AS tvgRec,
        json_extract(item.value, '$.timeshift') AS timeshift,
        json_extract(item.value, '$.catchup.days') AS catchupDays
    `;
    const from = `
        FROM playlists
        ${join}
        JOIN json_each(${document}, ?) AS item
        WHERE playlists.type IN ('m3u-file', 'm3u-text', 'm3u-url')
    `;
    return `SELECT ${columns} ${from}`;
}

function firstNonBlank(...values: unknown[]): string | undefined {
    return values.map((value) => text(value)).find((value) => value.length > 0);
}

function m3uArchiveDays(
    db: BetterSqlite3.Database,
    sourceChannels: ReadonlySet<string>,
    sourceLookupKeys: ReadonlySet<string>,
    mappings: ReadonlyMap<string, string>
): number {
    if (!tableExists(db, 'playlists')) return 0;

    const hasExternalPayloads = tableExists(db, 'playlist_payloads');
    const select = m3uPayloadSelects(hasExternalPayloads);
    let maxDays = 0;

    for (const path of ['$.playlist.items', '$.items']) {
        const rows = db
            .prepare(select)
            .iterate(path) as Iterable<M3uArchiveRow>;
        for (const row of rows) {
            const tvgRec = firstNonBlank(row.tvgRec) ?? '';
            const timeshift = firstNonBlank(row.timeshift) ?? '';
            const catchupDays = firstNonBlank(row.catchupDays) ?? '';
            const days = getM3uArchiveDays({
                tvg: {
                    id: '',
                    name: '',
                    url: '',
                    logo: '',
                    rec: tvgRec,
                },
                timeshift,
                catchup: { days: catchupDays },
            });
            if (days <= maxDays) continue;

            const keys = [
                firstNonBlank(row.tvgId),
                firstNonBlank(row.tvgName),
                firstNonBlank(row.name),
            ].filter((key): key is string => Boolean(key));
            const lookupKey = keys[0] ?? '';
            const usesSource =
                matchesSourceLookup([lookupKey], sourceLookupKeys) ||
                mappedSourceChannel(keys, mappings, sourceChannels);
            if (usesSource) maxDays = days;
        }
    }
    return maxDays;
}

/**
 * Longest positive catch-up window declared by a channel whose guide can come
 * from this XMLTV source. Missing/invalid metadata keeps the 7-day fallback;
 * provider windows are capped so a bad value cannot grow the cache unbounded.
 */
export function resolveEpgArchiveRetentionDays(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    catalogPath?: string
): number {
    if (catalogPath) {
        db.prepare('ATTACH DATABASE ? AS catalog').run(catalogPath);
        try {
            return resolveEpgArchiveRetentionDays(db, sourceUrl);
        } finally {
            // BEGIN IMMEDIATE must never take the catalogue's writer lock.
            db.exec('DETACH DATABASE catalog');
        }
    }
    const directory = sourceChannelDirectory(db, sourceUrl);
    if (directory.ids.length === 0) return DEFAULT_EPG_ARCHIVE_RETENTION_DAYS;

    replaceSourceChannelTable(db, directory.ids);
    try {
        const sourceChannels = new Set(directory.ids);
        const mappings = manualMappings(db);
        const providerMappings = xtreamProviderMappings(db);
        const declaredDays = Math.max(
            xtreamArchiveDays(
                db,
                sourceChannels,
                directory.lookupKeys,
                mappings,
                providerMappings
            ),
            m3uArchiveDays(db, sourceChannels, directory.lookupKeys, mappings)
        );
        return cappedRetentionDays(declaredDays);
    } finally {
        db.prepare(`DELETE FROM ${TEMP_SOURCE_CHANNEL_TABLE}`).run();
    }
}
