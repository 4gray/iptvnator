import type { DownloadItem } from '@iptvnator/services/downloads';
import type { RecordingItem } from '@iptvnator/services/recordings';
import type {
    StoragePart,
    StoragePartItem,
    StoragePartKind,
    StorageUsage,
} from '@iptvnator/shared/interfaces';

/** What a part's own button does; `null` parts are only reported. */
type StorageRowAction =
    | 'clear-epg'
    | 'clear-tmdb'
    | 'clear-image-cache'
    | 'clear-channel-frames'
    | 'compact'
    | 'manage-downloads';

export interface StorageRow {
    readonly kind: StoragePartKind;
    readonly bytes: number;
    /** Share of the total, 0 to 100, for the bar and the row's own meter. */
    readonly percent: number;
    readonly estimated: boolean;
    readonly items: readonly StoragePartItem[];
    readonly labelKey: string;
    readonly descriptionKey: string;
    readonly action: StorageRowAction | null;
    readonly actionLabelKey: string | null;
}

export interface StorageView {
    readonly totalBytes: number;
    readonly rows: readonly StorageRow[];
}

type PartDefinition = Pick<
    StorageRow,
    'kind' | 'labelKey' | 'descriptionKey' | 'action' | 'actionLabelKey'
>;

const PARTS: readonly PartDefinition[] = [
    {
        kind: 'xtream',
        labelKey: 'SETTINGS.STORAGE.PART_XTREAM',
        descriptionKey: 'SETTINGS.STORAGE.DESC_XTREAM',
        action: null,
        actionLabelKey: null,
    },
    {
        kind: 'm3u',
        labelKey: 'SETTINGS.STORAGE.PART_M3U',
        descriptionKey: 'SETTINGS.STORAGE.DESC_M3U',
        action: null,
        actionLabelKey: null,
    },
    {
        kind: 'stalker',
        labelKey: 'SETTINGS.STORAGE.PART_STALKER',
        descriptionKey: 'SETTINGS.STORAGE.DESC_STALKER',
        action: null,
        actionLabelKey: null,
    },
    {
        kind: 'epg',
        labelKey: 'SETTINGS.STORAGE.PART_EPG',
        descriptionKey: 'SETTINGS.STORAGE.DESC_EPG',
        action: 'clear-epg',
        actionLabelKey: 'SETTINGS.STORAGE.CLEAR',
    },
    {
        kind: 'tmdb',
        labelKey: 'SETTINGS.STORAGE.PART_TMDB',
        descriptionKey: 'SETTINGS.STORAGE.DESC_TMDB',
        action: 'clear-tmdb',
        actionLabelKey: 'SETTINGS.STORAGE.CLEAR',
    },
    {
        kind: 'personal',
        labelKey: 'SETTINGS.STORAGE.PART_PERSONAL',
        descriptionKey: 'SETTINGS.STORAGE.DESC_PERSONAL',
        action: null,
        actionLabelKey: null,
    },
    {
        kind: 'downloads',
        labelKey: 'SETTINGS.STORAGE.PART_DOWNLOADS',
        descriptionKey: 'SETTINGS.STORAGE.DESC_DOWNLOADS',
        action: 'manage-downloads',
        actionLabelKey: 'SETTINGS.STORAGE.MANAGE_DOWNLOADS',
    },
    {
        kind: 'image-cache',
        labelKey: 'SETTINGS.STORAGE.PART_IMAGE_CACHE',
        descriptionKey: 'SETTINGS.STORAGE.DESC_IMAGE_CACHE',
        action: 'clear-image-cache',
        actionLabelKey: 'SETTINGS.STORAGE.CLEAR',
    },
    {
        kind: 'channel-frames',
        labelKey: 'SETTINGS.STORAGE.PART_CHANNEL_FRAMES',
        descriptionKey: 'SETTINGS.STORAGE.DESC_CHANNEL_FRAMES',
        action: 'clear-channel-frames',
        actionLabelKey: 'SETTINGS.STORAGE.CLEAR',
    },
    {
        kind: 'db-free',
        labelKey: 'SETTINGS.STORAGE.PART_DB_FREE',
        descriptionKey: 'SETTINGS.STORAGE.DESC_DB_FREE',
        action: 'compact',
        actionLabelKey: 'SETTINGS.STORAGE.COMPACT',
    },
];

/** Below this a part has nothing worth clearing: an empty table still owns a page or two. */
export const STORAGE_CLEARABLE_MIN_BYTES = 64 * 1024;

/** "1.4 GB": binary units, one decimal, as the download manager prints sizes. */
export function formatStorageBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 1) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(
        Math.floor(Math.log(bytes) / Math.log(1024)),
        units.length - 1
    );
    const value = bytes / 1024 ** index;
    return `${parseFloat(value.toFixed(index === 0 ? 0 : 1))} ${units[index]}`;
}

/**
 * A guide source as a label. Provider guide URLs carry the account's
 * username and password in the query string, so only host and path show.
 */
