/**
 * Chromium's own caches, as one "browser cache" part in Settings → Storage.
 * Everything here rebuilds itself on demand, so clearing it is always safe.
 */

import { app, session } from 'electron';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

type CacheSession = Pick<
    Electron.Session,
    | 'getCacheSize'
    | 'clearCache'
    | 'clearCodeCaches'
    | 'clearStorageData'
    | 'storagePath'
>;

/**
 * Folders next to the HTTP cache that the session can clear: compiled
 * scripts (`clearCodeCaches`) and GPU shaders (`shadercache`). The HTTP
 * cache itself is measured by the session, not by walking its folder.
 */
const CLEARABLE_CACHE_DIRECTORIES = ['Code Cache', 'GPUCache'] as const;

/** Bytes of regular files below a folder; links are not followed. */
async function directoryBytes(path: string): Promise<number> {
    let entries;
    try {
        entries = await readdir(path, { withFileTypes: true });
    } catch {
        return 0;
    }
    const sizes = await Promise.all(
        entries.map(async (entry) => {
            const child = join(path, entry.name);
            if (entry.isDirectory()) return directoryBytes(child);
            if (!entry.isFile()) return 0;
            try {
                return (await lstat(child)).size;
            } catch {
                return 0;
            }
        })
    );
    return sizes.reduce((sum, size) => sum + size, 0);
}

export async function browserCacheBytes(
    cacheSession: CacheSession = session.defaultSession
): Promise<number> {
    const root = cacheSession.storagePath ?? app.getPath('sessionData');
    const sizes = await Promise.all([
        cacheSession.getCacheSize().catch(() => 0),
        ...CLEARABLE_CACHE_DIRECTORIES.map((name) =>
            directoryBytes(join(root, name))
        ),
    ]);
    return sizes.reduce((sum, size) => sum + size, 0);
}

export async function clearBrowserCache(
    cacheSession: CacheSession = session.defaultSession
): Promise<void> {
    await cacheSession.clearCache();
    await cacheSession.clearCodeCaches({});
    await cacheSession.clearStorageData({ storages: ['shadercache'] });
}
