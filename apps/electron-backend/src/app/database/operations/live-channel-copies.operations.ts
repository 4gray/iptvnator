import { sql, type SQL } from 'drizzle-orm';
import {
    normalizeEpgNameFlexibly,
    type LiveChannelCopiesRequest,
    type LiveChannelCopy,
} from '@iptvnator/shared/interfaces';
import {
    createCatalogLabelReader,
    type CatalogQuality,
} from '@iptvnator/shared/interfaces/catalog-labels';
import type { AppDatabase } from '../database.types';
import { unlockedCategorySql } from '../parental-lock-state';

/**
 * Backup stream lab: the same live channel in the user's Xtream sources.
 *
 * A live channel has no TMDB id, so a copy is told by its guide id or by
 * its name without the language and quality labels. Numbers stay in the
 * name: "Sport 1" and "Sport 2" are different channels. Only Xtream rows
 * are read: M3U channels are not in the `content` table.
 */

/** Rows read per lookup before the names are compared. */
const CANDIDATE_LIMIT = 300;
/** Copies handed to the player's menu. */
const COPY_LIMIT = 12;
const QUALITY_ORDER: readonly CatalogQuality[] = ['4K', 'FHD', 'HD', 'SD'];

interface ChannelRow {
    title: string;
    xtream_id: number;
    epg_channel_id: string | null;
    category_name: string | null;
    playlist_id: string;
    playlist_name: string;
    server_url: string | null;
}

interface ChannelIdentity {
    /** The name without labels and separators; '' when nothing is left. */
    key: string;
    /** The name without labels, for the search. */
    name: string;
    language: string | null;
    quality: CatalogQuality | null;
    guideId: string;
}

function identityOf(row: ChannelRow): ChannelIdentity {
    const labels = createCatalogLabelReader(
        new Map([[0, row.category_name ?? '']]),
        null
    ).read(row.title, 0);
    return {
        key: normalizeEpgNameFlexibly(labels.title),
        name: labels.title,
        language: labels.language,
        quality: labels.quality,
        guideId: (row.epg_channel_id ?? '').trim().toLowerCase(),
    };
}

function serverOf(url: string | null): string {
    try {
        return url ? new URL(url).hostname.toLowerCase() : '';
    } catch {
        return '';
    }
}

const SELECT_CHANNEL = sql`
    SELECT
        c.title AS title,
        c.xtream_id AS xtream_id,
        c.epg_channel_id AS epg_channel_id,
        cat.name AS category_name,
        cat.playlist_id AS playlist_id,
        p.name AS playlist_name,
        p.serverUrl AS server_url
`;

const FROM_VISIBLE_LIVE = (): SQL => sql`
    INNER JOIN categories AS cat ON c.category_id = cat.id
    INNER JOIN playlists AS p ON cat.playlist_id = p.id
    WHERE c.type = 'live'
    AND cat.hidden = 0
    AND p.type = 'xtream'
    ${unlockedCategorySql()}
`;

/** The trigram index cannot match a word shorter than three characters. */
function ftsMatchQuery(name: string): string {
    return name
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 3)
        .map((word) => `"${word.replace(/"/g, '""')}"`)
        .join(' AND ');
}

async function readCandidates(
    db: AppDatabase,
    wanted: ChannelIdentity,
    rawGuideId: string
): Promise<ChannelRow[]> {
    const rows: ChannelRow[] = [];
    if (rawGuideId) {
        // Equality on the stored spellings, so the column's index serves it.
        rows.push(
            ...((await db.all(sql`
                ${SELECT_CHANNEL}
                FROM content AS c
                ${FROM_VISIBLE_LIVE()}
                AND c.epg_channel_id IN (${rawGuideId}, ${rawGuideId.toLowerCase()}, ${rawGuideId.toUpperCase()})
                LIMIT ${CANDIDATE_LIMIT}
            `)) as ChannelRow[])
        );
    }

    const match = ftsMatchQuery(wanted.name);
    try {
        rows.push(
            ...((match
                ? await db.all(sql`
                      ${SELECT_CHANNEL}
                      FROM content_title_fts
                      INNER JOIN content AS c ON c.id = content_title_fts.rowid
                      ${FROM_VISIBLE_LIVE()}
                      AND content_title_fts MATCH ${match}
                      ORDER BY rank
                      LIMIT ${CANDIDATE_LIMIT}
                  `)
                : wanted.name.trim()
                  ? await db.all(sql`
                        ${SELECT_CHANNEL}
                        FROM content AS c
                        ${FROM_VISIBLE_LIVE()}
                        AND instr(LOWER(c.title), ${wanted.name.trim().toLowerCase()}) > 0
                        LIMIT ${CANDIDATE_LIMIT}
                    `)
                  : []) as ChannelRow[])
        );
    } catch {
        // A name the index cannot parse: the guide id rows are the answer.
    }
    return rows;
}

function matchOf(
    wanted: ChannelIdentity,
    candidate: ChannelIdentity
): LiveChannelCopy['match'] | null {
    if (wanted.guideId && wanted.guideId === candidate.guideId) {
        return 'reliable';
    }
    if (!wanted.key || wanted.key !== candidate.key) {
        return null;
    }
    return wanted.language === candidate.language ? 'reliable' : 'similar';
}

function qualityRank(quality: string | null): number {
    const index = QUALITY_ORDER.indexOf(quality as CatalogQuality);
    return index === -1 ? QUALITY_ORDER.length : index;
}

/** `DB_FIND_LIVE_CHANNEL_COPIES`: best copies first. */
export async function findLiveChannelCopies(
    db: AppDatabase,
    request: LiveChannelCopiesRequest
): Promise<LiveChannelCopy[]> {
    const playlistId = request?.playlistId;
    const xtreamId = Number(request?.xtreamId);
    if (typeof playlistId !== 'string' || !Number.isFinite(xtreamId)) {
        return [];
    }

    const own = (
        (await db.all(sql`
            ${SELECT_CHANNEL}
            FROM content AS c
            ${FROM_VISIBLE_LIVE()}
            AND cat.playlist_id = ${playlistId}
            AND c.xtream_id = ${xtreamId}
            LIMIT 1
        `)) as ChannelRow[]
    )[0];
    if (!own) {
        return [];
    }

    const wanted = identityOf(own);
    const ownServer = serverOf(own.server_url);
    const copies = new Map<string, LiveChannelCopy>();
    const rows = await readCandidates(
        db,
        wanted,
        (own.epg_channel_id ?? '').trim()
    );
    for (const row of rows) {
        const key = `${row.playlist_id}:${row.xtream_id}`;
        if (
            copies.has(key) ||
            (row.playlist_id === playlistId && row.xtream_id === xtreamId)
        ) {
            continue;
        }
        const candidate = identityOf(row);
        const match = matchOf(wanted, candidate);
        if (!match) {
            continue;
        }
        copies.set(key, {
            playlistId: row.playlist_id,
            playlistName: row.playlist_name,
            xtreamId: row.xtream_id,
            title: row.title,
            match,
            quality: candidate.quality,
            sameServer:
                row.playlist_id === playlistId ||
                (!!ownServer && serverOf(row.server_url) === ownServer),
        });
    }

    return [...copies.values()]
        .sort(
            (a, b) =>
                Number(a.match === 'similar') - Number(b.match === 'similar') ||
                Number(a.sameServer) - Number(b.sameServer) ||
                qualityRank(a.quality) - qualityRank(b.quality) ||
                a.playlistName.localeCompare(b.playlistName)
        )
        .slice(0, COPY_LIMIT);
}
