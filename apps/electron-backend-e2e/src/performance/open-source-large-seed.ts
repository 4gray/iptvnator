import { join } from 'node:path';

import Database from 'better-sqlite3';

/**
 * Points one Xtream portal of a journey profile at another origin, so the
 * large-library profile (whose portals refuse every connection) has one
 * portal the app sees as active.
 *
 * Runs under Electron as Node (see `electron-node-script.ts`);
 * `open-source-large.journey.ts` spawns it with `<profile directory>
 * <playlist id> <origin>`. Nothing imports this module.
 */
function main(): void {
    const [profileDirectory, playlistId, origin] = process.argv.slice(2);
    if (!profileDirectory || !playlistId || !origin) {
        throw new Error('open-source-large-seed-arguments');
    }
    const sqlite = new Database(
        join(profileDirectory, 'databases', 'iptvnator.db')
    );
    try {
        const { changes } = sqlite
            .prepare('UPDATE playlists SET serverUrl = ? WHERE id = ?')
            .run(origin, playlistId);
        if (changes !== 1) {
            throw new Error(`open-source-large-seed-playlist: ${changes}`);
        }
        sqlite.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        sqlite.close();
    }
}

main();
