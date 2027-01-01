import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    closeEpgReader,
    EPG_CACHE_KEY,
    epgCachePath,
    epgReader,
    hasEpgStartSearchIndex,
    prepareGuideSearchIndex,
} from './epg-cache';

it('switches an open catalogue to a recreated guide only after publication', () => {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-'));
    const catalog = new Database(join(directory, 'iptvnator.db'));
    const id = 'a'.repeat(32);
    const path = epgCachePath(catalog, id);
    let writer: Database.Database | undefined;
    try {
        catalog.exec(
            'CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT)'
        );
        catalog
            .prepare('INSERT INTO app_state VALUES (?, ?)')
            .run(EPG_CACHE_KEY, id);
        prepareGuideSearchIndex(catalog);
        expect(epgReader(catalog)).toBe(catalog);
        expect(existsSync(path)).toBe(false);

        writer = new Database(path);
        writer.pragma('journal_mode = WAL');
        writer.exec(`
            CREATE TABLE epg_cache_version (version INTEGER PRIMARY KEY);
            CREATE TABLE epg_programs (start TEXT NOT NULL);
            BEGIN IMMEDIATE;
            INSERT INTO epg_programs VALUES ('2026-06-21T11:00:00Z');
            INSERT INTO epg_cache_version VALUES (1);
        `);
        expect(epgReader(catalog)).toBe(catalog);

        writer.exec('COMMIT');
        prepareGuideSearchIndex(catalog);
        const reader = epgReader(catalog);
        expect(reader.readonly).toBe(true);
        expect(epgReader(catalog)).toBe(reader);
        expect(hasEpgStartSearchIndex(reader)).toBe(true);
        expect(
            reader.prepare('SELECT start FROM epg_programs').pluck().get()
        ).toBe('2026-06-21T11:00:00Z');

        closeEpgReader(catalog);
        expect(reader.open).toBe(false);
        expect(catalog.open).toBe(true);
    } finally {
        closeEpgReader(catalog);
        writer?.close();
        catalog.close();
        rmSync(directory, { recursive: true, force: true });
    }
});
