import { createHash, randomBytes } from 'node:crypto';
import {
    lstat,
    mkdir,
    readdir,
    rename,
    unlink,
    writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Downloads');

/**
 * App-owned offline artwork for completed downloads. Files live in one flat
 * directory under Electron `userData`, named `<sha256(url)>.<ext>`; nothing
 * else in that directory is ever served or trusted. See "Offline artwork" in
 * docs/architecture/download-manager.md.
 */
export const DOWNLOAD_ARTWORK_SCHEME = 'iptvnator-artwork';
export const DOWNLOAD_ARTWORK_HOST = 'image';
export const DOWNLOAD_ARTWORK_DIRECTORY = 'download-artwork';
/** Per-image ceiling, enforced while fetching and again when serving. */
export const DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Whole-cache ceiling; new artwork is skipped (not evicted for) above it. */
export const DOWNLOAD_ARTWORK_MAX_CACHE_BYTES = 512 * 1024 * 1024;

export const DOWNLOAD_ARTWORK_EXTENSIONS = [
    'avif',
    'bmp',
    'gif',
    'jpg',
    'png',
    'webp',
] as const;
export type DownloadArtworkExtension =
    (typeof DOWNLOAD_ARTWORK_EXTENSIONS)[number];

export const DOWNLOAD_ARTWORK_CONTENT_TYPES: Record<
    DownloadArtworkExtension,
    string
> = {
    avif: 'image/avif',
    bmp: 'image/bmp',
    gif: 'image/gif',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
};

const KEY_PATTERN = /^[0-9a-f]{64}$/;
const FILE_PATTERN = /^([0-9a-f]{64})\.(avif|bmp|gif|jpg|png|webp)$/;
const TEMPORARY_FILE_PATTERN = /^[0-9a-f]{64}\.[0-9a-z.]+\.tmp$/;

export interface DownloadArtworkEntry {
    readonly extension: DownloadArtworkExtension;
    readonly size: number;
}

export function downloadArtworkKey(url: string): string {
    return createHash('sha256').update(url, 'utf8').digest('hex');
}

export function isDownloadArtworkKey(value: string): boolean {
    return KEY_PATTERN.test(value);
}

export function downloadArtworkLocalUrl(key: string): string {
    return `${DOWNLOAD_ARTWORK_SCHEME}://${DOWNLOAD_ARTWORK_HOST}/${key}`;
}

function isMissing(error: unknown): boolean {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * In-memory index over the artwork directory. The index is loaded once from
 * disk and then kept in step with every write and removal this process makes,
 * so list decoration never touches the filesystem. A file deleted behind the
 * app's back only makes the protocol answer 404 until the next reconcile.
 */
export class DownloadArtworkStore {
    private entries: Map<string, DownloadArtworkEntry> | null = null;
    private loading: Promise<void> | null = null;

    constructor(private readonly directory: () => string) {}

    get path(): string {
        return this.directory();
    }

    load(): Promise<void> {
        if (this.entries) return Promise.resolve();
        this.loading ??= this.readIndex().finally(() => {
            this.loading = null;
        });
        return this.loading;
    }

    has(key: string): boolean {
        return this.entries?.has(key) ?? false;
    }

    keys(): string[] {
        return [...(this.entries?.keys() ?? [])];
    }

    totalBytes(): number {
        let total = 0;
        for (const entry of this.entries?.values() ?? []) total += entry.size;
        return total;
    }

    /** Absolute path of a cached file, only for a well-formed indexed key. */
    filePath(
        key: string
    ): { path: string; entry: DownloadArtworkEntry } | undefined {
        const entry = isDownloadArtworkKey(key)
            ? this.entries?.get(key)
            : undefined;
        return entry
            ? {
                  entry,
                  path: join(this.directory(), `${key}.${entry.extension}`),
              }
            : undefined;
    }

    async write(
        key: string,
        extension: DownloadArtworkExtension,
        bytes: Uint8Array
    ): Promise<void> {
        if (!isDownloadArtworkKey(key)) throw new Error('Invalid artwork key');
        await this.load();
        const directory = this.directory();
        await mkdir(directory, { mode: 0o700, recursive: true });
        const suffix = `${process.pid}.${randomBytes(6).toString('hex')}`;
        const temporary = join(directory, `${key}.${suffix}.tmp`);
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        try {
            await rename(temporary, join(directory, `${key}.${extension}`));
        } catch (error) {
            await unlink(temporary).catch(() => undefined);
            throw error;
        }
        const previous = this.entries?.get(key);
        this.entries?.set(key, { extension, size: bytes.byteLength });
        if (previous && previous.extension !== extension) {
            await this.unlinkQuietly(
                join(directory, `${key}.${previous.extension}`)
            );
        }
    }

    /** Drops an entry whose file vanished; it is fetched again later. */
    forget(key: string): void {
        this.entries?.delete(key);
    }

    /**
     * Re-checks every indexed file so one deleted behind the app's back is
     * refetched instead of being reported (and served) as a 404 forever.
     * Returns how many entries were dropped.
     */
    async revalidate(): Promise<number> {
        await this.load();
        let dropped = 0;
        for (const key of this.keys()) {
            const located = this.filePath(key);
            if (!located) continue;
            try {
                const stats = await lstat(located.path);
                if (stats.isFile() && !stats.isSymbolicLink()) continue;
            } catch (error) {
                if (!isMissing(error)) continue;
            }
            this.forget(key);
            dropped += 1;
        }
        return dropped;
    }

    /**
     * Deletes a cached file. The entry leaves the index only once the file is
     * gone, so a locked file keeps counting toward the cache ceiling and the
     * next reconcile retries it. Returns whether the file is gone.
     */
    async remove(key: string): Promise<boolean> {
        const located = this.filePath(key);
        if (!located) return true;
        const removed = await this.unlinkQuietly(located.path);
        if (removed) this.entries?.delete(key);
        return removed;
    }

    private async unlinkQuietly(path: string): Promise<boolean> {
        try {
            await unlink(path);
            return true;
        } catch (error) {
            if (isMissing(error)) return true;
            logger.warn('Could not remove cached artwork');
            return false;
        }
    }

    private async readIndex(): Promise<void> {
        const directory = this.directory();
        const entries = new Map<string, DownloadArtworkEntry>();
        let names: string[] = [];
        try {
            names = await readdir(directory);
        } catch (error) {
            if (!isMissing(error)) throw error;
        }
        for (const name of names) {
            const path = join(directory, name);
            if (TEMPORARY_FILE_PATTERN.test(name)) {
                await this.unlinkQuietly(path);
                continue;
            }
            const match = FILE_PATTERN.exec(name);
            if (!match) continue;
            if (entries.has(match[1])) {
                // A crash between rename and the old-extension unlink.
                await this.unlinkQuietly(path);
                continue;
            }
            try {
                const stats = await lstat(path);
                if (!stats.isFile() || stats.isSymbolicLink()) continue;
                entries.set(match[1], {
                    extension: match[2] as DownloadArtworkExtension,
                    size: stats.size,
                });
            } catch (error) {
                if (!isMissing(error)) throw error;
            }
        }
        this.entries = entries;
    }
}
