import Database from 'better-sqlite3';
import { revokeHostedPairingCredentials } from './hosted-pairing-reset';

describe('revokeHostedPairingCredentials', () => {
    let db: Database.Database;

    beforeEach(() => {
        db = new Database(':memory:');
        db.exec(
            "CREATE TABLE library (id TEXT); INSERT INTO library VALUES ('kept')"
        );
    });
    afterEach(() => db.close());

    it('keeps remote revocation tombstones, deletes LAN credentials, and optionally clears the password', () => {
        db.exec(`
            CREATE TABLE server_paired_devices (id TEXT, cloudflare INTEGER, revoked INTEGER, can_approve INTEGER);
            INSERT INTO server_paired_devices VALUES ('local', 0, 0, 1), ('remote', 1, 0, 1), ('old', 1, 1, 0);
            CREATE TABLE server_pairing_settings (password_hash TEXT);
            INSERT INTO server_pairing_settings VALUES ('test-hash');
        `);
        revokeHostedPairingCredentials(db, false);
        expect(
            db.prepare('SELECT * FROM server_paired_devices ORDER BY id').all()
        ).toEqual([
            { id: 'old', cloudflare: 1, revoked: 1, can_approve: 0 },
            { id: 'remote', cloudflare: 1, revoked: 1, can_approve: 0 },
        ]);
        expect(
            db.prepare('SELECT * FROM server_pairing_settings').all()
        ).toEqual([{ password_hash: 'test-hash' }]);
        revokeHostedPairingCredentials(db, true);
        expect(
            db.prepare('SELECT * FROM server_pairing_settings').all()
        ).toEqual([]);
        expect(db.prepare('SELECT * FROM library').all()).toEqual([
            { id: 'kept' },
        ]);
    });

    it('clears legacy credentials without requiring a password table', () => {
        db.exec(
            "CREATE TABLE server_paired_devices (id TEXT); INSERT INTO server_paired_devices VALUES ('legacy')"
        );
        revokeHostedPairingCredentials(db, true);
        expect(db.prepare('SELECT * FROM server_paired_devices').all()).toEqual(
            []
        );
        expect(db.prepare('SELECT * FROM library').all()).toEqual([
            { id: 'kept' },
        ]);
    });

    it.each(['revoked', 'can_approve'])(
        'refuses an unmigrated schema missing %s without clearing the password',
        (missing) => {
            const column = missing === 'revoked' ? 'can_approve' : 'revoked';
            db.exec(`
            CREATE TABLE server_paired_devices (id TEXT, cloudflare INTEGER, ${column} INTEGER);
            INSERT INTO server_paired_devices VALUES ('remote', 1, 0);
            CREATE TABLE server_pairing_settings (password_hash TEXT);
            INSERT INTO server_pairing_settings VALUES ('test-hash');
        `);
            expect(() => revokeHostedPairingCredentials(db, true)).toThrow(
                'Hosted pairing database needs migration'
            );
            expect(
                db.prepare('SELECT id FROM server_paired_devices').all()
            ).toEqual([{ id: 'remote' }]);
            expect(
                db.prepare('SELECT * FROM server_pairing_settings').all()
            ).toEqual([{ password_hash: 'test-hash' }]);
        }
    );

    it('is safe before any pairing tables have been created', () => {
        expect(() => revokeHostedPairingCredentials(db, true)).not.toThrow();
        expect(db.prepare('SELECT * FROM library').all()).toEqual([
            { id: 'kept' },
        ]);
    });
});
