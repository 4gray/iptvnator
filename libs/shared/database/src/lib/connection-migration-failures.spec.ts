import type Database from 'better-sqlite3';
import { __databaseConnectionTestHooks as hooks } from './connection';

/** A handle whose every call throws, so each migration takes its catch. */
function brokenDatabase(): Database.Database {
    const fail = () => {
        throw new Error('synthetic sqlite failure');
    };
    return new Proxy({} as Database.Database, {
        get: () => fail,
    });
}

describe('startup migrations on a failing database', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => warn.mockRestore());

    it.each([
        'normalizeXtreamContentAddedEpochs',
        'backfillEpgProgramSourceUrls',
        'cleanupLegacyTmdbSearchCache',
        'ensureDownloadsPauseResumeSchema',
        'dropEpgProgrammeFts',
    ] as const)('%s logs under the DB scope and continues', (name) => {
        const run = hooks[name] as (db: Database.Database) => void;

        expect(() => run(brokenDatabase())).not.toThrow();
        expect(warn).toHaveBeenCalled();
        expect(warn.mock.calls[0][0]).toBe('[DB]');
    });
});
