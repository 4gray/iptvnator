import { randomBytes } from 'node:crypto';
import {
    statSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import Database from 'better-sqlite3';
import { revokeHostedPairingCredentials } from '@iptvnator/shared/database';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';

export const hostedDataDir = () =>
    join(getIptvnatorDataRoot(), 'hosted-server');

export function hostedAccessCode(): string {
    const dir = hostedDataDir();
    const filename = join(dir, 'access-code');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
        writeFileSync(filename, randomBytes(10).toString('hex'), {
            flag: 'wx',
            mode: 0o600,
            flush: true,
        });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const token = readFileSync(filename, 'utf8');
    if (!/^[a-f0-9]{20}$/.test(token))
        throw new Error('Invalid hosted access code');
    return token;
}

export function hostedWorkerPaths() {
    const root = app.getAppPath();
    return app.isPackaged
        ? {
              entry: join(root, 'hosted-backend/main.cjs'),
              assets: join(root, 'hosted-pwa'),
          }
        : {
              entry: join(root, '../web-backend/main.cjs'),
              assets: join(root, '../hosted-pwa/browser'),
          };
}

/** Called only after the hosted worker and managed connector have stopped.
 * Do not create a library or migrate it just to reset connection setup. */
export function resetHostedConnectionFiles(): void {
    const dir = hostedDataDir();
    const filename = join(dir, 'databases', 'iptvnator.db');
    if (hostedDatabaseExists(filename)) {
        const db = new Database(filename, { fileMustExist: true });
        try {
            revokeHostedPairingCredentials(db, true);
        } finally {
            db.close();
        }
    }
    rmSync(join(dir, 'access-code'), { force: true });
}

function hostedDatabaseExists(filename: string): boolean {
    try {
        if (!statSync(filename).isFile())
            throw new Error('Hosted database path is not a file');
        return true;
    } catch (error) {
        // Permission or filesystem errors must not be mistaken for no database.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
    }
}
