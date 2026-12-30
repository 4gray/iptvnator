import { existsSync, mkdirSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    hostedAccessCode,
    hostedDataDir,
    resetHostedConnectionFiles,
} from './hosted-server-files';

jest.mock('electron', () => ({ app: {} }));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));

describe('hosted connection reset recovery', () => {
    let root: string;
    let database: string;
    let accessCode: string;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-reset-'));
        jest.mocked(getIptvnatorDataRoot).mockReturnValue(root);
        database = join(hostedDataDir(), 'databases', 'iptvnator.db');
        accessCode = join(hostedDataDir(), 'access-code');
    });

    afterEach(() => rmSync(root, { force: true, recursive: true }));

    function seedDatabase() {
        mkdirSync(dirname(database), { recursive: true });
        const db = new Database(database);
        try {
            db.exec(`
                CREATE TABLE server_paired_devices (id TEXT);
                INSERT INTO server_paired_devices VALUES ('synthetic-device');
                CREATE TABLE server_pairing_settings (password_hash TEXT);
                INSERT INTO server_pairing_settings VALUES ('synthetic-hash');
            `);
        } finally {
            db.close();
        }
    }

    function verifyRows(count: number) {
        const db = new Database(database, { readonly: true });
        try {
            expect(
                db.prepare('SELECT * FROM server_paired_devices').all()
            ).toHaveLength(count);
            expect(
                db.prepare('SELECT * FROM server_pairing_settings').all()
            ).toHaveLength(count);
        } finally {
            db.close();
        }
    }

    it('does not revoke devices if the access code cannot be removed', () => {
        seedDatabase();
        mkdirSync(accessCode);
        const clearSettings = jest.fn();
        expect(() => resetHostedConnectionFiles(clearSettings)).toThrow();
        expect(clearSettings).not.toHaveBeenCalled();
        verifyRows(1);
        rmdirSync(accessCode);
        expect(() => hostedAccessCode()).toThrow('Retry connection reset');
        resetHostedConnectionFiles(clearSettings);
        verifyRows(0);
        expect(clearSettings).toHaveBeenCalledTimes(1);
        expect(hostedAccessCode()).toMatch(/^[a-f0-9]{20}$/);
    });

    it('blocks a restart after a later cleanup failure until reset is retried', () => {
        seedDatabase();
        const previous = hostedAccessCode();
        const clearSettings = jest.fn().mockImplementationOnce(() => {
            throw new Error('Settings unavailable');
        });
        expect(() => resetHostedConnectionFiles(clearSettings)).toThrow(
            'Settings unavailable'
        );
        verifyRows(1);
        expect(() => hostedAccessCode()).toThrow('Retry connection reset');
        expect(existsSync(accessCode)).toBe(false);
        resetHostedConnectionFiles(clearSettings);
        verifyRows(0);
        expect(clearSettings).toHaveBeenCalledTimes(2);
        expect(hostedAccessCode()).not.toBe(previous);
    });

    it('can reset a never-started host repeatedly without creating a library', () => {
        expect(existsSync(hostedDataDir())).toBe(false);
        const clearSettings = jest.fn();
        resetHostedConnectionFiles(clearSettings);
        resetHostedConnectionFiles(clearSettings);
        expect(clearSettings).toHaveBeenCalledTimes(2);
        expect(existsSync(database)).toBe(false);
        expect(existsSync(accessCode)).toBe(false);
    });
});
