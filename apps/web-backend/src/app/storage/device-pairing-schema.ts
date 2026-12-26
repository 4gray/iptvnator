import type { Database } from 'better-sqlite3';

export function ensureDevicePairingSchema(db: Database): void {
    db.exec(
        'CREATE TABLE IF NOT EXISTS server_paired_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_digest TEXT NOT NULL UNIQUE)'
    );
    const columns = db.pragma('table_info(server_paired_devices)') as {
        name: string;
    }[];
    if (!columns.some((column) => column.name === 'can_approve'))
        db.exec(
            'ALTER TABLE server_paired_devices ADD COLUMN can_approve INTEGER NOT NULL DEFAULT 0'
        );
    if (!columns.some((column) => column.name === 'cloudflare'))
        db.exec(
            'ALTER TABLE server_paired_devices ADD COLUMN cloudflare INTEGER NOT NULL DEFAULT 0'
        );
    if (!columns.some((column) => column.name === 'revoked'))
        db.exec(
            'ALTER TABLE server_paired_devices ADD COLUMN revoked INTEGER NOT NULL DEFAULT 0'
        );
    db.exec(
        'CREATE TABLE IF NOT EXISTS server_pairing_settings (id INTEGER PRIMARY KEY CHECK(id = 1), password_hash TEXT NOT NULL)'
    );
}