export function storageSourceLabel(source: string): string {
    try {
        const url = new URL(source);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return `${url.host}${url.pathname === '/' ? '' : url.pathname}`;
        }
    } catch {
        // A local file path: its name is enough.
    }
    return source.split(/[\\/]/).pop() || source;
}

/** Files on disk the download manager owns, from the lists it already keeps. */
export function buildDownloadsPart(
    downloads: readonly DownloadItem[],
    recordings: readonly RecordingItem[]
): StoragePart {
    const items: StoragePartItem[] = [];
    for (const download of downloads) {
        if (!download.filePath || download.fileAvailability === 'missing') {
            continue;
        }
        const bytes =
            download.status === 'completed'
                ? (download.totalBytes ?? download.bytesDownloaded ?? 0)
                : (download.bytesDownloaded ?? 0);
        if (bytes > 0) {
            items.push({
                id: `download:${download.id}`,
                label: download.title,
                bytes,
            });
        }
    }
    for (const recording of recordings) {
        const bytes = recording.fileSizeBytes ?? 0;
        if (recording.fileAvailability === 'missing' || bytes <= 0) continue;
        items.push({
            id: `recording:${recording.id}`,
            label: recording.programTitle
                ? `${recording.channelName} · ${recording.programTitle}`
                : recording.channelName,
            bytes,
        });
    }
    items.sort((a, b) => b.bytes - a.bytes);
    return {
        kind: 'downloads',
        bytes: items.reduce((sum, item) => sum + item.bytes, 0),
        estimated: false,
        items,
    };
}

/** Cover frames live in the renderer's IndexedDB, not in the database. */
export function buildChannelFramesPart(usage: {
    readonly count: number;
    readonly bytes: number;
}): StoragePart {
    return {
        kind: 'channel-frames',
        bytes: usage.bytes,
        estimated: false,
        items: [],
    };
}

/** The page's rows in a fixed order, so the bar does not reshuffle after a clean-up. */
export function buildStorageView(
    usage: StorageUsage,
    ...rendererParts: StoragePart[]
): StorageView {
    const parts = new Map<StoragePartKind, StoragePart>(
        [...usage.parts, ...rendererParts].map((part) => [part.kind, part])
    );
    const totalBytes = [...parts.values()].reduce(
        (sum, part) => sum + part.bytes,
        0
    );
    const rows = PARTS.map((definition) => {
        const part = parts.get(definition.kind);
        const bytes = part?.bytes ?? 0;
        const items = part?.items ?? [];
        return {
            ...definition,
            bytes,
            percent: totalBytes > 0 ? (bytes / totalBytes) * 100 : 0,
            estimated: part?.estimated ?? false,
            items:
                definition.kind === 'epg'
                    ? items.map((item) => ({
                          ...item,
                          label: storageSourceLabel(item.label),
                      }))
                    : items,
        };
    });
    return { totalBytes, rows };
}

/** Parts the page can empty in one click without losing anything that cannot come back. */
const RECLAIMABLE_ACTIONS: ReadonlySet<StorageRowAction> = new Set([
    'clear-image-cache',
    'compact',
    'clear-tmdb',
]);

/** Below this a quick clean-up is not worth offering above the list. */
const STORAGE_RECLAIM_MIN_BYTES = 16 * 1024 * 1024;

/** One "can free" shortcut: a part's own action, or the watched downloads. */
export interface StorageReclaimEntry {
    readonly kind: StoragePartKind;
    readonly labelKey: string;
    readonly bytes: number;
    /** Files behind a watched-downloads entry. */
    readonly count?: number;
    /** The part whose action runs; `null` for the watched downloads. */
    readonly row: StorageRow | null;
}

interface StorageReclaim {
    readonly totalBytes: number;
    /** Largest first. */
    readonly entries: readonly StorageReclaimEntry[];
}

/**
 * The "can free" shortcuts: rebuildable caches, unused database pages and
 * downloads already watched to the end.
 */
export function buildStorageReclaim(
    view: StorageView,
    watched: { readonly ids: readonly number[]; readonly bytes: number }
): StorageReclaim {
    const entries: StorageReclaimEntry[] = view.rows
        .filter(
            (row) => row.action !== null && RECLAIMABLE_ACTIONS.has(row.action)
        )
        .map((row) => ({
            kind: row.kind,
            labelKey: row.labelKey,
            bytes: row.bytes,
            row,
        }));
    entries.push({
        kind: 'downloads',
        labelKey: 'SETTINGS.STORAGE.WATCHED_DOWNLOADS',
        bytes: watched.bytes,
        count: watched.ids.length,
        row: null,
    });
    const offered = entries
        .filter((entry) => entry.bytes >= STORAGE_RECLAIM_MIN_BYTES)
        .sort((a, b) => b.bytes - a.bytes);
    return {
        totalBytes: offered.reduce((sum, entry) => sum + entry.bytes, 0),
        entries: offered,
    };
}
