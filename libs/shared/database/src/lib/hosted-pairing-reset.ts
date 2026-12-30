import type Database from 'better-sqlite3';

/** Revokes all local and Cloudflare devices, whether currently visible or not.
 * Retain Cloudflare tombstones so revoked clients require a fresh invitation.
 * Never modify library or instance data. */
export function revokeHostedPairingCredentials(
    db: Database.Database,
    clearPassword: boolean
): void {
    db.transaction(() => {
        const columns = db.pragma('table_info(server_paired_devices)') as {
            name: string;
        }[];
        if (columns.length) {
            const names = new Set(columns.map(({ name }) => name));
            if (names.has('cloudflare')) {
                if (!names.has('revoked') || !names.has('can_approve'))
                    throw new Error('Hosted pairing database needs migration');
                db.prepare(
                    'UPDATE server_paired_devices SET revoked = 1, can_approve = 0 WHERE cloudflare = 1'
                ).run();
                db.prepare(
                    'DELETE FROM server_paired_devices WHERE cloudflare = 0'
                ).run();
            } else {
                // Legacy databases had only local bearer token rows.
                db.prepare('DELETE FROM server_paired_devices').run();
            }
        }
        if (
            clearPassword &&
            db
                .prepare(
                    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'server_pairing_settings'"
                )
                .get()
        )
            db.prepare('DELETE FROM server_pairing_settings').run();
    })();
}
