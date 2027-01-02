/**
 * Disk space the app occupies, as shown in Settings → Storage.
 *
 * Almost everything lives in one SQLite file, so the per-part numbers are
 * page counts from `dbstat`; a part shared by several sources is split by
 * row count, which is why those items are flagged `estimated`.
 */
export type StoragePartKind =
    | 'xtream'
    | 'm3u'
    | 'stalker'
    | 'epg'
    | 'tmdb'
    | 'personal'
    | 'downloads'
    | 'image-cache'
    /** Dashboard covers captured from watched channels (renderer storage). */
    | 'channel-frames'
    | 'db-free';

/** One source, guide source or file inside a part. */
export interface StoragePartItem {
    /** Playlist id, EPG source URL, or `download:<id>` / `recording:<id>`. */
    readonly id: string;
    readonly label: string;
    readonly bytes: number;
    /** Catalog items, channels or programmes behind the bytes. */
    readonly count?: number;
}

export interface StoragePart {
    readonly kind: StoragePartKind;
    readonly bytes: number;
    /** Split by row share rather than measured. */
    readonly estimated: boolean;
    readonly items: readonly StoragePartItem[];
}

/** The database worker's share of the answer: everything inside the file. */
export interface DatabaseStorageUsage {
    /** Database file plus its write-ahead log. */
    readonly fileBytes: number;
    readonly parts: readonly StoragePart[];
}

/**
 * What the desktop process can measure: the database parts and the image
 * cache. Downloads and recordings are added by the renderer from the lists
 * it already keeps, so their sizes follow the same file checks as the
 * download manager.
 */
export interface StorageUsage {
    /** Epoch milliseconds. */
    readonly measuredAt: number;
    readonly databaseBytes: number;
    readonly dataDirectory: string;
    /** Free space on the volume holding the database; null when unknown. */
    readonly freeDiskBytes: number | null;
    readonly parts: readonly StoragePart[];
}

type CompactDatabaseStatus =
    | 'compacted'
    /** Another writer (an import, an EPG refresh) held the database. */
    | 'busy'
    /** Compacting needs room for a second copy of the database. */
    | 'no-space';

export interface CompactDatabaseResult {
    readonly status: CompactDatabaseStatus;
    readonly beforeBytes: number;
    readonly afterBytes: number;
}
