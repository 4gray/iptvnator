/* Diagnostics run outside the timed UI mutation. All input is synthetic. */
const {
    Worker,
    isMainThread,
    parentPort,
    workerData,
} = require('node:worker_threads');
const { createHash } = require('node:crypto');
const { statSync } = require('node:fs');
const Sqlite = require('better-sqlite3');
const hash = (value) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
function snapshot(path) {
    const db = new Sqlite(path, { readonly: true, fileMustExist: true });
    try {
        // The desktop app keeps an M3U document in `playlist_payloads`;
        // builds before that table read it from the playlists row.
        const moved = db
            .prepare(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'playlist_payloads'"
            )
            .get();
        const rows = db
            .prepare(
                moved
                    ? `SELECT id, favorites, recently_viewed,
                              COALESCE(playlists.payload, moved.payload) AS payload
                       FROM playlists LEFT JOIN playlist_payloads AS moved
                         ON moved.playlist_id = playlists.id`
                    : 'SELECT id, favorites, recently_viewed, payload FROM playlists'
            )
            .all();
        if (rows.length !== 1) throw new Error('favorite-fixture-source-count');
        const row = rows[0];
        const payload = JSON.parse(row.payload);
        return {
            id: row.id,
            favorites: JSON.parse(row.favorites ?? '[]'),
            itemCount: payload.playlist.items.length,
            itemsHash: hash(payload.playlist.items),
            history: row.recently_viewed,
            payloadBytes: Buffer.byteLength(row.payload),
            sqlite: db.prepare('SELECT sqlite_version() AS version').get()
                .version,
            walAllocatedBytes: walBytes(path),
        };
    } finally {
        db.close();
    }
}
function walBytes(path) {
    try {
        return statSync(`${path}-wal`).size;
    } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
    }
}
async function walDiagnostic(sourcePath, copyPath) {
    const source = new Sqlite(sourcePath, {
        readonly: true,
        fileMustExist: true,
    });
    try {
        await source.backup(copyPath);
    } finally {
        source.close();
    }
    const db = new Sqlite(copyPath);
    try {
        db.pragma('journal_mode = WAL');
        db.pragma('wal_autocheckpoint = 0');
        const row = db.prepare('SELECT id, favorites FROM playlists').get();
        const initial = JSON.parse(row.favorites ?? '[]');
        const added = [...initial, 'https://example.test/a'];
        const cases = [
            ['add', added],
            ['replace-same-length', [...initial, 'https://example.test/b']],
            ['remove', initial],
        ];
        const results = [];
        for (const [action, favorites] of cases) {
            db.pragma('wal_checkpoint(TRUNCATE)');
            db.prepare('UPDATE playlists SET favorites = ? WHERE id = ?').run(
                JSON.stringify(favorites),
                row.id
            );
            results.push({
                action,
                walBytes: walBytes(copyPath),
                favoritesBytes: Buffer.byteLength(JSON.stringify(favorites)),
            });
        }
        return {
            sql: 'UPDATE playlists SET favorites = ? WHERE id = ?',
            pageSize: db.pragma('page_size', { simple: true }),
            autocheckpoint: 0,
            results,
        };
    } finally {
        db.close();
    }
}
// Read/parse/hash in a disposable diagnostic worker so validation does not
// leave a large catalog in the measured main V8 heap before the next action.
function readSnapshot(path) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: { path } });
        let result;
        worker.once('message', (message) => {
            result = message;
        });
        worker.once('error', reject);
        worker.once('exit', (code) => {
            if (code !== 0 || !result)
                reject(new Error('favorite-database-reader-exit'));
            else resolve(result);
        });
    });
}
module.exports = { snapshot: readSnapshot, walDiagnostic };
if (!isMainThread) parentPort.postMessage(snapshot(workerData.path));
