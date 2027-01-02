import { sql } from 'drizzle-orm';
import {
    STREAM_PASSPORT_STARTS_KEPT,
    type StreamPassport,
    type StreamPassportFacts,
    type StreamPassportKey,
    type StreamPassportStart,
    type StreamPassportUpdate,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * Stream passports: what a stream delivered when it last played and how its
 * recent starts went. Written by the player page, read by the backup stream
 * lab to describe a channel's copies and to order a search among them.
 */

/** Passports read per request: a channel and its copies. */
const MAX_KEYS_PER_LOOKUP = 40;
const CONTENT_TYPES = ['live', 'movie', 'episode'];

interface PassportRow {
    playlist_id: string;
    content_type: StreamPassportKey['contentType'];
    item_id: string;
    width: number | null;
    height: number | null;
    fps: number | null;
    video_codec: string | null;
    audio_codec: string | null;
    audio_languages: string | null;
    bitrate_bps: number | null;
    sampled_at: number | null;
    starts: string;
}

function isKey(key: StreamPassportKey | null | undefined): boolean {
    return (
        typeof key?.playlistId === 'string' &&
        key.playlistId !== '' &&
        typeof key.itemId === 'string' &&
        key.itemId !== '' &&
        CONTENT_TYPES.includes(key.contentType)
    );
}

function parseList<T>(text: string | null, keep: (value: T) => boolean): T[] {
    try {
        const value: unknown = JSON.parse(text ?? '[]');
        return Array.isArray(value) ? (value as T[]).filter(keep) : [];
    } catch {
        return [];
    }
}

const isStart = (start: StreamPassportStart) =>
    Number.isFinite(start?.at) && typeof start.ok === 'boolean';

function toPassport(row: PassportRow): StreamPassport {
    return {
        playlistId: row.playlist_id,
        contentType: row.content_type,
        itemId: row.item_id,
        facts:
            row.sampled_at === null
                ? null
                : {
                      width: row.width,
                      height: row.height,
                      fps: row.fps,
                      videoCodec: row.video_codec,
                      audioCodec: row.audio_codec,
                      audioLanguages: parseList<string>(
                          row.audio_languages,
                          (language) => typeof language === 'string'
                      ),
                      bitrateBps: row.bitrate_bps,
                  },
        starts: parseList(row.starts, isStart),
    };
}

async function readRow(
    db: AppDatabase,
    key: StreamPassportKey
): Promise<PassportRow | undefined> {
    const rows = (await db.all(sql`
        SELECT * FROM stream_passports
        WHERE playlist_id = ${key.playlistId}
          AND content_type = ${key.contentType}
          AND item_id = ${key.itemId}
    `)) as PassportRow[];
    return rows[0];
}

export async function getStreamPassports(
    db: AppDatabase,
    keys: StreamPassportKey[]
): Promise<StreamPassport[]> {
    const wanted = (Array.isArray(keys) ? keys : [])
        .filter(isKey)
        .slice(0, MAX_KEYS_PER_LOOKUP);
    const passports: StreamPassport[] = [];
    for (const key of wanted) {
        const row = await readRow(db, key);
        if (row) passports.push(toPassport(row));
    }
    return passports;
}

const finite = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value.slice(0, 64) : null;

function nextStarts(
    stored: StreamPassportStart[],
    update: StreamPassportUpdate
): StreamPassportStart[] {
    const starts = [...stored];
    const start = update.start;
    if (start && isStart(start)) {
        starts.push({
            at: start.at,
            ok: start.ok,
            startMs: start.ok ? finite(start.startMs) : null,
        });
    }
    const last = starts.at(-1);
    if (update.dropped && last?.ok) last.dropped = true;
    return starts.slice(-STREAM_PASSPORT_STARTS_KEPT);
}

type FactColumns = Pick<
    PassportRow,
    | 'width'
    | 'height'
    | 'fps'
    | 'video_codec'
    | 'audio_codec'
    | 'audio_languages'
    | 'bitrate_bps'
    | 'sampled_at'
>;

const NO_FACTS: FactColumns = {
    width: null,
    height: null,
    fps: null,
    video_codec: null,
    audio_codec: null,
    audio_languages: null,
    bitrate_bps: null,
    sampled_at: null,
};

/** Fresh facts as columns; without them the stored ones stay. */
function factColumns(
    facts: StreamPassportFacts | undefined,
    stored: PassportRow | undefined,
    now: number
): FactColumns {
    if (!facts) return stored ?? NO_FACTS;
    const languages = Array.isArray(facts.audioLanguages)
        ? facts.audioLanguages
        : [];
    return {
        width: finite(facts.width),
        height: finite(facts.height),
        fps: finite(facts.fps),
        video_codec: text(facts.videoCodec),
        audio_codec: text(facts.audioCodec),
        audio_languages: JSON.stringify(
            languages.map(text).filter(Boolean).slice(0, 16)
        ),
        bitrate_bps: finite(facts.bitrateBps),
        sampled_at: now,
    };
}

/**
 * Adds to one passport what the update carries and keeps the rest. A source
 * that was deleted meanwhile is skipped: its passports went with it.
 */
export async function saveStreamPassport(
    db: AppDatabase,
    update: StreamPassportUpdate
): Promise<{ success: boolean }> {
    if (!isKey(update)) return { success: false };
    const stored = await readRow(db, update);
    const starts = JSON.stringify(
        nextStarts(stored ? parseList(stored.starts, isStart) : [], update)
    );
    const now = Date.now();
    const facts = factColumns(update.facts, stored, now);
    try {
        await db.run(sql`
            INSERT INTO stream_passports (
                playlist_id, content_type, item_id, width, height, fps,
                video_codec, audio_codec, audio_languages, bitrate_bps,
                sampled_at, starts, updated_at
            ) VALUES (
                ${update.playlistId}, ${update.contentType}, ${update.itemId},
                ${facts.width}, ${facts.height}, ${facts.fps},
                ${facts.video_codec}, ${facts.audio_codec},
                ${facts.audio_languages}, ${facts.bitrate_bps},
                ${facts.sampled_at}, ${starts}, ${now}
            )
            ON CONFLICT (playlist_id, content_type, item_id) DO UPDATE SET
                width = excluded.width, height = excluded.height,
                fps = excluded.fps, video_codec = excluded.video_codec,
                audio_codec = excluded.audio_codec,
                audio_languages = excluded.audio_languages,
                bitrate_bps = excluded.bitrate_bps,
                sampled_at = excluded.sampled_at, starts = excluded.starts,
                updated_at = excluded.updated_at
        `);
        return { success: true };
    } catch {
        return { success: false };
    }
}
